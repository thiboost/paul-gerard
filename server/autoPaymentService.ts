import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import Stripe from 'stripe';

export type AutoPaymentProviderId =
  | 'ikeepay'
  | 'saspay'
  | 'monetbil'
  | 'stripe'
  | 'fapshi'
  | 'paystack'
  | 'flutterwave'
  | 'cinetpay';

export interface AutoPaymentProviderMeta {
  id: AutoPaymentProviderId;
  name: string;
  shortLabel: string;
  badge: string;
  description: string;
  supportedMethods: string[];
  currencyMode: 'fixed_1usd' | 'custom';
  fixedUSD?: number;
  fixedXAF?: number;
  minUSD: number;
  minFCFA: number;
  configured: boolean;
  requiresServerConfirmation: boolean;
  requiredEnvVars: string[];
}

export interface AutoCheckoutRecord {
  checkoutId: string;
  provider: AutoPaymentProviderId;
  providerName: string;
  userId: string;
  userEmail: string;
  phoneNumber?: string;
  detectedOperator?: string;
  detectedCountry?: string;
  baseUSD: number;
  bonusUSD: number;
  totalCreditedUSD: number;
  amountXAF: number;
  promoCode?: string;
  redirectUrl: string;
  providerRef?: string;
  redirected: boolean;
  redirectedAt?: string;
  platformConfirmed: boolean;
  platformConfirmedAt?: string;
  platformStatus?: string;
  platformTxId?: string;
  credited: boolean;
  creditedAt?: string;
  status:
    | 'INITIATED'
    | 'REDIRECTED'
    | 'AWAITING_CONFIRMATION'
    | 'CONFIRMED'
    | 'CREDITED'
    | 'FAILED'
    | 'EXPIRED';
  createdAt: string;
  expiresAt: string;
  transaction?: any;
}

export interface VerifiedWebhookEvent {
  provider: AutoPaymentProviderId;
  providerRef: string;
  checkoutId?: string;
  payerEmail?: string;
  amountUSD?: number;
  amountXAF?: number;
  platformTxId: string;
  receivedAt: string;
  verifiedSignature: boolean;
}

const IKEEPAY_PRODUCT_ID = '0d12e718-0a42-4bc4-8a49-cf6c1bbd6fb5';
export const IKEEPAY_OFFICIAL_PRODUCT_URL = `https://ikeepay.com/product/${IKEEPAY_PRODUCT_ID}`;
export const SASPAY_OFFICIAL_PAYMENT_LINK =
  (process.env.SASPAY_PAYMENT_LINK || 'https://link.saspay.me/ilxnbwymng8').trim() ||
  'https://link.saspay.me/ilxnbwymng8';
export const EXCHANGE_RATE_XAF = 600;

// Ephemeral fallback secret stays strictly in process memory (never written to disk or .env.example)
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
function getSessionSecret(): string {
  const configured = (process.env.PAYMENT_SESSION_SECRET || '').trim();
  return configured.length >= 16 ? configured : EPHEMERAL_SESSION_SECRET;
}

export function getIkeePayCredentials() {
  const publicKey = (process.env.IKEEPAY_PUBLIC_KEY || '').trim();
  const secretKey = (process.env.IKEEPAY_SECRET_KEY || process.env.IKEEPAY_API_KEY || '').trim();
  const webhookSecret = (process.env.IKEEPAY_WEBHOOK_SECRET || '').trim();
  const apiBaseUrl = (process.env.IKEEPAY_API_BASE_URL || 'https://api.ikeepay.com')
    .trim()
    .replace(/\/+$/, '');
  return {
    publicKey,
    secretKey,
    webhookSecret,
    apiBaseUrl,
    configured: Boolean((publicKey && secretKey) || (publicKey && webhookSecret)),
  };
}

export function getSasPayCredentials() {
  const rawEnv = (process.env.SASPAY_API_KEY || '').trim();
  const apiKeys = rawEnv
    .split(/[;\r\n,]+/)
    .map((k) => k.trim())
    .filter((k) => k.startsWith('sk_live_') || k.startsWith('sk_test_'));
  const apiKey = apiKeys[0] || rawEnv;
  const webhookSecret = (process.env.SASPAY_WEBHOOK_SECRET || '').trim();
  const paymentLink = SASPAY_OFFICIAL_PAYMENT_LINK;
  const hasLiveKey = apiKeys.some((k) => k.startsWith('sk_live_'));
  const isTest = !hasLiveKey && apiKey.startsWith('sk_test_');
  const apiBaseUrl = (
    process.env.SASPAY_API_BASE_URL ||
    (isTest ? 'https://sandbox-api.saspay.me/api/v1' : 'https://api.saspay.me/api/v1')
  )
    .trim()
    .replace(/\/+$/, '');
  const apiConfigured = apiKeys.length > 0 || Boolean(apiKey && (apiKey.startsWith('sk_live_') || apiKey.startsWith('sk_test_')));
  return {
    apiKey,
    apiKeys: apiKeys.length > 0 ? apiKeys : apiKey ? [apiKey] : [],
    webhookSecret,
    paymentLink,
    apiBaseUrl,
    apiConfigured,
    configured: Boolean(apiConfigured || paymentLink),
  };
}

const CHECKOUT_STORE_PATH = path.resolve(process.cwd(), 'server', 'auto_checkouts.json');
const checkoutsMap = new Map<string, AutoCheckoutRecord>();
const usedPlatformRefs = new Map<string, { checkoutId: string; userId: string; creditedAt: string }>();
const verifiedWebhooks = new Map<string, VerifiedWebhookEvent>();

try {
  if (fs.existsSync(CHECKOUT_STORE_PATH)) {
    const raw = JSON.parse(fs.readFileSync(CHECKOUT_STORE_PATH, 'utf8'));
    if (Array.isArray(raw?.checkouts)) {
      for (const c of raw.checkouts) {
        if (c?.checkoutId) checkoutsMap.set(String(c.checkoutId), c);
      }
    }
    if (Array.isArray(raw?.usedPlatformRefs)) {
      for (const r of raw.usedPlatformRefs) {
        if (r?.key) usedPlatformRefs.set(String(r.key), r.value);
      }
    }
  }
} catch {
  // ignore corrupted cache
}

export function persistCheckoutStore(): void {
  try {
    fs.mkdirSync(path.dirname(CHECKOUT_STORE_PATH), { recursive: true });
    const checkouts = Array.from(checkoutsMap.values()).slice(-400);
    const refs = Array.from(usedPlatformRefs.entries())
      .slice(-600)
      .map(([key, value]) => ({ key, value }));
    fs.writeFileSync(
      CHECKOUT_STORE_PATH,
      JSON.stringify({ checkouts, usedPlatformRefs: refs }, null, 2),
      'utf8'
    );
  } catch (err) {
    console.warn('[AutoPay] Store persistence notice:', err);
  }
}

