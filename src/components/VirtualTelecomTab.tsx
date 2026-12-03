import React, { useState, useMemo, useEffect } from 'react';
import {
  Smartphone,
  Wifi,
  Mail,
  Globe,
  Check,
  Copy,
  RefreshCw,
  ShoppingBag,
  ShieldCheck,
  Search,
  AlertCircle,
  QrCode,
  MessageSquare,
  Inbox,
  ArrowRight,
  Lock,
} from 'lucide-react';
import { Currency, UserAccount } from '../types';
import { formatCurrency } from '../lib/formatters';
import { VIPDiscountStatus } from '../lib/loyaltyDiscount';
import { IconSimMailVault, IconWalletGold, IconEncryptedLock } from './ThiBoostIcons';

export type TelecomCategory = 'number' | 'esim' | 'email';

export interface TelecomOrderRecord {
  id: string;
  category: TelecomCategory;
  title: string;
  country?: string;
  appOrProvider: string;
  planLabel: string;
  quantity: number;
  amountUSD: number;
  status: 'En attente API' | 'Actif' | 'Livré' | 'Expiré';
  assignedValue?: string;
  secondaryValue?: string;
  smsCode?: string;
  smdpAddress?: string;
  activationCode?: string;
  createdAt: string;
  customNote?: string;
}

interface VirtualTelecomTabProps {
  balanceUSD: number;
  currency: Currency;
  currentUser: UserAccount | null;
  vipStatus?: VIPDiscountStatus;
  onRequireAuth: () => void;
  onOpenDeposit: () => void;
  onPurchaseCompleted: (newBalanceUSD: number, amountUSD: number, summaryTitle: string) => Promise<void> | void;
}

interface CountryOption {
  code: string;
  name: string;
  dial: string;
  flag: string;
  multiplier: number;
}

interface AppOtpOption {
  id: string;
  name: string;
  baseOtpUSD: number;
  baseRental7dUSD: number;
  baseRental30dUSD: number;
}

interface EsimDestinationOption {
  id: string;
  name: string;
  flag: string;
  coverage: string;
  base1GbUSD: number;
}

interface EsimPlanOption {
  id: string;
  dataLabel: string;
  validityLabel: string;
  multiplier: number;
}

interface EmailPackOption {
  id: string;
  name: string;
  detail: string;
  unitPriceUSD: number;
  minQty: number;
}

const NUMBER_COUNTRIES: CountryOption[] = [
  { code: 'CM', name: 'Cameroun', dial: '+237', flag: '🇨🇲', multiplier: 1.0 },
  { code: 'FR', name: 'France', dial: '+33', flag: '🇫🇷', multiplier: 1.45 },
  { code: 'US', name: 'États-Unis', dial: '+1', flag: '🇺🇸', multiplier: 1.25 },
  { code: 'CA', name: 'Canada', dial: '+1', flag: '🇨🇦', multiplier: 1.35 },
  { code: 'GB', name: 'Royaume-Uni', dial: '+44', flag: '🇬🇧', multiplier: 1.3 },
  { code: 'CI', name: "Côte d'Ivoire", dial: '+225', flag: '🇨🇮', multiplier: 1.05 },
  { code: 'SN', name: 'Sénégal', dial: '+221', flag: '🇸🇳', multiplier: 1.05 },
  { code: 'NG', name: 'Nigeria', dial: '+234', flag: '🇳🇬', multiplier: 0.9 },
  { code: 'MA', name: 'Maroc', dial: '+212', flag: '🇲🇦', multiplier: 1.15 },
  { code: 'DE', name: 'Allemagne', dial: '+49', flag: '🇩🇪', multiplier: 1.4 },
  { code: 'BR', name: 'Brésil', dial: '+55', flag: '🇧🇷', multiplier: 0.95 },
  { code: 'ID', name: 'Indonésie', dial: '+62', flag: '🇮🇩', multiplier: 0.85 },
];

const NUMBER_APPS: AppOtpOption[] = [
  { id: 'whatsapp', name: 'WhatsApp', baseOtpUSD: 1.45, baseRental7dUSD: 4.9, baseRental30dUSD: 12.5 },
  { id: 'telegram', name: 'Telegram', baseOtpUSD: 1.1, baseRental7dUSD: 3.9, baseRental30dUSD: 9.9 },
  { id: 'tiktok', name: 'TikTok', baseOtpUSD: 0.85, baseRental7dUSD: 3.2, baseRental30dUSD: 8.5 },
  { id: 'instagram', name: 'Instagram', baseOtpUSD: 0.9, baseRental7dUSD: 3.4, baseRental30dUSD: 8.9 },
  { id: 'facebook', name: 'Facebook', baseOtpUSD: 0.85, baseRental7dUSD: 3.2, baseRental30dUSD: 8.5 },
  { id: 'google', name: 'Google / Gmail', baseOtpUSD: 1.25, baseRental7dUSD: 4.5, baseRental30dUSD: 11.2 },
  { id: 'openai', name: 'ChatGPT / OpenAI', baseOtpUSD: 1.15, baseRental7dUSD: 4.1, baseRental30dUSD: 10.5 },
  { id: 'paypal', name: 'PayPal', baseOtpUSD: 1.85, baseRental7dUSD: 5.9, baseRental30dUSD: 15.0 },
  { id: 'snapchat', name: 'Snapchat', baseOtpUSD: 0.95, baseRental7dUSD: 3.5, baseRental30dUSD: 9.2 },
  { id: 'twitter', name: 'X / Twitter', baseOtpUSD: 0.95, baseRental7dUSD: 3.5, baseRental30dUSD: 9.2 },
  { id: 'other', name: 'Autre Application (Universel)', baseOtpUSD: 1.3, baseRental7dUSD: 4.6, baseRental30dUSD: 11.8 },
];

const ESIM_DESTINATIONS: EsimDestinationOption[] = [
  { id: 'africa', name: 'Afrique Panafricaine', flag: '🌍', coverage: '28 pays dont CM, CI, SN, GA, MA', base1GbUSD: 4.9 },
  { id: 'europe', name: 'Europe Multi-Pays', flag: '🇪🇺', coverage: '35 pays UE + Suisse & UK', base1GbUSD: 4.2 },
  { id: 'france', name: 'France', flag: '🇫🇷', coverage: 'Orange / Bouygues 5G', base1GbUSD: 3.8 },
  { id: 'usa-ca', name: 'États-Unis & Canada', flag: '🇺🇸', coverage: 'AT&T / T-Mobile / Rogers 5G', base1GbUSD: 4.5 },
  { id: 'uae', name: 'Dubaï & Émirats (EAU)', flag: '🇦🇪', coverage: 'Etisalat / Du 5G', base1GbUSD: 5.2 },
  { id: 'uk', name: 'Royaume-Uni', flag: '🇬🇧', coverage: 'EE / Vodafone 5G', base1GbUSD: 3.9 },
  { id: 'turkey', name: 'Turquie', flag: '🇹🇷', coverage: 'Turkcell 4.5G/5G', base1GbUSD: 3.6 },
  { id: 'global', name: 'Monde Global (140+ pays)', flag: '✈️', coverage: 'Couverture internationale 4G/5G', base1GbUSD: 7.9 },
];

const ESIM_PLANS: EsimPlanOption[] = [
  { id: '1gb-7d', dataLabel: '1 Go Data', validityLabel: '7 jours', multiplier: 1.0 },
  { id: '3gb-15d', dataLabel: '3 Go Data', validityLabel: '15 jours', multiplier: 1.95 },
  { id: '5gb-30d', dataLabel: '5 Go Data', validityLabel: '30 jours', multiplier: 2.8 },
  { id: '10gb-30d', dataLabel: '10 Go Data', validityLabel: '30 jours', multiplier: 4.4 },
  { id: '20gb-30d', dataLabel: '20 Go Data', validityLabel: '30 jours', multiplier: 6.9 },
  { id: 'unlimited-15d', dataLabel: 'Data Illimitée', validityLabel: '15 jours', multiplier: 8.5 },
];