export function signCheckoutToken(checkoutId: string, provider: AutoPaymentProviderId, userId: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${checkoutId}:${provider}:${userId}`)
    .digest('hex');
}

export function verifyCheckoutSignature(
  checkoutId: string,
  provider: AutoPaymentProviderId,
  userId: string,
  providedSig: string
): boolean {
  if (!providedSig || typeof providedSig !== 'string') return false;
  const expected = signCheckoutToken(checkoutId, provider, userId);
  const a = Buffer.from(providedSig.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const ALLOWED_REDIRECT_HOSTS: Record<AutoPaymentProviderId, string[]> = {
  ikeepay: ['ikeepay.com', 'www.ikeepay.com', 'pay.ikeepay.com', 'checkout.ikeepay.com', 'api.ikeepay.com'],
  saspay: ['link.saspay.me', 'pay.saspay.me', 'saspay.me', 'checkout.saspay.me', 'app.saspay.me'],
  monetbil: ['api.monetbil.com', 'pay.monetbil.com', 'www.monetbil.com', 'monetbil.com'],
  stripe: ['checkout.stripe.com'],
  fapshi: ['checkout.fapshi.com', 'live.fapshi.com', 'fapshi.com'],
  paystack: ['checkout.paystack.com', 'standard.paystack.co'],
  flutterwave: ['checkout.flutterwave.com', 'checkout-v2.dev-flutterwave.com', 'ravemodal-dev.herokuapp.com'],
  cinetpay: ['checkout.cinetpay.com', 'api-checkout.cinetpay.com'],
};

export function isAllowedProviderRedirectUrl(provider: AutoPaymentProviderId, targetUrl: string): boolean {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const allowed = ALLOWED_REDIRECT_HOSTS[provider] || [];
    return allowed.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

function getStripeInstance(): Stripe | null {
  const key = (process.env.STRIPE_SECRET_KEY || '').trim();
  if (!key || (!key.startsWith('sk_') && !key.startsWith('rk_'))) return null;
  return new Stripe(key);
}

function getMonetbilCredentials() {
  const serviceKey = (process.env.THIBOOSTPAY_SERVICE_KEY || process.env.MONETBIL_SERVICE_KEY || '').trim();
  const serviceSecret = (process.env.THIBOOSTPAY_SERVICE_SECRET || process.env.MONETBIL_SERVICE_SECRET || '').trim();
  return { serviceKey, serviceSecret };
}

/**
 * Returns automated payment catalog. Customer-facing primary processor uses ThiBoostPAY branding.
 */
export function getAutoPaymentProvidersCatalog(): AutoPaymentProviderMeta[] {
  const stripeKey = (process.env.STRIPE_SECRET_KEY || '').trim();
  const monetbil = getMonetbilCredentials();
  const ikeepayCreds = getIkeePayCredentials();
  const saspayCreds = getSasPayCredentials();
  const fapshiConfigured = Boolean((process.env.FAPSHI_API_USER || '').trim() && (process.env.FAPSHI_API_KEY || '').trim());
  const paystackConfigured = Boolean((process.env.PAYSTACK_SECRET_KEY || '').trim());
  const flutterwaveConfigured = Boolean((process.env.FLUTTERWAVE_SECRET_KEY || '').trim());
  const cinetpayConfigured = Boolean((process.env.CINETPAY_API_KEY || '').trim() && (process.env.CINETPAY_SITE_ID || '').trim());

  return [
    {
      id: 'ikeepay',
      name: 'ThiBoostPAY — Mobile Money & Cartes',
      shortLabel: 'ThiBoostPAY',
      badge: ikeepayCreds.configured ? 'Mobile Money & Cartes' : 'Clés serveur requises',
      description:
        'Paiement par Orange Money, MTN MoMo, Wave, Moov, Airtel et cartes Visa/Mastercard.',
      supportedMethods: ['Orange Money', 'MTN MoMo', 'Wave', 'Moov Money', 'Airtel Money', 'Visa / Mastercard'],
      currencyMode: 'custom',
      minUSD: 0.3333,
      minFCFA: 200,
      configured: ikeepayCreds.configured,
      requiresServerConfirmation: true,
      requiredEnvVars: ['IKEEPAY_PUBLIC_KEY', 'IKEEPAY_SECRET_KEY'],
    },
    {
      id: 'saspay',
      name: 'SasPay — Paiement Sécurisé',
      shortLabel: 'SasPay',
      badge: saspayCreds.configured ? 'Mobile & Cartes' : 'Configuration requise',
      description:
        'Passerelle de paiement mobile et carte bancaire disponible selon votre pays.',
      supportedMethods: ['Paiement mobile & cartes bancaires'],
      currencyMode: 'custom',
      minUSD: 0.3333,
      minFCFA: 200,
      configured: saspayCreds.configured,
      requiresServerConfirmation: true,
      requiredEnvVars: ['SASPAY_API_KEY'],
    },
    {
      id: 'monetbil',
      name: 'Monetbil — Mobile Money',
      shortLabel: 'Monetbil',
      badge: 'Mobile Money',
      description: 'Paiement via Monetbil (Orange Money, MTN MoMo, Express Union).',
      supportedMethods: ['Orange Money', 'MTN MoMo', 'Express Union'],
      currencyMode: 'custom',
      minUSD: 0.3333,
      minFCFA: 200,
      configured: Boolean(monetbil.serviceKey),
      requiresServerConfirmation: true,
      requiredEnvVars: ['THIBOOSTPAY_SERVICE_KEY'],
    },
    {
      id: 'stripe',
      name: 'Stripe — Cartes Bancaires Internationales',
      shortLabel: 'Stripe',
      badge: 'Cartes & Apple Pay',
      description: 'Paiement par carte bancaire Visa, Mastercard, Amex, Apple Pay et Google Pay.',
      supportedMethods: ['Visa', 'Mastercard', 'Amex', 'Apple Pay', 'Google Pay'],
      currencyMode: 'custom',
      minUSD: 0.5,
      minFCFA: 300,
      configured: Boolean(stripeKey && (stripeKey.startsWith('sk_') || stripeKey.startsWith('rk_'))),
      requiresServerConfirmation: true,
      requiredEnvVars: ['STRIPE_SECRET_KEY'],
    },
    {
      id: 'fapshi',
      name: 'Fapshi — Mobile Money Afrique Centrale',
      shortLabel: 'Fapshi',
      badge: 'Mobile Money',
      description: 'Paiement par MTN MoMo et Orange Money via Fapshi.',
      supportedMethods: ['MTN MoMo', 'Orange Money'],
      currencyMode: 'custom',
      minUSD: 0.3333,
      minFCFA: 200,
      configured: fapshiConfigured,
      requiresServerConfirmation: true,
      requiredEnvVars: ['FAPSHI_API_USER', 'FAPSHI_API_KEY'],
    },
    {
      id: 'paystack',
      name: 'Paystack — Cartes & Mobile Money',
      shortLabel: 'Paystack',
      badge: 'International',
      description: 'Paiement par carte bancaire et Mobile Money via Paystack.',
      supportedMethods: ['Visa', 'Mastercard', 'Mobile Money', 'Bank Transfer'],
      currencyMode: 'custom',
      minUSD: 0.3333,
      minFCFA: 200,
      configured: paystackConfigured,
      requiresServerConfirmation: true,
      requiredEnvVars: ['PAYSTACK_SECRET_KEY'],
    },
    {
      id: 'flutterwave',
      name: 'Flutterwave — Cartes & Mobile Money',
      shortLabel: 'Flutterwave',
      badge: 'Multi-Devises',
      description: 'Paiement par carte bancaire, Mobile Money et M-Pesa via Flutterwave.',
      supportedMethods: ['Visa', 'Mastercard', 'Mobile Money', 'M-Pesa'],
      currencyMode: 'custom',
      minUSD: 0.3333,
      minFCFA: 200,
      configured: flutterwaveConfigured,
      requiresServerConfirmation: true,
      requiredEnvVars: ['FLUTTERWAVE_SECRET_KEY'],
    },
    {
      id: 'cinetpay',
      name: 'CinetPay — Mobile Money CEMAC & UEMOA',
      shortLabel: 'CinetPay',
      badge: 'CEMAC & UEMOA',
      description: 'Paiement par Orange Money, MTN MoMo, Wave et Moov Money via CinetPay.',
      supportedMethods: ['Orange Money', 'MTN MoMo', 'Wave', 'Moov Money'],
      currencyMode: 'custom',
      minUSD: 0.3333,
      minFCFA: 200,
      configured: cinetpayConfigured,
      requiresServerConfirmation: true,
      requiredEnvVars: ['CINETPAY_API_KEY', 'CINETPAY_SITE_ID'],
    },
  ];
}

export function getCheckoutRecord(checkoutId: string): AutoCheckoutRecord | undefined {
  return checkoutsMap.get(checkoutId);
}

export function markCheckoutRedirected(checkoutId: string): AutoCheckoutRecord | undefined {
  const rec = checkoutsMap.get(checkoutId);
  if (!rec) return undefined;
  if (!rec.redirected) {
    rec.redirected = true;
    rec.redirectedAt = new Date().toISOString();
    if (rec.status === 'INITIATED') {
      rec.status = 'REDIRECTED';
    }
    persistCheckoutStore();
  }
  return rec;
}

function inferIkeePayNetworkFromPhone(iso2: string, phoneNumber?: string): string {
  const digits = (phoneNumber || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (iso2 === 'CM') {
    const nat = digits.startsWith('237') ? digits.slice(3) : digits;
    const p2 = nat.slice(0, 2);
    const p3 = Number(nat.slice(0, 3));
    if (p2 === '69' || (p3 >= 655 && p3 <= 659) || (p3 >= 685 && p3 <= 689)) return 'ORANGE';
    if (p2 === '67' || p2 === '66' || (p3 >= 650 && p3 <= 654) || (p3 >= 680 && p3 <= 684)) return 'MTN';
    return '';
  }
  if (iso2 === 'CI') {
    const nat = digits.startsWith('225') ? digits.slice(3) : digits;
    const p2 = nat.slice(0, 2);
    if (p2 === '07') return 'ORANGE';
    if (p2 === '05' || p2 === '04') return 'MTN';
    if (p2 === '01') return 'MOOV';
    return 'WAVE';
  }
  if (iso2 === 'SN') {
    const nat = digits.startsWith('221') ? digits.slice(3) : digits;
    const p2 = nat.slice(0, 2);
    if (p2 === '77' || p2 === '78') return 'ORANGE';
    if (p2 === '76') return 'FREE';
    if (p2 === '70' || p2 === '75') return 'WAVE';
    return '';
  }
  if (iso2 === 'GA') {
    const nat = (digits.startsWith('241') ? digits.slice(3) : digits).replace(/^0/, '');
    const p2 = nat.slice(0, 2);
    if (p2 === '74' || p2 === '77') return 'AIRTEL';
    if (p2 === '62' || p2 === '65' || p2 === '66') return 'MOOV';
    return '';
  }
  if (iso2 === 'CG') {
    const nat = digits.startsWith('242') ? digits.slice(3) : digits;
    const p2 = nat.slice(0, 2);
    if (p2 === '06') return 'MTN';
    if (p2 === '05' || p2 === '04') return 'AIRTEL';
    return '';
  }
  if (iso2 === 'CD') {
    const nat = digits.startsWith('243') ? digits.slice(3) : digits;
    const p2 = nat.slice(0, 2);
    if (['84', '85', '89'].includes(p2)) return 'ORANGE';
    if (['97', '98', '99'].includes(p2)) return 'AIRTEL';
    if (['81', '82', '83'].includes(p2)) return 'VODACOM';
    return '';
  }
  if (iso2 === 'BJ') {
    const nat = (digits.startsWith('229') ? digits.slice(3) : digits).replace(/^01/, '');
    const p2 = nat.slice(0, 2);
    if (['94', '95', '98', '99'].includes(p2)) return 'MOOV';
    return 'MTN';
  }
  if (iso2 === 'TG') {
    const nat = digits.startsWith('228') ? digits.slice(3) : digits;
    const p2 = nat.slice(0, 2);
    if (['96', '97', '98', '99', '79'].includes(p2)) return 'MOOV';
    return '';
  }
  return '';
}

function mapOperatorToIkeePayNetwork(detectedOperator?: string, iso2?: string, phoneNumber?: string): string {
  const norm = (detectedOperator || '').toLowerCase();
  if (norm.includes('orange')) return 'ORANGE';
  if (norm.includes('mtn') || norm.includes('momo')) return 'MTN';
  if (norm.includes('wave')) return 'WAVE';
  if (norm.includes('moov')) return 'MOOV';
  if (norm.includes('mobicash')) return 'MOBICASH';
  if (norm.includes('airtel')) return 'AIRTEL';
  if (norm.includes('vodacom') || norm.includes('mpesa')) return 'VODACOM';
  if (norm.includes('free')) return 'FREE';
  return inferIkeePayNetworkFromPhone(iso2 || '', phoneNumber);
}

function mapCountryToIso2(detectedCountry?: string, phoneNumber?: string): { iso2: string; currency: 'XAF' | 'XOF' | 'USD' } {
  const raw = (detectedCountry || '').toLowerCase();
  const phone = (phoneNumber || '').replace(/[^\d]/g, '');
  if (raw.includes('cameroun') || raw.includes('cameroon') || phone.startsWith('237')) return { iso2: 'CM', currency: 'XAF' };
  if (raw.includes('ivoire') || phone.startsWith('225')) return { iso2: 'CI', currency: 'XOF' };
  if (raw.includes('sénégal') || raw.includes('senegal') || phone.startsWith('221')) return { iso2: 'SN', currency: 'XOF' };
  if (raw.includes('gabon') || phone.startsWith('241')) return { iso2: 'GA', currency: 'XAF' };
  if (raw.includes('rd congo') || raw.includes('rdc') || phone.startsWith('243')) return { iso2: 'CD', currency: 'USD' };
  if (raw.includes('congo') || phone.startsWith('242')) return { iso2: 'CG', currency: 'XAF' };
  if (raw.includes('bénin') || raw.includes('benin') || phone.startsWith('229')) return { iso2: 'BJ', currency: 'XOF' };
  if (raw.includes('togo') || phone.startsWith('228')) return { iso2: 'TG', currency: 'XOF' };
  if (raw.includes('burkina') || phone.startsWith('226')) return { iso2: 'BF', currency: 'XOF' };
  if (raw.includes('mali') || phone.startsWith('223')) return { iso2: 'ML', currency: 'XOF' };
  if (raw.includes('guinée') || raw.includes('guinee') || phone.startsWith('224')) return { iso2: 'GN', currency: 'XOF' };
  return { iso2: 'CM', currency: 'XAF' };
}

export async function initiatePlatformCheckout(params: {
  provider: AutoPaymentProviderId;
  userId: string;
  userEmail: string;
  phoneNumber?: string;
  detectedOperator?: string;
  detectedCountry?: string;
  otp?: string;
  amountFCFA?: number;
  amountUSD?: number;
  promoCode?: string;
  promoBonusPercent: number;
  appBaseUrl: string;
}): Promise<{
  checkout: AutoCheckoutRecord;
  sig: string;
  gateRedirectPath: string;
}> {
  const providers = getAutoPaymentProvidersCatalog();
  const meta = providers.find((p) => p.id === params.provider);
  if (!meta) {
    throw new Error('Passerelle de paiement automatique non reconnue.');
  }

  const checkoutId = `CHK-${params.provider.toUpperCase()}-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(3)
    .toString('hex')
    .toUpperCase()}`;

  let baseUSD = 1.0;
  let amountXAF = EXCHANGE_RATE_XAF;
  if (typeof params.amountFCFA === 'number' && !isNaN(params.amountFCFA) && params.amountFCFA >= meta.minFCFA) {
    amountXAF = Math.round(params.amountFCFA);
    baseUSD = Number((amountXAF / EXCHANGE_RATE_XAF).toFixed(4));
  } else if (typeof params.amountUSD === 'number' && !isNaN(params.amountUSD) && params.amountUSD >= meta.minUSD) {
    baseUSD = Number(params.amountUSD.toFixed(4));
    amountXAF = Math.round(baseUSD * EXCHANGE_RATE_XAF);
  } else {
    throw new Error(
      `Montant minimum pour ${meta.shortLabel} : ${meta.minFCFA} FCFA (~$${meta.minUSD.toFixed(2)} USD).`
    );
  }

  const bonusUSD = 0;
  const totalCreditedUSD = baseUSD;

  const sig = signCheckoutToken(checkoutId, params.provider, params.userId);
  const returnUrl = `${params.appBaseUrl}/?payment_provider=${params.provider}&payment_checkout=${checkoutId}&sig=${sig}`;
  const cancelUrl = `${params.appBaseUrl}/?payment_provider=${params.provider}&payment_checkout=${checkoutId}&payment_cancelled=1`;
  const webhookUrl = `${params.appBaseUrl}/api/wallet/payments/webhook/${params.provider}`;

  const cleanPhone = (params.phoneNumber || '').replace(/[^\d+]/g, '').slice(0, 20);
  const cleanOperator = (params.detectedOperator || '').trim().slice(0, 60);
  const cleanCountry = (params.detectedCountry || '').trim().slice(0, 60);

  let redirectUrl = '';
  let providerRef = checkoutId;

  switch (params.provider) {
    case 'ikeepay': {
      const creds = getIkeePayCredentials();
      if (!creds.configured) {
        throw new Error(
          "ThiBoostPAY nécessite la configuration des variables serveur IKEEPAY_PUBLIC_KEY et IKEEPAY_SECRET_KEY dans les Secrets."
        );
      }

      const customerEmail =
        params.userEmail && params.userEmail.includes('@') ? params.userEmail : 'client@thiboost.online';
      const isCardFlow = (cleanOperator || '').toLowerCase().includes('carte') || (cleanOperator || '').toLowerCase().includes('visa');

      // Attempt H2H Payin silently when operator can be resolved; otherwise fallback smoothly to inline checkout
      const { iso2, currency: h2hCurrency } = mapCountryToIso2(cleanCountry, cleanPhone);
      const h2hOperator = mapOperatorToIkeePayNetwork(cleanOperator, iso2, cleanPhone);
      if (creds.secretKey && cleanPhone && !isCardFlow && h2hOperator) {
        try {
          const h2hAmount = h2hCurrency === 'USD' ? baseUSD : iso2 === 'BF' ? Math.max(100, Math.round(amountXAF / 100) * 100) : amountXAF;
          const cleanOtp = (params.otp || '').replace(/[^\d]/g, '').slice(0, 8);
          const h2hPayload: Record<string, any> = {
            amount: h2hAmount,
            currency: h2hCurrency,
            country: iso2,
            phoneNumber: cleanPhone.replace(/^\+/, ''),
            operator: h2hOperator,
            external_reference: checkoutId,
            customer_email: customerEmail,
          };
          if (cleanOtp) {
            h2hPayload.otp = cleanOtp;
          }

          const h2hRes = await fetch(`${creds.apiBaseUrl}/h2h-payin`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'x-api-key': creds.secretKey,
            },
            body: JSON.stringify(h2hPayload),
            signal: AbortSignal.timeout(4000),
          });
          const h2hData: any = await h2hRes.json().catch(() => null);
          if (h2hRes.ok && h2hData?.status === 'success') {
            const h2hInner = h2hData?.data || h2hData;
            if (h2hInner?.provider_reference || h2hInner?.ikeepay_ref) {
              providerRef = String(h2hInner.provider_reference || h2hInner.ikeepay_ref);
            }
            const candidateLink = String(
              h2hInner?.payment_link || h2hInner?.redirect_url || h2hInner?.link || h2hData?.payment_link || ''
            ).trim();
            if (candidateLink && isAllowedProviderRedirectUrl('ikeepay', candidateLink)) {
              redirectUrl = candidateLink;
            }
          }
        } catch {
          // H2H optional / fallback seamlessly to official inline checkout below
        }
      }

      if (!redirectUrl && creds.publicKey) {
        const { currency: inlineCur } = mapCountryToIso2(cleanCountry, cleanPhone);
        const useLocalXaf = !isCardFlow && (inlineCur === 'XAF' || inlineCur === 'XOF');
        // Official live inline checkout endpoint (compatible with #ikeepay-overlay iframe and top-level redirect)
        const target = new URL('https://ikeepay.com/checkout/v1/inline');
        target.searchParams.set('pk', creds.publicKey);
        target.searchParams.set('amount', useLocalXaf ? String(amountXAF) : String(Number(baseUSD.toFixed(2))));
        target.searchParams.set('currency', useLocalXaf ? inlineCur : 'USD');
        target.searchParams.set('order_id', checkoutId);
        target.searchParams.set('email', customerEmail);
        target.searchParams.set('redirect_url', returnUrl);
        target.searchParams.set('callback_url', returnUrl);
        if (cleanPhone) target.searchParams.set('phone_number', cleanPhone);
        redirectUrl = target.toString();
        providerRef = providerRef || checkoutId;
      } else if (!redirectUrl) {
        const { currency: prodCur } = mapCountryToIso2(cleanCountry, cleanPhone);
        const useLocalXaf = !isCardFlow && (prodCur === 'XAF' || prodCur === 'XOF');
        const target = new URL(IKEEPAY_OFFICIAL_PRODUCT_URL);
        target.searchParams.set('order_id', checkoutId);
        target.searchParams.set('checkout_id', checkoutId);
        target.searchParams.set('tx_ref', checkoutId);
        target.searchParams.set('amount', useLocalXaf ? String(amountXAF) : String(Number(baseUSD.toFixed(2))));
        target.searchParams.set('currency', useLocalXaf ? prodCur : 'USD');
        if (cleanPhone) target.searchParams.set('phone_number', cleanPhone);
        target.searchParams.set('redirect_url', returnUrl);
        target.searchParams.set('return_url', returnUrl);
        target.searchParams.set('cancel_url', cancelUrl);
        redirectUrl = target.toString();
        providerRef = providerRef || checkoutId;
      }
      break;
    }

    case 'saspay': {
      const creds = getSasPayCredentials();
      if (!creds.configured) {
        throw new Error(
          'SasPay nécessite la configuration de la variable serveur SASPAY_API_KEY ou SASPAY_PAYMENT_LINK.'
        );
      }

      const customerEmail =
        params.userEmail && params.userEmail.includes('@') ? params.userEmail : 'client@thiboost.online';
      const customerName = customerEmail.split('@')[0] || 'Client ThiBoost';
      const { iso2, currency: sasCurrency } = mapCountryToIso2(cleanCountry, cleanPhone);
      const sasAmountNumber = sasCurrency === 'USD' ? baseUSD : amountXAF;

      if (creds.apiConfigured && creds.apiKeys.length > 0) {
        for (const candidateKey of creds.apiKeys) {
          try {
            const sasRes = await fetch(`${creds.apiBaseUrl}/checkout-sessions/`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${candidateKey}`,
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify({
                amount: sasAmountNumber.toFixed(2),
                currency: sasCurrency,
                country: iso2,
                description: `Recharge ThiBoost (${checkoutId})`,
                customer_email: customerEmail,
                customer_name: customerName,
                customer_phone: cleanPhone || '',
                return_url: returnUrl,
                metadata: {
                  checkoutId,
                  userId: params.userId,
                },
              }),
              signal: AbortSignal.timeout(8000),
            });

            const sasData: any = await sasRes.json().catch(() => null);
            const sess = sasData?.data || sasData;
            const checkoutUrl = String(sess?.checkout_url || sess?.payment_link || '').trim();
            if (sasRes.ok && checkoutUrl && isAllowedProviderRedirectUrl('saspay', checkoutUrl)) {
              redirectUrl = checkoutUrl;
              providerRef = String(sess?.id || sess?.slug || checkoutId);
              break;
            }
            if (sasRes.status !== 401 && sasRes.status !== 403) {
              break;
            }
          } catch {
            // Try next key or fall back to official SasPay payment link below
          }
        }
      }

      if (!redirectUrl) {
        const target = new URL(creds.paymentLink);
        target.searchParams.set('amount', sasCurrency === 'USD' ? String(Number(baseUSD.toFixed(2))) : String(amountXAF));
        target.searchParams.set('currency', sasCurrency);
        target.searchParams.set('order_id', checkoutId);
        target.searchParams.set('checkout_id', checkoutId);
        target.searchParams.set('tx_ref', checkoutId);
        target.searchParams.set('email', customerEmail);
        if (cleanPhone) target.searchParams.set('phone', cleanPhone);
        target.searchParams.set('return_url', returnUrl);
        target.searchParams.set('redirect_url', returnUrl);
        redirectUrl = target.toString();
        providerRef = checkoutId;
      }
      break;
    }

    case 'stripe': {
      const stripe = getStripeInstance();
      if (!stripe) {
        throw new Error('Stripe Checkout nécessite STRIPE_SECRET_KEY configuré dans les secrets serveur.');
      }
      const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        mode: 'payment',
        line_items: [
          {
            price_data: {
              currency: 'usd',
              product_data: {
                name: 'Recharge Portefeuille ThiBoost',
                description: `Recharge automatique sécurisée ($${baseUSD.toFixed(2)} USD)`,
              },
              unit_amount: Math.round(baseUSD * 100),
            },
            quantity: 1,
          },
        ],
        customer_email: params.userEmail && params.userEmail.includes('@') ? params.userEmail : undefined,
        metadata: {
          checkoutId,
          userId: params.userId,
          userEmail: params.userEmail,
        },
        success_url: `${returnUrl}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: cancelUrl,
      });
      if (!session.url) {
        throw new Error("Stripe n'a pas retourné d'URL de redirection.");
      }
      redirectUrl = session.url;
      providerRef = session.id;
      break;
    }

    case 'monetbil': {
      const { serviceKey } = getMonetbilCredentials();
      if (!serviceKey) {
        throw new Error('Monetbil nécessite THIBOOSTPAY_SERVICE_KEY configuré sur le serveur.');
      }
      const res = await fetch(`https://api.monetbil.com/widget/v2.1/${encodeURIComponent(serviceKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          amount: amountXAF,
          currency: 'XAF',
          payment_ref: checkoutId,
          item_ref: checkoutId,
          phone: cleanPhone || undefined,
          email: params.userEmail && params.userEmail.includes('@') ? params.userEmail : undefined,
          return_url: returnUrl,
          notify_url: webhookUrl,
          user: params.userId,
        }),
        signal: AbortSignal.timeout(12000),
      });
      const data: any = await res.json().catch(() => null);
      if (!res.ok || !data?.payment_url) {
        throw new Error(
          data?.message || data?.error || 'Monetbil n’a pas pu générer le lien de redirection sécurisé.'
        );
      }
      redirectUrl = String(data.payment_url);
      providerRef = checkoutId;
      break;
    }

    case 'fapshi': {
      const apiuser = (process.env.FAPSHI_API_USER || '').trim();
      const apikey = (process.env.FAPSHI_API_KEY || '').trim();
      if (!apiuser || !apikey) {
        throw new Error('Fapshi nécessite FAPSHI_API_USER et FAPSHI_API_KEY configurés dans les secrets serveur.');
      }
      const res = await fetch('https://live.fapshi.com/initiate-pay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apiuser,
          apikey,
        },
        body: JSON.stringify({
          amount: Math.max(100, amountXAF),
          email: params.userEmail && params.userEmail.includes('@') ? params.userEmail : undefined,
          userId: params.userId,
          externalId: checkoutId,
          redirectUrl: returnUrl,
          message: `Recharge ThiBoost (${checkoutId})`,
        }),
        signal: AbortSignal.timeout(12000),
      });
      const data: any = await res.json().catch(() => null);
      if (!res.ok || !data?.link || !data?.transId) {
        throw new Error(data?.message || 'Fapshi n’a pas retourné de lien de paiement valide.');
      }
      redirectUrl = String(data.link);
      providerRef = String(data.transId);
      break;
    }

    case 'paystack': {
      const secret = (process.env.PAYSTACK_SECRET_KEY || '').trim();
      if (!secret) {
        throw new Error('Paystack nécessite PAYSTACK_SECRET_KEY configuré dans les secrets serveur.');
      }
      const paystackCurrency = (process.env.PAYSTACK_CURRENCY || 'USD').trim().toUpperCase();
      const paystackAmount =
        paystackCurrency === 'XOF' ? amountXAF * 100 : Math.round(baseUSD * 100);
      const res = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: params.userEmail && params.userEmail.includes('@') ? params.userEmail : 'client@thiboost.online',
          amount: paystackAmount,
          currency: paystackCurrency,
          reference: checkoutId,
          callback_url: returnUrl,
          metadata: { checkoutId, userId: params.userId },
        }),
        signal: AbortSignal.timeout(12000),
      });
      const data: any = await res.json().catch(() => null);
      if (!res.ok || !data?.status || !data?.data?.authorization_url) {
        throw new Error(data?.message || 'Paystack n’a pas pu initialiser la session de paiement.');
      }
      redirectUrl = String(data.data.authorization_url);
      providerRef = String(data.data.reference || checkoutId);
      break;
    }

    case 'flutterwave': {
      const secret = (process.env.FLUTTERWAVE_SECRET_KEY || '').trim();
      if (!secret) {
        throw new Error('Flutterwave nécessite FLUTTERWAVE_SECRET_KEY configuré dans les secrets serveur.');
      }
      const res = await fetch('https://api.flutterwave.com/v3/payments', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tx_ref: checkoutId,
          amount: baseUSD,
          currency: 'USD',
          redirect_url: returnUrl,
          customer: {
            email: params.userEmail && params.userEmail.includes('@') ? params.userEmail : 'client@thiboost.online',
            phonenumber: cleanPhone || undefined,
          },
          meta: { checkoutId, userId: params.userId },
          customizations: {
            title: 'ThiBoostPAY',
            description: 'Recharge portefeuille sécurisée',
          },
        }),
        signal: AbortSignal.timeout(12000),
      });
      const data: any = await res.json().catch(() => null);
      if (!res.ok || data?.status !== 'success' || !data?.data?.link) {
        throw new Error(data?.message || 'Flutterwave n’a pas retourné de lien de paiement.');
      }
      redirectUrl = String(data.data.link);
      providerRef = checkoutId;
      break;
    }

    case 'cinetpay': {
      const apikey = (process.env.CINETPAY_API_KEY || '').trim();
      const siteId = (process.env.CINETPAY_SITE_ID || '').trim();
      if (!apikey || !siteId) {
        throw new Error('CinetPay nécessite CINETPAY_API_KEY et CINETPAY_SITE_ID configurés dans les secrets serveur.');
      }
      const cinetAmount = Math.max(100, Math.ceil(amountXAF / 5) * 5);
      const res = await fetch('https://api-checkout.cinetpay.com/v2/payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apikey,
          site_id: siteId,
          transaction_id: checkoutId,
          amount: cinetAmount,
          currency: 'XAF',
          description: `Recharge ThiBoost (${checkoutId})`,
          return_url: returnUrl,
          notify_url: webhookUrl,
          channels: 'ALL',
          customer_email: params.userEmail && params.userEmail.includes('@') ? params.userEmail : 'client@thiboost.online',
          customer_phone_number: cleanPhone || undefined,
          metadata: JSON.stringify({ checkoutId, userId: params.userId }),
        }),
        signal: AbortSignal.timeout(12000),
      });
      const data: any = await res.json().catch(() => null);
      if (!res.ok || data?.code !== '201' || !data?.data?.payment_url) {
        throw new Error(data?.description || data?.message || 'CinetPay n’a pas retourné de lien de paiement.');
      }
      redirectUrl = String(data.data.payment_url);
      providerRef = checkoutId;
      break;
    }
  }

  if (!redirectUrl || !isAllowedProviderRedirectUrl(params.provider, redirectUrl)) {
    throw new Error("L'URL de redirection retournée par la plateforme n'est pas autorisée.");
  }

  const displayProviderName =
    params.provider === 'ikeepay'
      ? cleanOperator
        ? `ThiBoostPAY (${cleanOperator})`
        : 'ThiBoostPAY'
      : params.provider === 'saspay' && cleanOperator
      ? `SasPay (${cleanOperator})`
      : meta.shortLabel;

  const now = Date.now();
  const record: AutoCheckoutRecord = {
    checkoutId,
    provider: params.provider,
    providerName: displayProviderName,
    userId: params.userId,
    userEmail: params.userEmail || 'client@thiboost.online',
    phoneNumber: cleanPhone || undefined,
    detectedOperator: cleanOperator || undefined,
    detectedCountry: cleanCountry || undefined,
    baseUSD,
    bonusUSD,
    totalCreditedUSD,
    amountXAF,
    promoCode: params.promoCode,
    redirectUrl,
    providerRef,
    redirected: false,
    platformConfirmed: false,
    credited: false,
    status: 'INITIATED',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 45 * 60 * 1000).toISOString(),
  };

  checkoutsMap.set(checkoutId, record);
  persistCheckoutStore();

  return {
    checkout: record,
    sig,
    gateRedirectPath: `/api/wallet/auto-checkout/redirect/${encodeURIComponent(checkoutId)}?sig=${encodeURIComponent(sig)}`,
  };
}