const EMAIL_PACKS: EmailPackOption[] = [
  {
    id: 'gmail-fresh',
    name: 'Gmail Vérifié SMS (Neuf)',
    detail: 'Adresse Google @gmail.com vérifiée par SMS avec email de récupération inclus.',
    unitPriceUSD: 0.95,
    minQty: 1,
  },
  {
    id: 'gmail-aged',
    name: 'Gmail Ancien (Aged 2021–2023)',
    detail: 'Compte Gmail ancien haute confiance idéal pour YouTube, Ads et réseaux sociaux.',
    unitPriceUSD: 2.8,
    minQty: 1,
  },
  {
    id: 'outlook-pro',
    name: 'Outlook / Hotmail Vérifié',
    detail: 'Boîte Microsoft @outlook.com / @hotmail.com prête avec IMAP/SMTP activé.',
    unitPriceUSD: 0.65,
    minQty: 1,
  },
  {
    id: 'yahoo-verified',
    name: 'Yahoo Mail Vérifié',
    detail: 'Compte Yahoo Mail vérifié pour inscriptions multi-plateformes.',
    unitPriceUSD: 0.75,
    minQty: 1,
  },
  {
    id: 'proton-private',
    name: 'ProtonMail Privé Chiffré',
    detail: 'Boîte mail suisse chiffrée de bout en bout avec accès sécurisé.',
    unitPriceUSD: 1.9,
    minQty: 1,
  },
  {
    id: 'business-custom',
    name: 'Email Professionnel Domaine (.com)',
    detail: 'Adresse pro personnalisée nom@entreprise.com livrée avec accès webmail.',
    unitPriceUSD: 4.5,
    minQty: 1,
  },
];

export const VirtualTelecomTab: React.FC<VirtualTelecomTabProps> = ({
  balanceUSD,
  currency,
  currentUser,
  vipStatus,
  onRequireAuth,
  onOpenDeposit,
  onPurchaseCompleted,
}) => {
  const [activeCategory, setActiveCategory] = useState<TelecomCategory>('number');

  // Virtual Number state
  const [countrySearch, setCountrySearch] = useState('');
  const [selectedCountry, setSelectedCountry] = useState<CountryOption>(NUMBER_COUNTRIES[0]);
  const [selectedApp, setSelectedApp] = useState<AppOtpOption>(NUMBER_APPS[0]);
  const [numberMode, setNumberMode] = useState<'otp' | '7d' | '30d'>('otp');

  // eSIM state
  const [selectedDestination, setSelectedDestination] = useState<EsimDestinationOption>(ESIM_DESTINATIONS[0]);
  const [selectedEsimPlan, setSelectedEsimPlan] = useState<EsimPlanOption>(ESIM_PLANS[2]);

  // Email state
  const [selectedEmailPack, setSelectedEmailPack] = useState<EmailPackOption>(EMAIL_PACKS[0]);
  const [emailQuantity, setEmailQuantity] = useState<number>(1);
  const [customNote, setCustomNote] = useState<string>('');

  // Orders & UI feedback
  const storageKey = `thiboost_telecom_orders_${currentUser?.uid || 'guest'}`;
  const [orders, setOrders] = useState<TelecomOrderRecord[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [checkingOrderId, setCheckingOrderId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [apiConnected, setApiConnected] = useState<boolean>(false);

  // Persist user telecom orders silently & fetch server state
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) setOrders(JSON.parse(saved));
    } catch {
      // ignore
    }

    const uidParam = currentUser?.uid ? `?userId=${encodeURIComponent(currentUser.uid)}` : '';
    fetch(`/api/telecom/catalog`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.apiConfigured === 'boolean') {
          setApiConnected(data.apiConfigured);
        }
      })
      .catch(() => null);

    fetch(`/api/telecom/orders${uidParam}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.success && Array.isArray(data.orders) && data.orders.length > 0) {
          setOrders((prev) => {
            const merged = [
              ...data.orders,
              ...prev.filter((lo) => !data.orders.some((so: TelecomOrderRecord) => so.id === lo.id)),
            ];
            try {
              localStorage.setItem(storageKey, JSON.stringify(merged));
            } catch {
              // ignore
            }
            return merged;
          });
        }
      })
      .catch(() => null);
  }, [currentUser?.uid, storageKey]);

  const filteredCountries = useMemo(() => {
    const q = countrySearch.trim().toLowerCase();
    if (!q) return NUMBER_COUNTRIES;
    return NUMBER_COUNTRIES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.dial.includes(q) ||
        c.code.toLowerCase().includes(q)
    );
  }, [countrySearch]);

  // Pricing calculations
  const basePriceUSD = useMemo(() => {
    if (activeCategory === 'number') {
      const appPrice =
        numberMode === 'otp'
          ? selectedApp.baseOtpUSD
          : numberMode === '7d'
          ? selectedApp.baseRental7dUSD
          : selectedApp.baseRental30dUSD;
      return Number((appPrice * selectedCountry.multiplier).toFixed(2));
    }
    if (activeCategory === 'esim') {
      return Number((selectedDestination.base1GbUSD * selectedEsimPlan.multiplier).toFixed(2));
    }
    const qty = Math.max(1, emailQuantity);
    const bulkFactor = qty >= 25 ? 0.85 : qty >= 10 ? 0.9 : qty >= 5 ? 0.95 : 1;
    return Number((selectedEmailPack.unitPriceUSD * qty * bulkFactor).toFixed(2));
  }, [
    activeCategory,
    selectedCountry,
    selectedApp,
    numberMode,
    selectedDestination,
    selectedEsimPlan,
    selectedEmailPack,
    emailQuantity,
  ]);

  const vipDiscountPercent = vipStatus?.isEligibleForDiscount ? vipStatus.discountPercent : 0;
  const finalPriceUSD = useMemo(() => {
    if (vipDiscountPercent <= 0) return basePriceUSD;
    return Number((basePriceUSD * (1 - vipDiscountPercent / 100)).toFixed(2));
  }, [basePriceUSD, vipDiscountPercent]);

  const currentSelectionSummary = useMemo(() => {
    if (activeCategory === 'number') {
      const modeText =
        numberMode === 'otp'
          ? 'Activation OTP unique (15 min)'
          : numberMode === '7d'
          ? 'Location dédiée 7 jours'
          : 'Location dédiée 30 jours';
      return {
        title: `Numéro ${selectedCountry.name} · ${selectedApp.name}`,
        country: `${selectedCountry.flag} ${selectedCountry.name} (${selectedCountry.dial})`,
        appOrProvider: selectedApp.name,
        planLabel: modeText,
        quantity: 1,
      };
    }
    if (activeCategory === 'esim') {
      return {
        title: `eSIM ${selectedDestination.name} · ${selectedEsimPlan.dataLabel}`,
        country: `${selectedDestination.flag} ${selectedDestination.name}`,
        appOrProvider: selectedDestination.coverage,
        planLabel: `${selectedEsimPlan.dataLabel} · Validité ${selectedEsimPlan.validityLabel}`,
        quantity: 1,
      };
    }
    return {
      title: `${emailQuantity}x ${selectedEmailPack.name}`,
      country: 'Livraison mondiale',
      appOrProvider: selectedEmailPack.name,
      planLabel: `${emailQuantity} compte(s) prêt(s) à l'emploi`,
      quantity: emailQuantity,
    };
  }, [
    activeCategory,
    selectedCountry,
    selectedApp,
    numberMode,
    selectedDestination,
    selectedEsimPlan,
    selectedEmailPack,
    emailQuantity,
  ]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // fallback ignore
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!currentUser) {
      onRequireAuth();
      return;
    }

    if (balanceUSD < finalPriceUSD) {
      setFeedback({
        type: 'error',
        text: `Solde insuffisant (${formatCurrency(balanceUSD, currency)} disponible pour ${formatCurrency(finalPriceUSD, currency)} requis). Rechargez votre compte pour continuer.`,
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/telecom/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: activeCategory,
          title: currentSelectionSummary.title,
          country: currentSelectionSummary.country,
          appOrProvider: currentSelectionSummary.appOrProvider,
          planLabel: currentSelectionSummary.planLabel,
          quantity: currentSelectionSummary.quantity,
          amountUSD: finalPriceUSD,
          customNote: customNote.trim() || undefined,
          userId: currentUser.uid,
          userEmail: currentUser.email || currentUser.phoneNumber || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Impossible de valider la commande.');
      }

      const newOrder: TelecomOrderRecord = data.order;
      const updatedOrders = [newOrder, ...orders];
      setOrders(updatedOrders);
      try {
        localStorage.setItem(storageKey, JSON.stringify(updatedOrders));
      } catch {
        // ignore
      }

      const nextBalance = Number(Math.max(0, balanceUSD - finalPriceUSD).toFixed(4));
      await onPurchaseCompleted(nextBalance, finalPriceUSD, currentSelectionSummary.title);

      setCustomNote('');
      setFeedback({
        type: 'success',
        text: apiConnected
          ? `Commande #${newOrder.id} confirmée et transmise à la passerelle !`
          : `Commande #${newOrder.id} enregistrée ! Dès que votre API fournisseur sera connectée, l'attribution automatique s'exécutera.`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err.message || 'Erreur lors de la création de la commande.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCheckOrderUpdates = async (orderId: string) => {
    setCheckingOrderId(orderId);
    try {
      const res = await fetch(`/api/telecom/check-sms/${encodeURIComponent(orderId)}`, {
        method: 'POST',
      });
      const data = await res.json();
      if (data.success && data.order) {
        const updated = orders.map((o) => (o.id === orderId ? data.order : o));
        setOrders(updated);
        try {
          localStorage.setItem(storageKey, JSON.stringify(updated));
        } catch {
          // ignore
        }
      }
      if (data.message) {
        setFeedback({ type: 'success', text: data.message });
      }
    } catch {
      // ignore
    } finally {
      setCheckingOrderId(null);
    }
  };

  const hasEnoughBalance = balanceUSD >= finalPriceUSD;

  return (
    <div id="telecom-shop-container" className="space-y-6">
      {/* Header & Category Switcher */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
        <div className="space-y-1.5 max-w-2xl">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-slate-950 text-white border border-amber-400/50 flex items-center justify-center shrink-0">
              <IconSimMailVault className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                Numéros Virtuels, eSIMs &amp; Emails
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Commandez vos numéros OTP, cartes eSIM data internationales et comptes emails vérifiés depuis votre solde.
              </p>
            </div>
          </div>
        </div>

        {/* Segmented Category Selector */}
        <div
          role="tablist"
          aria-label="Catégories Numéros, eSIM et Emails"
          className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-xl border border-slate-200/80 dark:border-slate-700/80 shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeCategory === 'number'}
            onClick={() => {
              setActiveCategory('number');
              setFeedback(null);
            }}
            className={`flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer min-h-[40px] ${
              activeCategory === 'number'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span>Numéros</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeCategory === 'esim'}
            onClick={() => {
              setActiveCategory('esim');
              setFeedback(null);
            }}
            className={`flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer min-h-[40px] ${
              activeCategory === 'esim'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Wifi className="w-3.5 h-3.5 shrink-0" />
            <span>eSIMs</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeCategory === 'email'}
            onClick={() => {
              setActiveCategory('email');
              setFeedback(null);
            }}
            className={`flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer min-h-[40px] ${
              activeCategory === 'email'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span>Emails</span>
          </button>
        </div>
      </div>

      {/* Feedback Notice */}
      {feedback && (
        <div
          className={`rounded-2xl p-4 border flex items-start gap-3 text-xs sm:text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 font-medium">{feedback.text}</div>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Configurator (7 cols) */}
        <form
          onSubmit={handleSubmitOrder}
          className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-6 shadow-xs"
        >
          {/* TAB 1: VIRTUAL NUMBERS */}
          {activeCategory === 'number' && (
            <>
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    1. Sélectionnez le pays du numéro
                  </label>
                  <div className="relative w-full sm:w-56">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={countrySearch}
                      onChange={(e) => setCountrySearch(e.target.value)}
                      placeholder="Rechercher un pays ou +237..."
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                  {filteredCountries.map((country) => {
                    const active = selectedCountry.code === country.code;
                    return (
                      <button
                        key={country.code}
                        type="button"
                        onClick={() => setSelectedCountry(country)}
                        className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left transition cursor-pointer min-h-[44px] ${
                          active
                            ? 'bg-indigo-50 dark:bg-indigo-950/70 border-indigo-600 text-indigo-700 dark:text-indigo-300 font-bold'
                            : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-base shrink-0">{country.flag}</span>
                          <span className="text-xs truncate">{country.name}</span>
                        </div>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0 tabular-nums-data">
                          {country.dial}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-slate-100 dark:border-slate-800 pt-5 space-y-3">
                <label className="block text-sm font-bold text-slate-900 dark:text-slate-100">
                  2. Choisissez l&apos;application ou service à vérifier
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {NUMBER_APPS.map((app) => {
                    const active = selectedApp.id === app.id;
                    const priceForMode =
                      numberMode === 'otp'
                        ? app.baseOtpUSD
                        : numberMode === '7d'
                        ? app.baseRental7dUSD
                        : app.baseRental30dUSD;
                    const unitUSD = Number((priceForMode * selectedCountry.multiplier).toFixed(2));

                    return (
                      <button
                        key={app.id}
                        type="button"
                        onClick={() => setSelectedApp(app)}
                        className={`flex flex-col justify-between px-3 py-2.5 rounded-xl border text-left transition cursor-pointer min-h-[54px] ${
                          active
                            ? 'bg-indigo-50 dark:bg-indigo-950/70 border-indigo-600 text-indigo-700 dark:text-indigo-300'
                            : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        <span className="text-xs font-bold truncate w-full">{app.name}</span>
                        <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold mt-1 tabular-nums-data">
                          {formatCurrency(unitUSD, currency)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-slate-100 dark:border-slate-800 pt-5 space-y-3">
                <label className="block text-sm font-bold text-slate-900 dark:text-slate-100">
                  3. Durée d&apos;utilisation
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {[
                    { id: 'otp' as const, label: 'Activation OTP', sub: 'Code SMS unique · 15 min' },
                    { id: '7d' as const, label: 'Location 7 Jours', sub: 'SMS illimités · Numéro privé' },
                    { id: '30d' as const, label: 'Location 30 Jours', sub: 'Renouvelable · Numéro privé' },
                  ].map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setNumberMode(mode.id)}
                      className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                        numberMode === mode.id
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-bold">{mode.label}</div>
                      <div
                        className={`text-[11px] mt-0.5 ${
                          numberMode === mode.id ? 'text-white/85' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {mode.sub}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* TAB 2: eSIMs */}
          {activeCategory === 'esim' && (
            <>
              <div className="space-y-3">
                <label className="block text-sm font-bold text-slate-900 dark:text-slate-100">
                  1. Choisissez la destination de votre eSIM 4G/5G
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {ESIM_DESTINATIONS.map((dest) => {
                    const active = selectedDestination.id === dest.id;
                    return (
                      <button
                        key={dest.id}
                        type="button"
                        onClick={() => setSelectedDestination(dest)}
                        className={`flex items-start gap-3 p-3 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? 'bg-indigo-50 dark:bg-indigo-950/70 border-indigo-600 text-indigo-800 dark:text-indigo-200'
                            : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <span className="text-xl shrink-0 mt-0.5">{dest.flag}</span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate">{dest.name}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                            {dest.coverage}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-slate-100 dark:border-slate-800 pt-5 space-y-3">
                <label className="block text-sm font-bold text-slate-900 dark:text-slate-100">
                  2. Sélectionnez votre forfait Data
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {ESIM_PLANS.map((plan) => {
                    const active = selectedEsimPlan.id === plan.id;
                    const planPrice = Number((selectedDestination.base1GbUSD * plan.multiplier).toFixed(2));
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        onClick={() => setSelectedEsimPlan(plan)}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="text-sm font-bold">{plan.dataLabel}</div>
                        <div
                          className={`text-[11px] mt-0.5 ${
                            active ? 'text-white/85' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {plan.validityLabel}
                        </div>
                        <div
                          className={`text-xs font-mono font-bold mt-2 tabular-nums-data ${
                            active ? 'text-amber-200' : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {formatCurrency(planPrice, currency)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-xl p-3.5 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2.5">
                <QrCode className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                <div>
                  Compatible iPhone (XS et plus récents), Samsung Galaxy, Google Pixel et smartphones Android compatibles eSIM. Partage de connexion (Hotspot) inclus.
                </div>
              </div>
            </>
          )}

          {/* TAB 3: EMAILS */}
          {activeCategory === 'email' && (
            <>
              <div className="space-y-3">
                <label className="block text-sm font-bold text-slate-900 dark:text-slate-100">
                  1. Choisissez le type de compte Email
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {EMAIL_PACKS.map((pack) => {
                    const active = selectedEmailPack.id === pack.id;
                    return (
                      <button
                        key={pack.id}
                        type="button"
                        onClick={() => setSelectedEmailPack(pack)}
                        className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? 'bg-indigo-50 dark:bg-indigo-950/70 border-indigo-600 text-indigo-900 dark:text-indigo-100'
                            : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold">{pack.name}</span>
                          <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums-data">
                            {formatCurrency(pack.unitPriceUSD, currency)}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                          {pack.detail}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-slate-100 dark:border-slate-800 pt-5 space-y-3">
                <label className="block text-sm font-bold text-slate-900 dark:text-slate-100">
                  2. Quantité souhaitée
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {[1, 5, 10, 25, 50].map((qty) => (
                    <button
                      key={qty}
                      type="button"
                      onClick={() => setEmailQuantity(qty)}
                      className={`px-4 py-2 rounded-xl border text-xs font-bold transition cursor-pointer min-h-[40px] tabular-nums-data ${
                        emailQuantity === qty
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {qty} {qty === 1 ? 'compte' : 'comptes'}
                      {qty >= 5 && (
                        <span className="ml-1 text-[10px] opacity-85">
                          ({qty >= 25 ? '-15%' : qty >= 10 ? '-10%' : '-5%'})
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* Optional note & Checkout CTA */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-5 space-y-4">
            <div>
              <label
                htmlFor="telecom-custom-note"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Précision / Préférence (optionnel)
              </label>
              <input
                id="telecom-custom-note"
                type="text"
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder={
                  activeCategory === 'email'
                    ? 'Ex : préfixe ou nom souhaité pour votre adresse email...'
                    : activeCategory === 'esim'
                    ? 'Ex : modèle d’appareil ou date de voyage prévue...'
                    : 'Ex : opérateur préféré ou remarque...'
                }
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Total à payer {vipDiscountPercent > 0 ? `(VIP -${vipDiscountPercent}% inclus)` : ''}
                </div>
                <div className="flex items-baseline gap-2 mt-0.5 tabular-nums-data">
                  <span className="text-2xl font-extrabold text-slate-900 dark:text-white">
                    {formatCurrency(finalPriceUSD, currency)}
                  </span>
                  {vipDiscountPercent > 0 && (
                    <span className="text-xs line-through text-slate-400">
                      {formatCurrency(basePriceUSD, currency)}
                    </span>
                  )}
                </div>
              </div>

              {currentUser && !hasEnoughBalance ? (
                <button
                  type="button"
                  onClick={onOpenDeposit}
                  className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-sm font-bold transition cursor-pointer min-h-[44px] whitespace-nowrap"
                >
                  <IconWalletGold className="w-4 h-4" />
                  <span>Recharger mon solde</span>
                </button>
              ) : (
                <button
                  id="telecom-submit-order-btn"
                  type="submit"
                  disabled={isSubmitting}
                  className="flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold shadow-xs transition cursor-pointer disabled:opacity-60 min-h-[44px] whitespace-nowrap"
                >
                  {isSubmitting ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShoppingBag className="w-4 h-4" />
                  )}
                  <span>
                    {currentUser
                      ? isSubmitting
                        ? 'Traitement...'
                        : 'Commander maintenant'
                      : 'Se connecter pour commander'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </form>

        {/* Right Summary & Active Purchases / Inbox (5 cols) */}
        <div className="lg:col-span-5 space-y-5">
          {/* Selected Item Summary */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Récapitulatif de la commande
              </h2>
              <span className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums-data">
                Solde : {formatCurrency(balanceUSD, currency)}
              </span>
            </div>

            <div className="space-y-2.5 text-xs border-t border-slate-100 dark:border-slate-800 pt-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-400">Produit</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                  {currentSelectionSummary.title}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-400">Zone / Couverture</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                  {currentSelectionSummary.country}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-400">Formule</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                  {currentSelectionSummary.planLabel}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-400">Passerelle API</span>
                <span className="font-semibold text-slate-700 dark:text-slate-300 text-right">
                  {apiConnected ? 'Connectée (Livraison auto)' : 'Prête pour raccordement API'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-3">
              <IconEncryptedLock className="w-3.5 h-3.5 shrink-0 text-slate-500" />
              <span>Paiement instantané sur votre portefeuille ThiBoost Pay.</span>
            </div>
          </div>

          {/* Purchases & SMS/eSIM/Email Vault */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Inbox className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>Mes Numéros, eSIMs &amp; Emails</span>
              </h2>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums-data">
                {orders.length}
              </span>
            </div>

            {orders.length === 0 ? (
              <div className="py-8 text-center space-y-2 border-t border-slate-100 dark:border-slate-800">
                <Globe className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Aucun achat pour le moment
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                  Vos numéros virtuels avec boîte SMS, profils eSIM QR et accès email apparaîtront ici dès votre première commande.
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1 divide-y divide-slate-100 dark:divide-slate-800">
                {orders.map((ord) => (
                  <div key={ord.id} className="pt-3 first:pt-0 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                          {ord.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className="font-mono">#{ord.id}</span>
                          <span aria-hidden="true">·</span>
                          <span>{ord.status}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums-data">{formatCurrency(ord.amountUSD, currency)}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCheckOrderUpdates(ord.id)}
                        disabled={checkingOrderId === ord.id}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer shrink-0"
                        title="Vérifier la réception SMS / activation"
                      >
                        <RefreshCw className={`w-3 h-3 ${checkingOrderId === ord.id ? 'animate-spin' : ''}`} />
                        <span>Actualiser</span>
                      </button>
                    </div>

                    {ord.assignedValue ? (
                      <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/80 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                          {ord.assignedValue}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy(ord.assignedValue!, `val-${ord.id}`)}
                          className="text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 text-[11px] font-semibold cursor-pointer shrink-0"
                        >
                          {copiedKey === `val-${ord.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedKey === `val-${ord.id}` ? 'Copié' : 'Copier'}</span>
                        </button>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <Lock className="w-3 h-3 shrink-0" />
                        <span>En attente d&apos;attribution automatique via l&apos;API fournisseur.</span>
                      </div>
                    )}

                    {ord.smsCode && (
                      <div className="flex items-center justify-between gap-2 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800 text-xs">
                        <div className="flex items-center gap-1.5 text-emerald-800 dark:text-emerald-200 font-semibold">
                          <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                          <span>Code SMS :</span>
                          <span className="font-mono font-bold">{ord.smsCode}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(ord.smsCode!, `sms-${ord.id}`)}
                          className="text-emerald-700 dark:text-emerald-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          {copiedKey === `sms-${ord.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedKey === `sms-${ord.id}` ? 'Copié' : 'Copier'}</span>
                        </button>
                      </div>
                    )}

                    {ord.activationCode && (
                      <div className="text-[11px] font-mono bg-slate-50 dark:bg-slate-800/70 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1 text-slate-700 dark:text-slate-300">
                        {ord.smdpAddress && <div>SM-DP+ : {ord.smdpAddress}</div>}
                        <div>Activation : {ord.activationCode}</div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