/**
 * Strictly queries the external payment platform (or verifies cryptographically authenticated webhook records)
 * before returning platformConfirmed: true. Never trusts URL status flags or client input.
 */
export async function verifyCheckoutWithPlatform(
  checkout: AutoCheckoutRecord,
  extraParams?: { sessionId?: string; transactionId?: string; reference?: string }
): Promise<{
  confirmed: boolean;
  platformTxId?: string;
  platformStatus: string;
  verifiedAmountUSD?: number;
  message: string;
}> {
  if (checkout.platformConfirmed && checkout.platformTxId) {
    return {
      confirmed: true,
      platformTxId: checkout.platformTxId,
      platformStatus: checkout.platformStatus || 'CONFIRMED',
      verifiedAmountUSD: checkout.baseUSD,
      message: `Paiement confirmé par ${checkout.providerName}.`,
    };
  }

  const webhookMatch =
    verifiedWebhooks.get(`${checkout.provider}:${checkout.checkoutId}`) ||
    (checkout.providerRef ? verifiedWebhooks.get(`${checkout.provider}:${checkout.providerRef}`) : undefined);
  if (
    webhookMatch &&
    webhookMatch.provider === checkout.provider &&
    webhookMatch.verifiedSignature &&
    (!webhookMatch.checkoutId || webhookMatch.checkoutId === checkout.checkoutId) &&
    (webhookMatch.amountUSD === undefined || webhookMatch.amountUSD + 0.05 >= checkout.baseUSD)
  ) {
    return {
      confirmed: true,
      platformTxId: webhookMatch.platformTxId,
      platformStatus: 'WEBHOOK_CONFIRMED',
      verifiedAmountUSD: webhookMatch.amountUSD || checkout.baseUSD,
      message: `Confirmation automatique reçue pour ${checkout.providerName}.`,
    };
  }

  switch (checkout.provider) {
    case 'stripe': {
      const stripe = getStripeInstance();
      const sessionId = (extraParams?.sessionId || checkout.providerRef || '').trim();
      if (!stripe || !sessionId) {
        return { confirmed: false, platformStatus: 'PENDING', message: 'En attente de confirmation Stripe.' };
      }
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (
        session.payment_status === 'paid' &&
        session.metadata?.checkoutId === checkout.checkoutId &&
        session.metadata?.userId === checkout.userId
      ) {
        const paidUSD = Number(((session.amount_total || 0) / 100).toFixed(2));
        if (paidUSD + 0.02 < checkout.baseUSD) {
          return {
            confirmed: false,
            platformStatus: 'AMOUNT_MISMATCH',
            message: 'Le montant payé sur Stripe ne correspond pas au montant de la session.',
          };
        }
        return {
          confirmed: true,
          platformTxId: session.id,
          platformStatus: 'PAID',
          verifiedAmountUSD: paidUSD,
          message: 'Paiement vérifié directement auprès des serveurs Stripe.',
        };
      }
      return {
        confirmed: false,
        platformStatus: String(session.payment_status || 'unpaid').toUpperCase(),
        message: 'Paiement non encore finalisé côté Stripe.',
      };
    }

    case 'monetbil': {
      const lookupIds = [
        extraParams?.transactionId,
        extraParams?.reference,
        checkout.providerRef,
        checkout.checkoutId,
      ].filter((v): v is string => Boolean(v && v.trim()));

      for (const pid of lookupIds) {
        try {
          const form = new URLSearchParams();
          form.append('paymentId', pid);
          const resp = await fetch('https://api.monetbil.com/payment/v1/checkPayment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: form.toString(),
            signal: AbortSignal.timeout(10000),
          });
          const data: any = await resp.json().catch(() => null);
          const tx = data?.transaction || data;
          const st = tx?.status;
          const isSuccess =
            st === 1 || st === '1' || String(st).toUpperCase() === 'SUCCESS' || String(st).toUpperCase() === 'SUCCESSFUL';
          if (isSuccess) {
            const paidXAF = Number(tx?.amount || checkout.amountXAF);
            if (paidXAF + 5 < checkout.amountXAF) {
              return { confirmed: false, platformStatus: 'AMOUNT_MISMATCH', message: 'Montant Monetbil inférieur au montant attendu.' };
            }
            return {
              confirmed: true,
              platformTxId: String(tx?.transaction_id || tx?.paymentId || pid),
              platformStatus: 'SUCCESS',
              verifiedAmountUSD: checkout.baseUSD,
              message: 'Paiement confirmé en direct par les serveurs Monetbil.',
            };
          }
        } catch {
          // continue
        }
      }
      return {
        confirmed: false,
        platformStatus: 'PENDING',
        message: 'En attente de confirmation opérateur côté Monetbil.',
      };
    }

    case 'fapshi': {
      const apiuser = (process.env.FAPSHI_API_USER || '').trim();
      const apikey = (process.env.FAPSHI_API_KEY || '').trim();
      const transId = (extraParams?.transactionId || checkout.providerRef || '').trim();
      if (!apiuser || !apikey || !transId) {
        return { confirmed: false, platformStatus: 'PENDING', message: 'En attente de confirmation Fapshi.' };
      }
      const resp = await fetch(`https://live.fapshi.com/payment-status/${encodeURIComponent(transId)}`, {
        method: 'GET',
        headers: { apiuser, apikey, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      const data: any = await resp.json().catch(() => null);
      if (resp.ok && String(data?.status).toUpperCase() === 'SUCCESSFUL') {
        if (data?.externalId && data.externalId !== checkout.checkoutId) {
          return { confirmed: false, platformStatus: 'REF_MISMATCH', message: 'Référence Fapshi discordante.' };
        }
        const paidXAF = Number(data?.amount || 0);
        if (paidXAF > 0 && paidXAF + 5 < checkout.amountXAF) {
          return { confirmed: false, platformStatus: 'AMOUNT_MISMATCH', message: 'Montant Fapshi insuffisant.' };
        }
        return {
          confirmed: true,
          platformTxId: String(data.transId || transId),
          platformStatus: 'SUCCESSFUL',
          verifiedAmountUSD: checkout.baseUSD,
          message: 'Paiement confirmé en direct par Fapshi.',
        };
      }
      return {
        confirmed: false,
        platformStatus: String(data?.status || 'PENDING').toUpperCase(),
        message: 'Paiement en attente de validation Fapshi.',
      };
    }

    case 'paystack': {
      const secret = (process.env.PAYSTACK_SECRET_KEY || '').trim();
      const ref = (extraParams?.reference || checkout.providerRef || checkout.checkoutId).trim();
      if (!secret) {
        return { confirmed: false, platformStatus: 'PENDING', message: 'Configuration Paystack manquante.' };
      }
      const resp = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(ref)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      const data: any = await resp.json().catch(() => null);
      if (resp.ok && data?.status === true && data?.data?.status === 'success') {
        const psRef = String(data?.data?.reference || '').trim();
        const psMetaChk = String(data?.data?.metadata?.checkoutId || '').trim();
        if (psRef !== checkout.checkoutId && psMetaChk !== checkout.checkoutId && psRef !== checkout.providerRef) {
          return {
            confirmed: false,
            platformStatus: 'REF_MISMATCH',
            message: 'Référence Paystack discordante avec la session en cours.',
          };
        }
        const psCurrency = String(data?.data?.currency || '').toUpperCase();
        const psAmountMajor = Number(data?.data?.amount || 0) / 100;
        if (psAmountMajor > 0) {
          if (psCurrency === 'USD' && psAmountMajor + 0.05 < checkout.baseUSD) {
            return { confirmed: false, platformStatus: 'AMOUNT_MISMATCH', message: 'Montant Paystack insuffisant.' };
          }
          if ((psCurrency === 'XAF' || psCurrency === 'XOF') && psAmountMajor < checkout.amountXAF * 0.92) {
            return { confirmed: false, platformStatus: 'AMOUNT_MISMATCH', message: 'Montant FCFA Paystack insuffisant.' };
          }
        }
        const txId = String(data.data.id || psRef || ref);
        if (isPlatformRefAlreadyUsed('paystack', txId)) {
          return { confirmed: false, platformStatus: 'REF_ALREADY_USED', message: 'Transaction Paystack déjà créditée.' };
        }
        return {
          confirmed: true,
          platformTxId: txId,
          platformStatus: 'SUCCESS',
          verifiedAmountUSD: checkout.baseUSD,
          message: 'Paiement confirmé en direct par Paystack.',
        };
      }
      return {
        confirmed: false,
        platformStatus: String(data?.data?.status || 'PENDING').toUpperCase(),
        message: 'Paiement non encore confirmé par Paystack.',
      };
    }

    case 'flutterwave': {
      const secret = (process.env.FLUTTERWAVE_SECRET_KEY || '').trim();
      if (!secret) {
        return { confirmed: false, platformStatus: 'PENDING', message: 'Configuration Flutterwave manquante.' };
      }
      const txId = (extraParams?.transactionId || '').trim();
      const url = txId
        ? `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(txId)}/verify`
        : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(checkout.checkoutId)}`;
      const resp = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      const data: any = await resp.json().catch(() => null);
      if (
        resp.ok &&
        data?.status === 'success' &&
        data?.data?.status === 'successful' &&
        data?.data?.tx_ref === checkout.checkoutId
      ) {
        const paidUSD = Number(data?.data?.charged_amount || data?.data?.amount || checkout.baseUSD);
        if (paidUSD + 0.05 < checkout.baseUSD) {
          return { confirmed: false, platformStatus: 'AMOUNT_MISMATCH', message: 'Montant Flutterwave insuffisant.' };
        }
        return {
          confirmed: true,
          platformTxId: String(data.data.id || checkout.checkoutId),
          platformStatus: 'SUCCESSFUL',
          verifiedAmountUSD: checkout.baseUSD,
          message: 'Paiement confirmé en direct par Flutterwave.',
        };
      }
      return {
        confirmed: false,
        platformStatus: String(data?.data?.status || 'PENDING').toUpperCase(),
        message: 'Paiement non encore confirmé par Flutterwave.',
      };
    }

    case 'cinetpay': {
      const apikey = (process.env.CINETPAY_API_KEY || '').trim();
      const siteId = (process.env.CINETPAY_SITE_ID || '').trim();
      if (!apikey || !siteId) {
        return { confirmed: false, platformStatus: 'PENDING', message: 'Configuration CinetPay manquante.' };
      }
      const resp = await fetch('https://api-checkout.cinetpay.com/v2/payment/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apikey,
          site_id: siteId,
          transaction_id: checkout.checkoutId,
        }),
        signal: AbortSignal.timeout(10000),
      });
      const data: any = await resp.json().catch(() => null);
      if (resp.ok && data?.code === '00' && data?.data?.status === 'ACCEPTED') {
        const paidXAF = Number(data?.data?.amount || 0);
        if (paidXAF > 0 && paidXAF + 5 < checkout.amountXAF) {
          return { confirmed: false, platformStatus: 'AMOUNT_MISMATCH', message: 'Montant CinetPay insuffisant.' };
        }
        return {
          confirmed: true,
          platformTxId: String(data.data.operator_id || checkout.checkoutId),
          platformStatus: 'ACCEPTED',
          verifiedAmountUSD: checkout.baseUSD,
          message: 'Paiement confirmé en direct par CinetPay.',
        };
      }
      return {
        confirmed: false,
        platformStatus: String(data?.data?.status || 'PENDING').toUpperCase(),
        message: 'Paiement en attente de confirmation CinetPay.',
      };
    }

    case 'ikeepay': {
      const creds = getIkeePayCredentials();
      const candidateRefs = Array.from(
        new Set(
          [extraParams?.transactionId, extraParams?.reference, checkout.providerRef, checkout.checkoutId].filter(
            (v): v is string => Boolean(v && v.trim())
          )
        )
      );

      if ((creds.secretKey || creds.publicKey) && candidateRefs.length > 0) {
        const verifyHeaders: Record<string, string> = { Accept: 'application/json' };
        if (creds.secretKey) {
          verifyHeaders['x-api-key'] = creds.secretKey;
          verifyHeaders['Authorization'] = `Bearer ${creds.secretKey}`;
        }
        if (creds.publicKey) {
          verifyHeaders['x-auth-token'] = creds.publicKey;
        }

        for (const ref of candidateRefs) {
          const ep = `${creds.apiBaseUrl}/checkout-verify/${encodeURIComponent(ref)}`;
          try {
            const resp = await fetch(ep, {
              method: 'GET',
              headers: verifyHeaders,
              signal: AbortSignal.timeout(5000),
            });
            if (!resp.ok) continue;
            const apiData: any = await resp.json().catch(() => null);
            const payload = apiData?.data || apiData;
            const remoteStatus = String(payload?.status || '').toLowerCase();
            const remoteEvent = String(payload?.event || apiData?.event || '').toLowerCase();
            const isPaid =
              remoteEvent === 'payment.success' ||
              /(success|paid|completed|approved|successful)/.test(remoteStatus);

            if (isPaid) {
              const remoteOrderId = String(payload?.order_id || payload?.metadata?.order_id || '').trim();
              if (
                remoteOrderId &&
                remoteOrderId !== checkout.checkoutId &&
                remoteOrderId !== checkout.providerRef
              ) {
                return {
                  confirmed: false,
                  platformStatus: 'REF_MISMATCH',
                  message: 'Référence de commande ThiBoostPAY discordante.',
                };
              }

              const remoteCurrency = String(payload?.currency || '').toUpperCase();
              const remoteAmount = Number(payload?.amount || 0);
              if (remoteAmount > 0) {
                if (remoteCurrency === 'USD' && remoteAmount + 0.05 < checkout.baseUSD) {
                  return {
                    confirmed: false,
                    platformStatus: 'AMOUNT_MISMATCH',
                    message: 'Le montant confirmé par la passerelle est inférieur au montant attendu.',
                  };
                }
                if (
                  (remoteCurrency === 'XAF' || remoteCurrency === 'XOF' || remoteCurrency === 'FCFA') &&
                  remoteAmount < checkout.amountXAF * 0.92
                ) {
                  return {
                    confirmed: false,
                    platformStatus: 'AMOUNT_MISMATCH',
                    message: 'Le montant FCFA confirmé par la passerelle est inférieur au montant attendu.',
                  };
                }
              }

              const resolvedTxId = String(
                payload?.ikeepay_ref || payload?.id || payload?.reference || payload?.tx_ref || ref
              );
              if (isPlatformRefAlreadyUsed('ikeepay', resolvedTxId)) {
                continue;
              }
              // If verified via a client-supplied reference rather than server checkoutId/providerRef, require order_id match
              if (
                !remoteOrderId &&
                ref !== checkout.checkoutId &&
                ref !== checkout.providerRef
              ) {
                continue;
              }

              return {
                confirmed: true,
                platformTxId: resolvedTxId,
                platformStatus: remoteStatus ? remoteStatus.toUpperCase() : 'COMPLETED',
                verifiedAmountUSD: checkout.baseUSD,
                message: 'Paiement confirmé automatiquement via ThiBoostPAY.',
              };
            }
          } catch {
            // continue checking next ref or webhook
          }
        }
      }

      // Check verified webhook events matched strictly by checkoutId/providerRef, or verified non-generic email with amount parity
      for (const evt of verifiedWebhooks.values()) {
        if (evt.provider === 'ikeepay' && evt.verifiedSignature) {
          if (evt.checkoutId && evt.checkoutId !== checkout.checkoutId) {
            continue;
          }
          if (evt.amountUSD !== undefined && evt.amountUSD + 0.05 < checkout.baseUSD) {
            continue;
          }
          if (isPlatformRefAlreadyUsed('ikeepay', evt.platformTxId)) {
            continue;
          }
          const hasSpecificCheckoutEmail =
            Boolean(checkout.userEmail) && checkout.userEmail.toLowerCase() !== 'client@thiboost.online';
          const emailMatch =
            !evt.checkoutId &&
            hasSpecificCheckoutEmail &&
            Boolean(evt.payerEmail) &&
            evt.payerEmail!.toLowerCase() === checkout.userEmail.toLowerCase() &&
            evt.amountUSD !== undefined &&
            evt.amountUSD + 0.05 >= checkout.baseUSD;
          if (
            evt.checkoutId === checkout.checkoutId ||
            (checkout.providerRef && evt.providerRef === checkout.providerRef) ||
            emailMatch
          ) {
            return {
              confirmed: true,
              platformTxId: evt.platformTxId,
              platformStatus: 'WEBHOOK_CONFIRMED',
              verifiedAmountUSD: evt.amountUSD || checkout.baseUSD,
              message: 'Paiement confirmé automatiquement par ThiBoostPAY.',
            };
          }
        }
      }

      return {
        confirmed: false,
        platformStatus: 'AWAITING_THIBOOSTPAY_CONFIRMATION',
        message: 'En attente de la confirmation de votre paiement ThiBoostPAY.',
      };
    }

    case 'saspay': {
      const creds = getSasPayCredentials();
      const sessionId = (checkout.providerRef || '').trim();
      const candidateKeys = creds.apiKeys.length > 0 ? creds.apiKeys : creds.apiKey ? [creds.apiKey] : [];

      if (creds.apiConfigured && sessionId && sessionId !== checkout.checkoutId) {
        for (const candidateKey of candidateKeys) {
          try {
            const resp = await fetch(`${creds.apiBaseUrl}/checkout-sessions/${encodeURIComponent(sessionId)}/status/`, {
              method: 'GET',
              headers: {
                Authorization: `Bearer ${candidateKey}`,
                Accept: 'application/json',
              },
              signal: AbortSignal.timeout(8000),
            });
            if (resp.status === 401 || resp.status === 403) continue;
            const apiData: any = await resp.json().catch(() => null);
            const payload = apiData?.data || apiData;
            const st = String(payload?.status || '').toUpperCase();
            const txSt = String(payload?.transaction_status || '').toUpperCase();

            if (resp.ok && (st === 'PAID' || txSt === 'SUCCESS')) {
              const metaChk = String(payload?.metadata?.checkoutId || payload?.external_reference || '').trim();
              if (metaChk && metaChk !== checkout.checkoutId) {
                return { confirmed: false, platformStatus: 'REF_MISMATCH', message: 'Session SasPay discordante.' };
              }
              const paidCur = String(payload?.currency || '').toUpperCase();
              const paidAmt = Number(payload?.net_amount || payload?.requested_amount || payload?.amount || 0);
              if (paidAmt > 0) {
                if (paidCur === 'USD' && paidAmt + 0.05 < checkout.baseUSD) {
                  return { confirmed: false, platformStatus: 'AMOUNT_MISMATCH', message: 'Montant SasPay inférieur au montant attendu.' };
                }
                if ((paidCur === 'XAF' || paidCur === 'XOF') && paidAmt < checkout.amountXAF * 0.92) {
                  return { confirmed: false, platformStatus: 'AMOUNT_MISMATCH', message: 'Montant FCFA SasPay inférieur au montant attendu.' };
                }
              }
              const txId = String(payload?.transaction_id || payload?.transaction_reference || sessionId);
              if (isPlatformRefAlreadyUsed('saspay', txId)) {
                return { confirmed: false, platformStatus: 'REF_ALREADY_USED', message: 'Transaction SasPay déjà utilisée.' };
              }
              return {
                confirmed: true,
                platformTxId: txId,
                platformStatus: 'PAID',
                verifiedAmountUSD: checkout.baseUSD,
                message: 'Paiement confirmé par SasPay.',
              };
            }
            break;
          } catch {
            // fallback to next key / transaction verify / webhook cache
          }
        }
      }

      const txCandidate = (extraParams?.transactionId || extraParams?.reference || '').trim();
      if (creds.apiConfigured && txCandidate) {
        for (const candidateKey of candidateKeys) {
          try {
            const resp = await fetch(`${creds.apiBaseUrl}/payments/${encodeURIComponent(txCandidate)}/verify/`, {
              method: 'GET',
              headers: {
                Authorization: `Bearer ${candidateKey}`,
                Accept: 'application/json',
              },
              signal: AbortSignal.timeout(8000),
            });
            if (resp.status === 401 || resp.status === 403) continue;
            const apiData: any = await resp.json().catch(() => null);
            const payload = apiData?.data || apiData;
            if (resp.ok && String(payload?.status || '').toUpperCase() === 'SUCCESS') {
              const metaChk = String(payload?.metadata?.checkoutId || payload?.external_reference || '').trim();
              const payloadSession = String(payload?.checkout_session || payload?.session_id || '').trim();
              const belongsToCheckout =
                metaChk === checkout.checkoutId ||
                (Boolean(sessionId) && payloadSession === sessionId);
              if (!belongsToCheckout) {
                return {
                  confirmed: false,
                  platformStatus: 'REF_MISMATCH',
                  message: 'Cette transaction SasPay ne correspond pas à votre session de paiement.',
                };
              }
              const paidCur = String(payload?.currency || '').toUpperCase();
              const paidAmt = Number(payload?.net_amount || payload?.requested_amount || payload?.amount || 0);
              if (paidAmt > 0) {
                if (paidCur === 'USD' && paidAmt + 0.05 < checkout.baseUSD) {
                  return { confirmed: false, platformStatus: 'AMOUNT_MISMATCH', message: 'Montant SasPay inférieur au montant attendu.' };
                }
                if ((paidCur === 'XAF' || paidCur === 'XOF') && paidAmt < checkout.amountXAF * 0.92) {
                  return { confirmed: false, platformStatus: 'AMOUNT_MISMATCH', message: 'Montant FCFA SasPay inférieur au montant attendu.' };
                }
              }
              const resolvedTxId = String(payload?.id || payload?.reference || txCandidate);
              if (isPlatformRefAlreadyUsed('saspay', resolvedTxId)) {
                return { confirmed: false, platformStatus: 'REF_ALREADY_USED', message: 'Transaction SasPay déjà utilisée.' };
              }
              return {
                confirmed: true,
                platformTxId: resolvedTxId,
                platformStatus: 'SUCCESS',
                verifiedAmountUSD: checkout.baseUSD,
                message: 'Paiement confirmé par SasPay.',
              };
            }
            break;
          } catch {
            // ignore
          }
        }
      }

      // Check verified webhook cache for SasPay
      for (const evt of verifiedWebhooks.values()) {
        if (evt.provider === 'saspay' && evt.verifiedSignature) {
          if (evt.checkoutId && evt.checkoutId !== checkout.checkoutId) continue;
          if (evt.amountUSD !== undefined && evt.amountUSD + 0.05 < checkout.baseUSD) continue;
          if (isPlatformRefAlreadyUsed('saspay', evt.platformTxId)) continue;
          const hasSpecificCheckoutEmail =
            Boolean(checkout.userEmail) && checkout.userEmail.toLowerCase() !== 'client@thiboost.online';
          const emailMatch =
            !evt.checkoutId &&
            hasSpecificCheckoutEmail &&
            Boolean(evt.payerEmail) &&
            evt.payerEmail!.toLowerCase() === checkout.userEmail.toLowerCase() &&
            evt.amountUSD !== undefined &&
            evt.amountUSD + 0.05 >= checkout.baseUSD;
          if (
            evt.checkoutId === checkout.checkoutId ||
            (checkout.providerRef && evt.providerRef === checkout.providerRef) ||
            emailMatch
          ) {
            return {
              confirmed: true,
              platformTxId: evt.platformTxId,
              platformStatus: 'WEBHOOK_CONFIRMED',
              verifiedAmountUSD: evt.amountUSD || checkout.baseUSD,
              message: 'Paiement confirmé automatiquement par SasPay.',
            };
          }
        }
      }

      return {
        confirmed: false,
        platformStatus: 'PENDING',
        message: 'En attente de confirmation de votre paiement SasPay.',
      };
    }
  }
}

export function registerVerifiedWebhook(event: VerifiedWebhookEvent): AutoCheckoutRecord | undefined {
  const primaryKey = `${event.provider}:${event.checkoutId || event.providerRef}`;
  verifiedWebhooks.set(primaryKey, event);
  if (event.providerRef) {
    verifiedWebhooks.set(`${event.provider}:${event.providerRef}`, event);
  }

  let matched: AutoCheckoutRecord | undefined = event.checkoutId ? checkoutsMap.get(event.checkoutId) : undefined;
  if (matched && matched.provider !== event.provider) {
    matched = undefined;
  }

  if (!matched && event.providerRef) {
    matched = Array.from(checkoutsMap.values()).find(
      (c) => c.provider === event.provider && c.providerRef === event.providerRef
    );
  }

  if (!matched && !event.checkoutId && event.provider === 'ikeepay' && event.payerEmail) {
    const cleanEmail = event.payerEmail.trim().toLowerCase();
    if (cleanEmail && cleanEmail !== 'client@thiboost.online') {
      matched = Array.from(checkoutsMap.values())
        .reverse()
        .find(
          (c) =>
            c.provider === 'ikeepay' &&
            c.redirected &&
            !c.credited &&
            c.userEmail.toLowerCase() === cleanEmail &&
            (event.amountUSD === undefined || event.amountUSD + 0.05 >= c.baseUSD)
        );
    }
  }

  // Strictly refuse crediting via webhook unless redirection occurred and amount matches
  if (
    matched &&
    matched.redirected &&
    (event.amountUSD === undefined || event.amountUSD + 0.05 >= matched.baseUSD)
  ) {
    matched.platformConfirmed = true;
    matched.platformConfirmedAt = new Date().toISOString();
    matched.platformStatus = 'WEBHOOK_CONFIRMED';
    matched.platformTxId = event.platformTxId;
    if (matched.status !== 'CREDITED') {
      matched.status = 'CONFIRMED';
    }
    persistCheckoutStore();
    return matched;
  }

  return undefined;
}

export function isPlatformRefAlreadyUsed(provider: AutoPaymentProviderId, platformTxId: string): boolean {
  const key = `${provider}:${platformTxId.trim().toUpperCase()}`;
  return usedPlatformRefs.has(key);
}

export function finalizeAutoCheckoutCredit(params: {
  checkout: AutoCheckoutRecord;
  platformTxId: string;
  platformStatus: string;
  onApplyCredit: (checkout: AutoCheckoutRecord, platformTxId: string) => {
    transaction: any;
    newBalanceUSD: number;
  };
}): {
  alreadyCredited: boolean;
  transaction: any;
  newBalanceUSD?: number;
} {
  const { checkout, platformTxId, platformStatus } = params;

  if (!checkout.redirected) {
    throw new Error('Redirection de paiement obligatoire avant tout crédit.');
  }

  if (!Number.isFinite(checkout.baseUSD) || checkout.baseUSD <= 0 || !Number.isFinite(checkout.totalCreditedUSD) || checkout.totalCreditedUSD <= 0) {
    throw new Error('Montant de session de paiement invalide.');
  }

  if (checkout.credited && checkout.transaction) {
    return { alreadyCredited: true, transaction: checkout.transaction };
  }

  const refKey = `${checkout.provider}:${platformTxId.trim().toUpperCase()}`;
  if (usedPlatformRefs.has(refKey)) {
    throw new Error('Cette transaction plateforme a déjà été utilisée pour créditer un solde.');
  }

  checkout.platformConfirmed = true;
  checkout.platformConfirmedAt = checkout.platformConfirmedAt || new Date().toISOString();
  checkout.platformStatus = platformStatus;
  checkout.platformTxId = platformTxId;
  checkout.credited = true;
  checkout.creditedAt = new Date().toISOString();
  checkout.status = 'CREDITED';

  usedPlatformRefs.set(refKey, {
    checkoutId: checkout.checkoutId,
    userId: checkout.userId,
    creditedAt: checkout.creditedAt,
  });

  const { transaction, newBalanceUSD } = params.onApplyCredit(checkout, platformTxId);
  checkout.transaction = transaction;
  persistCheckoutStore();

  return { alreadyCredited: false, transaction, newBalanceUSD };
}
