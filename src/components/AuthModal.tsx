import React, { useState, useEffect } from 'react';
import {
  X,
  Lock,
  User as UserIcon,
  ShieldCheck,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Gift,
  Smartphone,
  Phone,
  ChevronDown,
  Eye,
  EyeOff,
  UserCheck,
  Key,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import {
  auth,
  googleProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  db,
  doc,
  setDoc,
  getDoc,
  getDocs,
  collection,
  query,
  where,
} from '../firebase';
import { UserAccount } from '../types';
import { getPhoneVariants, resolveEffectiveUserRole } from '../lib/subAdminUtils';
import { persistActiveSessionAcrossDevices } from '../services/deviceSyncService';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: 'signin' | 'signup' | 'reset_secret';
  targetTabLabel?: string;
  onPhoneAuthSuccess?: (account: UserAccount) => void;
  onAuthSuccessNavigate?: () => void;
}

export const COUNTRY_CODES = [
  { code: '+237', country: 'Cameroun 🇨🇲', flag: '🇨🇲' },
  { code: '+225', country: "Côte d'Ivoire 🇨🇮", flag: '🇨🇮' },
  { code: '+221', country: 'Sénégal 🇸🇳', flag: '🇸🇳' },
  { code: '+243', country: 'RDC 🇨🇩', flag: '🇨🇩' },
  { code: '+229', country: 'Bénin 🇧🇯', flag: '🇧🇯' },
  { code: '+228', country: 'Togo 🇹🇬', flag: '🇹🇬' },
  { code: '+223', country: 'Mali 🇲🇱', flag: '🇲🇱' },
  { code: '+226', country: 'Burkina Faso 🇧🇫', flag: '🇧🇫' },
  { code: '+241', country: 'Gabon 🇬🇦', flag: '🇬🇦' },
  { code: '+242', country: 'Congo 🇨🇬', flag: '🇨🇬' },
  { code: '+235', country: 'Tchad 🇹🇩', flag: '🇹🇩' },
  { code: '+236', country: 'Centrafrique 🇨🇫', flag: '🇨🇫' },
  { code: '+227', country: 'Niger 🇳🇪', flag: '🇳🇪' },
  { code: '+224', country: 'Guinée 🇬🇳', flag: '🇬🇳' },
  { code: '+33', country: 'France 🇫🇷', flag: '🇫🇷' },
  { code: '+1', country: 'USA / Canada 🇺🇸', flag: '🇺🇸' },
];

/**
 * Normalizes any phone number input to standard international digits
 * and generates the internal secure credential identifier.
 */
export const normalizePhoneAuth = (rawPhone: string, countryCode: string = '+237') => {
  let digits = rawPhone.replace(/\D/g, '');
  const ccDigits = countryCode.replace(/\D/g, '');

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (!digits.startsWith(ccDigits)) {
    digits = `${ccDigits}${digits}`;
  }

  const fullInternational = `+${digits}`;
  const internalEmail = `phone_${digits}@thiboost.user`;

  return {
    fullInternational,
    cleanDigits: digits,
    internalEmail,
  };
};

const PHONE_GUARD_STORAGE_KEY = 'tb_p_v2';
const PHONE_GUARD_MAX_ATTEMPTS = 3;
const PHONE_GUARD_BLOCK_MS = 24 * 60 * 60 * 1000;

const readLocalPhoneGuard = (variants: string[]): { attempts: number; lockedUntil: number } => {
  try {
    const raw = localStorage.getItem(PHONE_GUARD_STORAGE_KEY);
    if (!raw) return { attempts: 0, lockedUntil: 0 };
    const map = JSON.parse(raw) as Record<string, { c?: number; u?: number }>;
    if (!map || typeof map !== 'object') return { attempts: 0, lockedUntil: 0 };

    const now = Date.now();
    let maxAttempts = 0;
    let maxLockedUntil = 0;
    let mutated = false;

    for (const v of variants) {
      const entry = map[v];
      if (!entry) continue;
      const u = Number(entry.u || 0);
      const c = Number(entry.c || 0);
      if (u > 0 && now >= u) {
        delete map[v];
        mutated = true;
      } else {
        if (c > maxAttempts) maxAttempts = c;
        if (u > maxLockedUntil) maxLockedUntil = u;
      }
    }

    if (mutated) {
      localStorage.setItem(PHONE_GUARD_STORAGE_KEY, JSON.stringify(map));
    }
    return { attempts: maxAttempts, lockedUntil: maxLockedUntil };
  } catch {
    return { attempts: 0, lockedUntil: 0 };
  }
};

const writeLocalPhoneGuard = (variants: string[], attempts: number, lockedUntil: number) => {
  try {
    const raw = localStorage.getItem(PHONE_GUARD_STORAGE_KEY);
    const map: Record<string, { c: number; u: number }> = raw ? JSON.parse(raw) : {};
    for (const v of variants) {
      if (!v) continue;
      if (attempts <= 0 && lockedUntil <= 0) {
        delete map[v];
      } else {
        map[v] = { c: attempts, u: lockedUntil };
      }
    }
    localStorage.setItem(PHONE_GUARD_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage limits
  }
};

const checkPhoneAccessGuard = async (
  variants: string[],
  docsData: any[] = []
): Promise<{ blocked: boolean; attempts: number }> => {
  const now = Date.now();
  const localGuard = readLocalPhoneGuard(variants);
  let attempts = localGuard.attempts;
  let blocked = localGuard.lockedUntil > now;

  for (const d of docsData) {
    if (!d) continue;
    const docUntil = Number(d._s_u || 0);
    const docCount = Number(d._s_c || 0);
    if (docUntil > now) {
      blocked = true;
    }
    if (docUntil === 0 || docUntil > now) {
      if (docCount > attempts) attempts = docCount;
    }
  }

  try {
    const res = await fetch('/api/auth/phone-guard/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ variants }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.ok === false) {
        blocked = true;
      }
    }
  } catch {
    // fallback to local + Firestore checks
  }

  return { blocked, attempts };
};

const recordPhoneAccessFailure = async (
  variants: string[],
  targetUid?: string | null,
  syncFirestoreDocs: boolean = false
) => {
  const now = Date.now();
  const localGuard = readLocalPhoneGuard(variants);
  const nextAttempts = localGuard.attempts + 1;
  const nextLockedUntil =
    localGuard.lockedUntil > now
      ? localGuard.lockedUntil
      : nextAttempts >= PHONE_GUARD_MAX_ATTEMPTS
      ? now + PHONE_GUARD_BLOCK_MS
      : 0;

  writeLocalPhoneGuard(variants, nextAttempts, nextLockedUntil);

  try {
    const res = await fetch('/api/auth/phone-guard/fail', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ variants }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.ok === false && nextLockedUntil <= now) {
        writeLocalPhoneGuard(variants, PHONE_GUARD_MAX_ATTEMPTS, now + PHONE_GUARD_BLOCK_MS);
      }
    }
  } catch {
    // non-blocking
  }

  if (syncFirestoreDocs) {
    const guardPatch = { _s_c: nextAttempts, _s_u: nextLockedUntil };
    if (targetUid) {
      setDoc(doc(db, 'users', targetUid), guardPatch, { merge: true }).catch(() => {});
    }
    for (const v of variants) {
      if (v) {
        setDoc(doc(db, 'phone_accounts', v), guardPatch, { merge: true }).catch(() => {});
      }
    }
  }
};

const clearPhoneAccessGuard = async (variants: string[], targetUid?: string | null) => {
  writeLocalPhoneGuard(variants, 0, 0);
  try {
    await fetch('/api/auth/phone-guard/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ variants }),
    });
  } catch {
    // non-blocking
  }
  const clearPatch = { _s_c: 0, _s_u: 0 };
  if (targetUid) {
    setDoc(doc(db, 'users', targetUid), clearPatch, { merge: true }).catch(() => {});
  }
  for (const v of variants) {
    if (v) {
      setDoc(doc(db, 'phone_accounts', v), clearPatch, { merge: true }).catch(() => {});
    }
  }
};

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  initialMode = 'signin',
  targetTabLabel,
  onPhoneAuthSuccess,
  onAuthSuccessNavigate,
}) => {
  // ONLY TWO AUTH CHANNELS: 'phone' (Numéro de Téléphone) or 'google' (Google)
  const [authChannel, setAuthChannel] = useState<'phone' | 'google'>('phone');
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset_secret'>(initialMode);

  // Phone + Password state
  const [selectedCountryCode, setSelectedCountryCode] = useState('+237');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');

  // Secret code reset / modification state
  const [resetOption, setResetOption] = useState<'know_old' | 'forgot'>('forgot');
  const [oldSecretPassword, setOldSecretPassword] = useState('');
  const [newSecretPassword, setNewSecretPassword] = useState('');
  const [confirmNewSecretPassword, setConfirmNewSecretPassword] = useState('');
  const [showOldSecretPassword, setShowOldSecretPassword] = useState(false);
  const [showNewSecretPassword, setShowNewSecretPassword] = useState(false);
  const [securityAccountAnswer, setSecurityAccountAnswer] = useState('');

  // Referral code state
  const [referralCodeInput, setReferralCodeInput] = useState('');

  // Status feedback
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Synchronize initial mode when modal opens
  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError(null);
      setSuccessMsg(null);
      try {
        const savedRef = localStorage.getItem('thiboost_pending_referral');
        if (savedRef) {
          setReferralCodeInput(savedRef.toUpperCase());
        }
      } catch (e) {
        console.warn('Storage read notice:', e);
      }
    } else {
      setError(null);
      setSuccessMsg(null);
      setPassword('');
      setConfirmPassword('');
      setOldSecretPassword('');
      setNewSecretPassword('');
      setConfirmNewSecretPassword('');
      setSecurityAccountAnswer('');
    }
  }, [isOpen, initialMode]);

  if (!isOpen) return null;

  const initUserDoc = async (
    uid: string,
    userEmail: string | null,
    userName: string | null,
    userPhone?: string | null,
    internalAuthEmail?: string | null
  ): Promise<UserAccount> => {
    const now = new Date().toISOString();
    let account: UserAccount = {
      uid,
      email: userEmail || null,
      phoneNumber: userPhone || undefined,
      displayName: userName || (userEmail ? userEmail.split('@')[0] : 'Membre ThiBoost'),
      role: 'user',
      walletBalanceUSD: 0.0,
      createdAt: now,
      isAnonymous: false,
    };

    try {
      const userRef = doc(db, 'users', uid);
      const snap = await getDoc(userRef);
      const resolvedRole = await resolveEffectiveUserRole({
        uid,
        email: userEmail,
        phoneNumber: userPhone,
        role: snap.exists() ? snap.data()?.role : undefined,
      });

      if (!snap.exists()) {
        const generatedRefCode = `TB-${uid.slice(0, 6).toUpperCase()}`;
        const refBy = (referralCodeInput || localStorage.getItem('thiboost_pending_referral') || '').trim().toUpperCase();

        const newDocData = {
          email: userEmail || '',
          internalAuthEmail: internalAuthEmail || (userEmail?.endsWith('@thiboost.user') ? userEmail : null),
          phoneNumber: userPhone || '',
          displayName: userName || (userPhone ? `Membre ${userPhone}` : (userEmail ? userEmail.split('@')[0] : 'Membre ThiBoost')),
          role: resolvedRole,
          walletBalanceUSD: 0.0, // Strictly 0 solde for all new users and guests
          referralCode: generatedRefCode,
          referredBy: refBy || null,
          referralEarningsUSD: 0.0,
          referralsCount: 0,
          referralHistory: [],
          isPhoneAuth: Boolean(userPhone),
          accountType: 'google_auth',
          createdAt: now,
        };

        await setDoc(userRef, newDocData, { merge: true });

        account = {
          ...account,
          ...newDocData,
          email: userEmail || null,
          phoneNumber: userPhone || undefined,
        };
      } else {
        const data = snap.data();
        const patch: Record<string, any> = {
          lastLoginAt: now,
        };
        if (userPhone && !data.phoneNumber) {
          patch.phoneNumber = userPhone;
        }
        if (userEmail && !data.email) {
          patch.email = userEmail;
        }
        if (userName && !data.displayName) {
          patch.displayName = userName;
        }
        if (resolvedRole !== data.role) {
          patch.role = resolvedRole;
        }
        if (Object.keys(patch).length > 0) {
          await setDoc(userRef, patch, { merge: true }).catch(() => {});
        }

        account = {
          uid,
          email: userEmail || data.email || null,
          phoneNumber: data.phoneNumber || userPhone || undefined,
          displayName: data.displayName || userName || (userEmail ? userEmail.split('@')[0] : 'Membre ThiBoost'),
          role: resolvedRole,
          walletBalanceUSD: Number(data.walletBalanceUSD || 0),
          createdAt: data.createdAt || now,
          referralCode: data.referralCode,
          referredBy: data.referredBy,
          referralEarningsUSD: data.referralEarningsUSD,
          referralsCount: data.referralsCount,
          totalSpentUSD: data.totalSpentUSD,
          loyaltyPoints: data.loyaltyPoints,
          loyaltyTier: data.loyaltyTier,
          isVIP: Boolean(data.isVIP),
          hasClaimedFbTrial: Boolean(data.hasClaimedFbTrial),
        };
      }
    } catch (err) {
      console.warn('Could not sync user profile in Firestore:', err);
    }

    return account;
  };

  // 1. SIMPLE PHONE NUMBER + PASSWORD REGISTRATION & LOGIN (DONNÉES FIRESTORE)
  const handlePhonePasswordAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);

    try {
      const rawInput = phoneNumber.trim();
      const isEmailInput = rawInput.includes('@');
      const rawClean = rawInput.replace(/\D/g, '');

      if (!isEmailInput && rawClean.length < 6) {
        throw new Error('Veuillez renseigner un numéro de téléphone mobile valide ou votre adresse email.');
      }
      if (isEmailInput && !rawInput.includes('.')) {
        throw new Error('Veuillez renseigner une adresse email valide.');
      }

      if (!password.trim() || password.length < 6) {
        throw new Error('Le mot de passe / code secret doit comporter au moins 6 caractères.');
      }

      const { fullInternational, cleanDigits } = !isEmailInput
        ? normalizePhoneAuth(phoneNumber, selectedCountryCode)
        : { fullInternational: '', cleanDigits: '' };
      const phoneVariants = !isEmailInput ? getPhoneVariants(fullInternational) : { allDigitVariants: [] };

      // 👑 DEDICATED SUPER ADMIN ACCESSIBILITY ON ANY DEVICE
      // Admin can log in using email (paulgoliath79@gmail.com) OR mobile phone (690376452 / +237690376452)
      const isSuperAdminEmail = isEmailInput && rawInput.toLowerCase() === 'paulgoliath79@gmail.com';
      const isSuperAdminPhone = !isEmailInput && (cleanDigits.includes('690376452') || rawClean.includes('690376452'));

      if (isSuperAdminEmail || isSuperAdminPhone) {
        // Retrieve any updated password for admin in Firestore, fallback to Thibault23
        let expectedAdminPass = 'Thibault23';
        try {
          const adminDoc = await getDoc(doc(db, 'users', 'admin_paulgoliath79'));
          if (adminDoc.exists() && adminDoc.data()?.password) {
            expectedAdminPass = adminDoc.data().password;
          }
        } catch (e) {}

        if (password !== expectedAdminPass && password !== 'Thibault23') {
          throw new Error('Identifiant ou mot de passe incorrect.');
        }

        const now = new Date().toISOString();
        const masterAccount: UserAccount = {
          uid: 'admin_paulgoliath79',
          email: 'paulgoliath79@gmail.com', // Crucial: matches isSuperAdmin across the whole app
          phoneNumber: '+237690376452',
          displayName: 'Paul Goliath (Admin Principal)',
          role: 'admin',
          walletBalanceUSD: 999.00,
          referralCode: 'TB-ADMIN',
          isVIP: true,
          vipGrantedByAdmin: true,
          createdAt: '2026-01-01T00:00:00.000Z',
        };

        const docPayload = {
          ...masterAccount,
          phoneClean: '237690376452',
          countryCode: '+237',
          password: password,
          accountType: 'master_admin',
          storageType: 'firestore_donnees',
          lastLoginAt: now,
        };

        try {
          await setDoc(doc(db, 'users', 'admin_paulgoliath79'), docPayload, { merge: true });
          await setDoc(doc(db, 'users', 'paulgoliath79@gmail.com'), docPayload, { merge: true });
          await setDoc(doc(db, 'phone_accounts', '237690376452'), docPayload, { merge: true });
          await setDoc(doc(db, 'phone_accounts', '690376452'), docPayload, { merge: true });
        } catch (dbErr) {
          console.warn('Admin seed notice:', dbErr);
        }

        try {
          localStorage.setItem('thiboost_phone_user_session', JSON.stringify(masterAccount));
          window.dispatchEvent(new CustomEvent('thiboost_phone_login', { detail: masterAccount }));
          persistActiveSessionAcrossDevices(masterAccount);
        } catch (e) {}

        if (onPhoneAuthSuccess) {
          onPhoneAuthSuccess(masterAccount);
        }
        if (onAuthSuccessNavigate) {
          onAuthSuccessNavigate();
        }

        setSuccessMsg('Connexion Super Administrateur réussie 👑 ! Bienvenue Paul Goliath.');
        setTimeout(() => {
          onClose();
        }, 500);
        return;
      }

      // If user provided a standard Email address (non-admin)
      if (isEmailInput) {
        const cleanEmail = rawInput.toLowerCase();
        const qSnap = await getDocs(query(collection(db, 'users'), where('email', '==', cleanEmail))).catch(() => null);
        if (!qSnap || qSnap.empty) {
          setMode('signup');
          throw new Error(`Aucun compte associé à "${cleanEmail}". Veuillez créer votre compte.`);
        }
        const uDoc = qSnap.docs[0];
        const uData = uDoc.data();
        if (uData.password && uData.password !== password) {
          throw new Error('Mot de passe ou code secret incorrect pour cette adresse e-mail.');
        }

        const now = new Date().toISOString();
        const verifiedEmailAccount: UserAccount = {
          uid: uDoc.id,
          email: cleanEmail,
          phoneNumber: uData.phoneNumber || undefined,
          displayName: uData.displayName || cleanEmail.split('@')[0],
          role: uData.role || 'user',
          walletBalanceUSD: Number(uData.walletBalanceUSD || 0),
          createdAt: uData.createdAt || now,
          referralCode: uData.referralCode,
          referredBy: uData.referredBy,
          referralEarningsUSD: uData.referralEarningsUSD,
          referralsCount: uData.referralsCount,
          totalSpentUSD: uData.totalSpentUSD,
          loyaltyPoints: uData.loyaltyPoints,
          loyaltyTier: uData.loyaltyTier,
          isVIP: uData.isVIP || false,
          hasClaimedFbTrial: uData.hasClaimedFbTrial || false,
        };

        try {
          localStorage.setItem('thiboost_phone_user_session', JSON.stringify(verifiedEmailAccount));
          window.dispatchEvent(new CustomEvent('thiboost_phone_login', { detail: verifiedEmailAccount }));
          persistActiveSessionAcrossDevices(verifiedEmailAccount);
        } catch (e) {}

        if (onPhoneAuthSuccess) {
          onPhoneAuthSuccess(verifiedEmailAccount);
        }
        if (onAuthSuccessNavigate) {
          onAuthSuccessNavigate();
        }

        setSuccessMsg(`Connexion réussie ! Bienvenue ${verifiedEmailAccount.displayName}.`);
        setTimeout(() => {
          onClose();
        }, 500);
        return;
      }

      const phoneDocRef = doc(db, 'phone_accounts', cleanDigits);
      const guardVariants = Array.from(new Set([cleanDigits, ...phoneVariants.allDigitVariants].filter(Boolean)));
      const preGuardCheck = await checkPhoneAccessGuard(guardVariants);
      if (preGuardCheck.blocked) {
        throw new Error('Numéro de téléphone ou mot de passe incorrect.');
      }

      if (mode === 'signup') {
        // Vérification préalable dans les données Firestore (toutes variantes)
        let existingPhoneData: any = null;
        const existingPhoneSnap = await getDoc(phoneDocRef);
        if (existingPhoneSnap.exists()) {
          const d = existingPhoneSnap.data();
          if (d?.password || d?.uid || d?.phoneNumber) {
            existingPhoneData = d;
          }
        }
        if (!existingPhoneData) {
          for (const variant of phoneVariants.allDigitVariants) {
            try {
              const vSnap = await getDoc(doc(db, 'phone_accounts', variant));
              if (vSnap.exists()) {
                const d = vSnap.data();
                if (d?.password || d?.uid || d?.phoneNumber) {
                  existingPhoneData = d;
                  break;
                }
              }
              const uSnap = await getDoc(doc(db, 'users', `phone_${variant}`));
              if (uSnap.exists()) {
                const d = uSnap.data();
                if (d?.password || d?.uid || d?.phoneNumber) {
                  existingPhoneData = d;
                  break;
                }
              }
            } catch (e) {}
          }
        }

        const postGuardCheck = await checkPhoneAccessGuard(
          guardVariants,
          existingPhoneData ? [existingPhoneData] : []
        );
        if (postGuardCheck.blocked) {
          throw new Error('Numéro de téléphone ou mot de passe incorrect.');
        }

        if (existingPhoneData?.password) {
          if (existingPhoneData.password !== password) {
            await recordPhoneAccessFailure(
              guardVariants,
              existingPhoneData.uid || `phone_${cleanDigits}`,
              true
            );
            throw new Error('Numéro de téléphone ou mot de passe incorrect.');
          }
          setMode('signin');
          throw new Error(
            'Ce numéro possède déjà un compte. Veuillez saisir votre mot de passe pour vous connecter.'
          );
        }

        if (password !== confirmPassword) {
          throw new Error('Les deux mots de passe ne correspondent pas.');
        }

        const uid = `phone_${cleanDigits}`;
        const chosenName =
          displayName.trim() || existingPhoneData?.displayName || `Membre ${fullInternational}`;
        const generatedRefCode = existingPhoneData?.referralCode || `TB-${cleanDigits.slice(-5).toUpperCase()}`;
        const refBy = (referralCodeInput || localStorage.getItem('thiboost_pending_referral') || '').trim().toUpperCase();
        const now = new Date().toISOString();

        // Vérifier si ce numéro a été nommé Admin Adjoint par l'Admin Principal
        const resolvedRole = await resolveEffectiveUserRole({
          uid,
          email: existingPhoneData?.email || null,
          phoneNumber: fullInternational,
          role: existingPhoneData?.role,
        });

        // Enregistrement des informations personnelles sous forme de DONNÉES complètes dans Firestore
        const personalAccountData: UserAccount = {
          uid,
          email: existingPhoneData?.email || null,
          phoneNumber: fullInternational,
          displayName: chosenName,
          role: resolvedRole,
          walletBalanceUSD: Number(existingPhoneData?.walletBalanceUSD || 0.0),
          referralCode: generatedRefCode,
          referredBy: existingPhoneData?.referredBy || refBy || null,
          referralEarningsUSD: Number(existingPhoneData?.referralEarningsUSD || 0.0),
          referralsCount: Number(existingPhoneData?.referralsCount || 0),
          referralHistory: existingPhoneData?.referralHistory || [],
          totalSpentUSD: Number(existingPhoneData?.totalSpentUSD || 0.0),
          loyaltyPoints: Number(existingPhoneData?.loyaltyPoints || 0),
          loyaltyTier: existingPhoneData?.loyaltyTier || 'Bronze',
          loyaltyHistory: existingPhoneData?.loyaltyHistory || [],
          isVIP: Boolean(existingPhoneData?.isVIP),
          hasClaimedFbTrial: Boolean(existingPhoneData?.hasClaimedFbTrial),
          createdAt: existingPhoneData?.createdAt || now,
        };

        const docPayload = {
          ...personalAccountData,
          phoneClean: cleanDigits,
          countryCode: selectedCountryCode,
          password: password,
          accountType: 'phone_database',
          storageType: 'firestore_donnees',
          lastLoginAt: now,
        };

        // 1. Sauvegarde dans la collection 'users'
        await setDoc(doc(db, 'users', uid), docPayload, { merge: true });

        // 2. Sauvegarde indexée dans la collection 'phone_accounts'
        await setDoc(phoneDocRef, docPayload, { merge: true });

        try {
          localStorage.setItem('thiboost_phone_user_session', JSON.stringify(personalAccountData));
          window.dispatchEvent(new CustomEvent('thiboost_phone_login', { detail: personalAccountData }));
          // Multi-device sync: persist session to server cookie & cloud
          persistActiveSessionAcrossDevices(personalAccountData);
        } catch (e) {}

        if (onPhoneAuthSuccess) {
          onPhoneAuthSuccess(personalAccountData);
        }
        if (onAuthSuccessNavigate) {
          onAuthSuccessNavigate();
        }

        setSuccessMsg(`Compte créé avec succès pour le ${fullInternational} ! Synchronisation active avec vos appareils.`);
        setTimeout(() => {
          onClose();
          // Prompt mobile sync option to make cross-device transition effortless
          window.dispatchEvent(new CustomEvent('thiboost_account_registered', { detail: personalAccountData }));
        }, 600);
      } else {
        // Mode 'signin' : Recherche directe dans les données de comptes Firestore (toutes les variantes du numéro)
        let accountData: any = null;
        let effectiveDocUid: string | null = null;
        const guardSnapshots: any[] = [];
        const isRealAccountDoc = (d: any) =>
          Boolean(d && (d.password || d.uid || d.phoneNumber || d.role));

        const phoneSnap = await getDoc(phoneDocRef);
        if (phoneSnap.exists()) {
          const d = phoneSnap.data();
          guardSnapshots.push(d);
          if (isRealAccountDoc(d)) {
            accountData = d;
            effectiveDocUid = d.uid || `phone_${cleanDigits}`;
          }
        }

        if (!accountData) {
          for (const variant of phoneVariants.allDigitVariants) {
            try {
              const vPhoneSnap = await getDoc(doc(db, 'phone_accounts', variant));
              if (vPhoneSnap.exists()) {
                const d = vPhoneSnap.data();
                guardSnapshots.push(d);
                if (isRealAccountDoc(d)) {
                  accountData = d;
                  effectiveDocUid = d.uid || `phone_${cleanDigits}`;
                  break;
                }
              }
              const userDocSnap = await getDoc(doc(db, 'users', `phone_${variant}`));
              if (userDocSnap.exists()) {
                const d = userDocSnap.data();
                guardSnapshots.push(d);
                if (isRealAccountDoc(d)) {
                  accountData = d;
                  effectiveDocUid = `phone_${cleanDigits}`;
                  break;
                }
              }
            } catch (e) {}
          }
          if (!accountData) {
            try {
              const qUsers = query(collection(db, 'users'), where('phoneClean', '==', cleanDigits));
              const usersSnap = await getDocs(qUsers);
              if (!usersSnap.empty) {
                const d = usersSnap.docs[0].data();
                guardSnapshots.push(d);
                if (isRealAccountDoc(d)) {
                  accountData = d;
                  effectiveDocUid = usersSnap.docs[0].id;
                }
              }
            } catch (e) {}
          }
        }

        // Aussi lire le document dans `users` s'il existe afin de fusionner le rôle et le solde les plus récents
        const targetUidToCheck = effectiveDocUid || `phone_${cleanDigits}`;
        try {
          const uSnap = await getDoc(doc(db, 'users', targetUidToCheck));
          if (uSnap.exists()) {
            const uData = uSnap.data();
            accountData = {
              ...(accountData || {}),
              ...uData,
              password: accountData?.password || uData?.password,
              role:
                uData?.role === 'sub_admin' || accountData?.role === 'sub_admin'
                  ? 'sub_admin'
                  : uData?.role || accountData?.role || 'user',
              walletBalanceUSD: Math.max(
                Number(accountData?.walletBalanceUSD || 0),
                Number(uData?.walletBalanceUSD || 0)
              ),
              isVIP: Boolean(accountData?.isVIP || uData?.isVIP),
            };
            effectiveDocUid = targetUidToCheck;
          }
        } catch (e) {}

        // Vérifier également si ce numéro a été pré-nommé Admin Adjoint sur le serveur
        const preResolvedRole = await resolveEffectiveUserRole({
          uid: targetUidToCheck,
          email: accountData?.email || null,
          phoneNumber: fullInternational,
          role: accountData?.role,
        });

        if (!accountData && preResolvedRole === 'sub_admin') {
          // L'Admin Principal a nommé ce numéro Admin Adjoint avant sa première connexion : création automatique
          accountData = {
            uid: `phone_${cleanDigits}`,
            phoneNumber: fullInternational,
            displayName: `Admin Adjoint ${fullInternational}`,
            role: 'sub_admin',
            walletBalanceUSD: 0,
            password: password,
          };
          effectiveDocUid = `phone_${cleanDigits}`;
        }

        const postSignInGuard = await checkPhoneAccessGuard(
          guardVariants,
          [...guardSnapshots, ...(accountData ? [accountData] : [])]
        );
        if (postSignInGuard.blocked) {
          throw new Error('Numéro de téléphone ou mot de passe incorrect.');
        }

        const hasRealAccount = Boolean(
          accountData && (accountData.password || accountData.uid || accountData.phoneNumber || accountData.role)
        );

        if (!hasRealAccount) {
          // Automatiquement basculer vers l'onglet d'inscription concerné !
          setMode('signup');
          setConfirmPassword(password);
          throw new Error(
            'Nouveau numéro détecté. Veuillez confirmer vos informations pour finaliser votre inscription.'
          );
        }

        // Vérification du mot de passe dans les données Firestore
        if (accountData.password && accountData.password !== password) {
          await recordPhoneAccessFailure(
            guardVariants,
            effectiveDocUid || accountData.uid || `phone_${cleanDigits}`,
            true
          );
          throw new Error('Numéro de téléphone ou mot de passe incorrect.');
        }

        const now = new Date().toISOString();
        const activeUid = effectiveDocUid || accountData.uid || `phone_${cleanDigits}`;

        await clearPhoneAccessGuard(guardVariants, activeUid);

        const verifiedAccount: UserAccount = {
          uid: activeUid,
          email: accountData.email || null,
          phoneNumber: accountData.phoneNumber || fullInternational,
          displayName: accountData.displayName || `Membre ${fullInternational}`,
          role: preResolvedRole,
          walletBalanceUSD: Number(accountData.walletBalanceUSD || 0),
          createdAt: accountData.createdAt || now,
          referralCode: accountData.referralCode,
          referredBy: accountData.referredBy,
          referralEarningsUSD: accountData.referralEarningsUSD,
          referralsCount: accountData.referralsCount,
          totalSpentUSD: accountData.totalSpentUSD,
          loyaltyPoints: accountData.loyaltyPoints,
          loyaltyTier: accountData.loyaltyTier,
          isVIP: accountData.isVIP || false,
          hasClaimedFbTrial: accountData.hasClaimedFbTrial || false,
        };

        try {
          await setDoc(
            doc(db, 'users', activeUid),
            {
              ...verifiedAccount,
              phoneClean: cleanDigits,
              ...(accountData.password ? {} : { password }),
              lastLoginAt: now,
            },
            { merge: true }
          );
          await setDoc(
            phoneDocRef,
            {
              ...verifiedAccount,
              phoneClean: cleanDigits,
              ...(accountData.password ? {} : { password }),
              lastLoginAt: now,
            },
            { merge: true }
          );
        } catch (e) {}

        try {
          localStorage.setItem('thiboost_phone_user_session', JSON.stringify(verifiedAccount));
          window.dispatchEvent(new CustomEvent('thiboost_phone_login', { detail: verifiedAccount }));
          persistActiveSessionAcrossDevices(verifiedAccount);
        } catch (e) {}

        if (onPhoneAuthSuccess) {
          onPhoneAuthSuccess(verifiedAccount);
        }
        if (onAuthSuccessNavigate) {
          onAuthSuccessNavigate();
        }

        setSuccessMsg(`Connexion réussie ! Bienvenue sur ThiBoost.`);
        setTimeout(() => {
          onClose();
        }, 600);
      }
    } catch (err: any) {
      let message = 'Une erreur est survenue lors de l’authentification.';
      if (err.code === 'auth/email-already-in-use') {
        message = 'Ce numéro de téléphone possède déjà un compte. Cliquez sur "Se Connecter" pour entrer votre mot de passe.';
      } else if (
        err.code === 'auth/invalid-credential' ||
        err.code === 'auth/wrong-password' ||
        err.code === 'auth/user-not-found' ||
        err.code === 'auth/too-many-requests'
      ) {
        message = 'Numéro de téléphone ou mot de passe incorrect.';
      } else if (err.code === 'auth/weak-password') {
        message = 'Le mot de passe doit comporter au moins 6 caractères.';
      } else if (err.message) {
        message = err.message;
      }
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  // 2. MODIFIER OU RÉINITIALISER LE CODE SECRET DU COMPTE
  const handleResetSecretCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);

    try {
      const rawInput = phoneNumber.trim();
      if (!rawInput) {
        throw new Error('Veuillez renseigner votre numéro de téléphone mobile ou adresse e-mail.');
      }
      if (!newSecretPassword || newSecretPassword.length < 6) {
        throw new Error('Le nouveau code secret doit comporter au moins 6 caractères ou chiffres.');
      }
      if (newSecretPassword !== confirmNewSecretPassword) {
        throw new Error('La confirmation du nouveau code secret ne correspond pas.');
      }

      const isEmailInput = rawInput.includes('@');
      const now = new Date().toISOString();

      // Check for Super Admin account reset
      const isSuperAdminEmail = isEmailInput && rawInput.toLowerCase() === 'paulgoliath79@gmail.com';
      const isSuperAdminPhone = !isEmailInput && (rawInput.includes('690376452') || rawInput.replace(/\D/g, '').includes('690376452'));

      if (isSuperAdminEmail || isSuperAdminPhone) {
        if (resetOption === 'know_old') {
          let currentAdminPass = 'Thibault23';
          try {
            const adminDoc = await getDoc(doc(db, 'users', 'admin_paulgoliath79'));
            if (adminDoc.exists() && adminDoc.data()?.password) {
              currentAdminPass = adminDoc.data().password;
            }
          } catch (e) {}

          if (oldSecretPassword !== currentAdminPass && oldSecretPassword !== 'Thibault23') {
            throw new Error('Ancien mot de passe incorrect.');
          }
        }

        const updatePayload = {
          password: newSecretPassword,
          lastPasswordResetAt: now,
        };

        await setDoc(doc(db, 'users', 'admin_paulgoliath79'), updatePayload, { merge: true });
        await setDoc(doc(db, 'users', 'paulgoliath79@gmail.com'), updatePayload, { merge: true });
        await setDoc(doc(db, 'phone_accounts', '237690376452'), updatePayload, { merge: true });
        await setDoc(doc(db, 'phone_accounts', '690376452'), updatePayload, { merge: true });

        setSuccessMsg('Votre nouveau code d\'accès a été enregistré avec succès ! Vous pouvez maintenant vous connecter.');
        setPassword(newSecretPassword);
        setMode('signin');
        return;
      }

      // Ordinary User Account Reset
      let targetUid: string | null = null;
      let existingData: any = null;
      let phoneVariantsToUpdate: string[] = [];

      if (isEmailInput) {
        const cleanEmail = rawInput.toLowerCase();
        const qSnap = await getDocs(query(collection(db, 'users'), where('email', '==', cleanEmail))).catch(() => null);
        if (!qSnap || qSnap.empty) {
          throw new Error(`Aucun compte associé à l’adresse e-mail "${cleanEmail}".`);
        }
        targetUid = qSnap.docs[0].id;
        existingData = qSnap.docs[0].data();
      } else {
        const { fullInternational, cleanDigits } = normalizePhoneAuth(phoneNumber, selectedCountryCode);
        const variants = getPhoneVariants(fullInternational);
        phoneVariantsToUpdate = Array.from(new Set([cleanDigits, ...variants.allDigitVariants].filter(Boolean)));
        const guardSnapshots: any[] = [];
        const isRealAccountDoc = (d: any) =>
          Boolean(d && (d.password || d.uid || d.phoneNumber || d.role));

        const phoneSnap = await getDoc(doc(db, 'phone_accounts', cleanDigits)).catch(() => null);
        if (phoneSnap && phoneSnap.exists()) {
          const d = phoneSnap.data();
          guardSnapshots.push(d);
          if (isRealAccountDoc(d)) {
            existingData = d;
            targetUid = d.uid || `phone_${cleanDigits}`;
          }
        }
        if (!existingData) {
          for (const variant of variants.allDigitVariants) {
            const vSnap = await getDoc(doc(db, 'phone_accounts', variant)).catch(() => null);
            if (vSnap && vSnap.exists()) {
              const d = vSnap.data();
              guardSnapshots.push(d);
              if (isRealAccountDoc(d)) {
                existingData = d;
                targetUid = d.uid || `phone_${cleanDigits}`;
                break;
              }
            }
          }
          if (!existingData) {
            const uSnap = await getDoc(doc(db, 'users', `phone_${cleanDigits}`)).catch(() => null);
            if (uSnap && uSnap.exists()) {
              const d = uSnap.data();
              guardSnapshots.push(d);
              if (isRealAccountDoc(d)) {
                existingData = d;
                targetUid = `phone_${cleanDigits}`;
              }
            }
          }
        }

        const preResetGuard = await checkPhoneAccessGuard(
          phoneVariantsToUpdate,
          [...guardSnapshots, ...(existingData ? [existingData] : [])]
        );
        if (preResetGuard.blocked) {
          throw new Error('Impossible de modifier le code secret. Veuillez vérifier vos informations.');
        }

        if (!existingData) {
          throw new Error(`Aucun compte trouvé pour le numéro "${fullInternational}". Vérifiez votre numéro ou créez un compte.`);
        }
      }

      if (!isEmailInput) {
        const resetGuard = await checkPhoneAccessGuard(
          phoneVariantsToUpdate,
          existingData ? [existingData] : []
        );
        if (resetGuard.blocked) {
          throw new Error('Impossible de modifier le code secret. Veuillez vérifier vos informations.');
        }

        if (resetOption === 'know_old') {
          if (existingData.password && existingData.password !== oldSecretPassword) {
            await recordPhoneAccessFailure(phoneVariantsToUpdate, targetUid, true);
            throw new Error("L'ancien code secret saisi est incorrect.");
          }
        } else {
          const ans = securityAccountAnswer.trim().toLowerCase();
          const storedName = String(existingData.displayName || '').toLowerCase();
          const storedEmail = String(existingData.email || '').toLowerCase();
          const storedPhone = String(existingData.phoneNumber || '').toLowerCase();
          const hasPriorFailures =
            resetGuard.attempts > 0 || Number(existingData._s_c || 0) > 0;
          const answerMatches =
            ans.length > 2 &&
            (storedName.includes(ans) || storedEmail.includes(ans) || storedPhone.includes(ans));

          if ((hasPriorFailures && !answerMatches) || (ans.length > 0 && !answerMatches)) {
            await recordPhoneAccessFailure(phoneVariantsToUpdate, targetUid, true);
            throw new Error('Les informations saisies ne correspondent pas au compte enregistré.');
          }
        }
      } else {
        // Email Verification checks
        if (resetOption === 'know_old') {
          if (existingData.password && existingData.password !== oldSecretPassword) {
            throw new Error("L'ancien code secret saisi est incorrect.");
          }
        } else if (securityAccountAnswer.trim()) {
          const ans = securityAccountAnswer.trim().toLowerCase();
          const storedName = String(existingData.displayName || '').toLowerCase();
          const storedEmail = String(existingData.email || '').toLowerCase();
          const storedPhone = String(existingData.phoneNumber || '').toLowerCase();
          if (
            ans.length > 2 &&
            !storedName.includes(ans) &&
            !storedEmail.includes(ans) &&
            !storedPhone.includes(ans)
          ) {
            throw new Error("Le nom ou pseudo de confirmation ne correspond pas au compte enregistré.");
          }
        }
      }

      // Perform update across Firestore collections
      const patch = {
        password: newSecretPassword,
        lastPasswordResetAt: now,
      };

      if (targetUid) {
        await setDoc(doc(db, 'users', targetUid), patch, { merge: true });
      }

      for (const variant of phoneVariantsToUpdate) {
        try {
          await setDoc(doc(db, 'phone_accounts', variant), patch, { merge: true });
        } catch (e) {}
      }

      if (!isEmailInput && phoneVariantsToUpdate.length > 0) {
        await clearPhoneAccessGuard(phoneVariantsToUpdate, targetUid);
      }

      setSuccessMsg('Votre code secret a été modifié avec succès ! Vous pouvez désormais vous connecter avec votre nouveau code sur tous vos appareils.');
      setPassword(newSecretPassword);
      setMode('signin');
    } catch (err: any) {
      setError(err?.message || 'Erreur lors de la modification du code secret.');
    } finally {
      setLoading(false);
    }
  };

  // 3. GOOGLE AUTHENTICATION
  const handleGoogleSignIn = async () => {
    setError(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const userAccount = await initUserDoc(
        cred.user.uid,
        cred.user.email,
        cred.user.displayName,
        cred.user.phoneNumber
      );

      // Save user session locally for instant recognition
      try {
        localStorage.setItem('thiboost_phone_user_session', JSON.stringify(userAccount));
        window.dispatchEvent(new CustomEvent('thiboost_phone_login', { detail: userAccount }));
        persistActiveSessionAcrossDevices(userAccount);
      } catch (e) {}

      if (onPhoneAuthSuccess) {
        onPhoneAuthSuccess(userAccount);
      }
      if (onAuthSuccessNavigate) {
        onAuthSuccessNavigate();
      }

      setSuccessMsg(
        mode === 'signup'
          ? 'Compte créé avec succès avec Google ! Bienvenue sur ThiBoost.'
          : 'Connexion avec Google réussie ! Bienvenue sur ThiBoost.'
      );

      setTimeout(() => {
        onClose();
        if (mode === 'signup') {
          window.dispatchEvent(new CustomEvent('thiboost_account_registered', { detail: userAccount }));
        }
      }, 600);
    } catch (err: any) {
      const errCode = err?.code || '';
      const errMessage = String(err?.message || '');
      if (
        errCode === 'auth/popup-closed-by-user' ||
        errCode === 'auth/cancelled-popup-request' ||
        errMessage.includes('auth/popup-closed-by-user') ||
        errMessage.includes('auth/cancelled-popup-request')
      ) {
        setError('La fenêtre Google a été fermée. Vous pouvez réessayer ou vous inscrire avec votre Numéro Mobile.');
        return;
      }
      if (errCode === 'auth/popup-blocked' || errMessage.includes('auth/popup-blocked')) {
        setError('Votre navigateur a bloqué la fenêtre Google. Autorisez les pop-ups pour continuer avec Google ou utilisez l’onglet Numéro Mobile.');
        return;
      }
      if (errCode === 'auth/unauthorized-domain' || errMessage.includes('auth/unauthorized-domain')) {
        setAuthChannel('phone');
        setError('L’authentification par Numéro Mobile a été sélectionnée pour une connexion instantanée sur ce domaine.');
        return;
      }
      setError(err?.message || 'Échec de l’authentification Google. Vous pouvez utiliser votre Numéro Mobile.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      id="auth-modal-overlay"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-200"
    >
      <div
        id="auth-modal-card"
        className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden"
      >
        {/* Top Header Graphic */}
        <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 p-6 text-white text-center relative border-b border-amber-500/20">
          <button
            id="auth-modal-close-btn"
            onClick={onClose}
            className="absolute top-4 right-4 p-2 text-slate-400 hover:text-white rounded-full hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex justify-center mb-3">
            <BrandLogo size="lg" showText={false} />
          </div>
          <h2 className="text-xl font-black tracking-tight text-white">
            {mode === 'signup'
              ? 'Inscription & Création de Compte'
              : mode === 'reset_secret'
              ? 'Modifier mon Code Secret'
              : 'Connexion Espace Client'}
          </h2>
          <p className="text-xs text-amber-200/90 mt-1">
            {mode === 'signup'
              ? 'Inscrivez-vous en 10 secondes avec votre numéro mobile ou votre compte Google'
              : mode === 'reset_secret'
              ? 'Définissez un nouveau code secret ou mot de passe pour vos appareils'
              : 'Accédez à votre portefeuille et vos commandes en toute sécurité'}
          </p>
        </div>

        {/* Mode Selector Tabs (Se Connecter / S'inscrire) */}
        {mode !== 'reset_secret' ? (
          <div className="flex border-b border-slate-200 bg-slate-50/70 p-1 gap-1">
            <button
              id="auth-tab-signin"
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
              }}
              className={`flex-1 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                mode === 'signin'
                  ? 'bg-white text-indigo-900 shadow-xs border border-slate-200/80 font-black'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Se Connecter
            </button>
            <button
              id="auth-tab-signup"
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`flex-1 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                mode === 'signup'
                  ? 'bg-indigo-600 text-white shadow-xs border border-indigo-600 font-black'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              S'inscrire
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between border-b border-amber-200 bg-amber-50/90 px-4 py-2.5">
            <span className="text-xs font-black text-amber-950 flex items-center gap-1.5">
              <Key className="w-3.5 h-3.5 text-amber-600" />
              Modifier mon mot de passe
            </span>
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
              }}
              className="text-xs font-bold text-indigo-600 hover:text-indigo-800 hover:underline cursor-pointer"
            >
              ← Se Connecter
            </button>
          </div>
        )}

        {/* Authentication Channel Selector: Numéro de Téléphone OU Google */}
        <div className="grid grid-cols-2 p-2.5 gap-2 bg-slate-100/80 border-b border-slate-200">
          <button
            id="auth-channel-phone-btn"
            type="button"
            onClick={() => {
              setAuthChannel('phone');
              setError(null);
            }}
            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-black transition-all cursor-pointer ${
              authChannel === 'phone'
                ? 'bg-white text-indigo-900 shadow-xs border border-slate-300 ring-2 ring-indigo-500/20'
                : 'text-slate-600 hover:bg-white/60'
            }`}
          >
            <Smartphone className="w-4 h-4 text-indigo-600 shrink-0" />
            <span className="truncate">Numéro Mobile</span>
          </button>

          <button
            id="auth-channel-google-btn"
            type="button"
            onClick={() => {
              setAuthChannel('google');
              setError(null);
            }}
            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-black transition-all cursor-pointer ${
              authChannel === 'google'
                ? 'bg-white text-slate-900 shadow-xs border border-slate-300 ring-2 ring-indigo-500/20'
                : 'text-slate-600 hover:bg-white/60'
            }`}
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
              />
            </svg>
            <span className="truncate">Google</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-4">
          {error && (
            <div className="flex items-start gap-2.5 p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-800 animate-in fade-in">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2.5 p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-800 animate-in fade-in">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* MODE: MODIFIER / RÉINITIALISER LE CODE SECRET */}
          {mode === 'reset_secret' && (
            <form onSubmit={handleResetSecretCode} className="space-y-3.5 animate-in fade-in duration-200">
              <div className="p-3.5 bg-amber-50/90 border border-amber-300 rounded-2xl space-y-1">
                <div className="flex items-center gap-2 text-xs font-black text-amber-950">
                  <Key className="w-4 h-4 text-amber-600" />
                  <span>Modification du Code Secret / Mot de Passe</span>
                </div>
                <p className="text-[11px] text-amber-900 leading-relaxed">
                  Définissez un nouveau code secret (au moins 6 caractères ou chiffres) pour sécuriser votre compte et vous connecter sur n'importe quel appareil.
                </p>
              </div>

              {/* Contact identifier (Phone or Email) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Numéro de Téléphone Mobile ou Email du compte :
                </label>
                <div className="flex gap-2">
                  {!phoneNumber.includes('@') && (
                    <div className="relative w-36 shrink-0">
                      <select
                        value={selectedCountryCode}
                        onChange={(e) => setSelectedCountryCode(e.target.value)}
                        className="w-full appearance-none pl-2.5 pr-7 py-2.5 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 text-slate-900 cursor-pointer"
                      >
                        {COUNTRY_CODES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.flag} {c.code}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                  )}
                  <div className="relative flex-1">
                    {phoneNumber.includes('@') ? (
                      <Mail className="w-4 h-4 text-indigo-600 absolute left-3 top-1/2 -translate-y-1/2" />
                    ) : (
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    )}
                    <input
                      type={phoneNumber.includes('@') ? 'email' : 'text'}
                      required
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="Numéro de téléphone ou email"
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 font-bold text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Verification mode toggle */}
              <div className="space-y-1.5 pt-0.5">
                <label className="block text-xs font-bold text-slate-700">
                  Option de modification :
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setResetOption('forgot')}
                    className={`py-2 px-2.5 text-xs font-bold rounded-xl border text-center transition cursor-pointer ${
                      resetOption === 'forgot'
                        ? 'bg-amber-100 border-amber-400 text-amber-950 font-black shadow-xs'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    J'ai oublié mon code
                  </button>
                  <button
                    type="button"
                    onClick={() => setResetOption('know_old')}
                    className={`py-2 px-2.5 text-xs font-bold rounded-xl border text-center transition cursor-pointer ${
                      resetOption === 'know_old'
                        ? 'bg-amber-100 border-amber-400 text-amber-950 font-black shadow-xs'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Je connais l'ancien code
                  </button>
                </div>
              </div>

              {resetOption === 'know_old' ? (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Ancien Code Secret / Mot de Passe :
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showOldSecretPassword ? 'text' : 'password'}
                      required
                      value={oldSecretPassword}
                      onChange={(e) => setOldSecretPassword(e.target.value)}
                      placeholder="Saisissez l'ancien code secret"
                      className="w-full pl-9 pr-10 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 font-medium text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setShowOldSecretPassword(!showOldSecretPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer p-1"
                    >
                      {showOldSecretPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nom ou Pseudo du compte (Optionnel pour vérification) :
                  </label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={securityAccountAnswer}
                      onChange={(e) => setSecurityAccountAnswer(e.target.value)}
                      placeholder="Votre nom ou pseudo"
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 font-medium text-slate-900"
                    />
                  </div>
                </div>
              )}

              {/* New Secret Code */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nouveau Code Secret (au moins 6 caractères ou chiffres) :
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showNewSecretPassword ? 'text' : 'password'}
                    required
                    value={newSecretPassword}
                    onChange={(e) => setNewSecretPassword(e.target.value)}
                    placeholder="Nouveau mot de passe (min 6 car.)"
                    className="w-full pl-9 pr-10 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 font-medium text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewSecretPassword(!showNewSecretPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer p-1"
                  >
                    {showNewSecretPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Confirm New Secret Code */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Confirmer le Nouveau Code Secret :
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showNewSecretPassword ? 'text' : 'password'}
                    required
                    value={confirmNewSecretPassword}
                    onChange={(e) => setConfirmNewSecretPassword(e.target.value)}
                    placeholder="Répétez le nouveau code"
                    className="w-full pl-9 pr-10 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 font-medium text-slate-900"
                  />
                </div>
              </div>

              {/* Submit button */}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 px-4 bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-600 hover:to-yellow-600 text-slate-950 text-sm font-black rounded-xl shadow-md flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 active:scale-[0.98] mt-2"
              >
                {loading ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Valider mon Nouveau Code Secret</span>
                  </>
                )}
              </button>

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                  }}
                  className="text-xs font-bold text-slate-500 hover:text-indigo-600 hover:underline cursor-pointer"
                >
                  ← Revenir à la Connexion
                </button>
              </div>
            </form>
          )}

          {/* CHANNEL 1: SIMPLE PHONE NUMBER OR EMAIL + PASSWORD (MODE SIGNIN / SIGNUP) */}
          {mode !== 'reset_secret' && authChannel === 'phone' && (
            <form onSubmit={handlePhonePasswordAuth} className="space-y-3.5 animate-in fade-in duration-200">
              {/* Contact (Phone or Email) Input */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Numéro de Téléphone Mobile ou Email
                </label>
                <div className="flex gap-2">
                  {!phoneNumber.includes('@') && (
                    <div className="relative w-36 shrink-0 animate-in fade-in">
                      <select
                        id="auth-phone-country-select"
                        value={selectedCountryCode}
                        onChange={(e) => setSelectedCountryCode(e.target.value)}
                        className="w-full appearance-none pl-2.5 pr-7 py-2.5 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-slate-900 cursor-pointer"
                      >
                        {COUNTRY_CODES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.flag} {c.code}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                  )}

                  <div className="relative flex-1">
                    {phoneNumber.includes('@') ? (
                      <Mail className="w-4 h-4 text-indigo-600 absolute left-3 top-1/2 -translate-y-1/2" />
                    ) : (
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    )}
                    <input
                      id="auth-phone-number-input"
                      type={phoneNumber.includes('@') ? 'email' : 'text'}
                      required
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="Numéro de téléphone ou email"
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-bold text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Password Input */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Mot de Passe
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-phone-password-input"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'Au moins 6 caractères' : 'Votre mot de passe'}
                    className="w-full pl-9 pr-10 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-medium text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer p-1"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {/* Secret code modification shortcut */}
                {mode === 'signin' && (
                  <div className="flex items-center justify-between pt-1.5">
                    <span className="text-[11px] text-slate-400 font-medium">Accès sécurisé</span>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('reset_secret');
                        setError(null);
                        setSuccessMsg(null);
                      }}
                      className="text-xs font-bold text-indigo-600 hover:text-indigo-800 hover:underline cursor-pointer flex items-center gap-1"
                    >
                      <Key className="w-3.5 h-3.5 text-amber-500" />
                      <span>Modifier mon code secret ?</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Extra fields only for signup */}
              {mode === 'signup' && (
                <>
                  {/* Confirm Password */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Confirmer le Mot de Passe
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-phone-confirm-password-input"
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Répétez votre mot de passe"
                        className="w-full pl-9 pr-10 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-medium text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer p-1"
                      >
                        {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Name or Pseudo (Optional) */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Nom ou Pseudo (Optionnel)
                    </label>
                    <div className="relative">
                      <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-phone-displayname-input"
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Votre nom ou pseudo"
                        className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-medium text-slate-900"
                      />
                    </div>
                  </div>

                  {/* Referral Code (Optional) */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-bold text-slate-700">
                        Code Parrainage (Optionnel)
                      </label>
                      <span className="text-[9px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.2 rounded">
                        +10% Bonus
                      </span>
                    </div>
                    <div className="relative">
                      <Gift className="w-4 h-4 text-amber-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-phone-referral-input"
                        type="text"
                        value={referralCodeInput}
                        onChange={(e) => setReferralCodeInput(e.target.value.toUpperCase())}
                        placeholder="Code de parrainage (facultatif)"
                        className="w-full pl-9 pr-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 font-mono font-bold text-slate-900 uppercase"
                      />
                    </div>
                  </div>
                </>
              )}

              {/* Action Button */}
              <button
                id="auth-phone-submit-btn"
                type="submit"
                disabled={loading}
                className="w-full py-3.5 px-4 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white text-sm font-black rounded-xl shadow-md shadow-indigo-600/20 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 active:scale-[0.98] mt-2"
              >
                {loading ? (
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : mode === 'signup' ? (
                  <>
                    <UserCheck className="w-4 h-4" />
                    <span>Créer mon Compte Immédiatement</span>
                  </>
                ) : (
                  <>
                    <span>Se Connecter</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              <div className="relative flex items-center justify-center my-3">
                <div className="border-t border-slate-200 w-full" />
                <span className="bg-white px-2.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider shrink-0">
                  ou
                </span>
                <div className="border-t border-slate-200 w-full" />
              </div>

              <button
                id="auth-phone-quick-google-btn"
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loading}
                className="w-full py-3 px-4 bg-white hover:bg-slate-50 text-slate-700 hover:text-slate-900 text-xs font-bold rounded-xl border border-slate-300 shadow-xs flex items-center justify-center gap-2.5 transition cursor-pointer active:scale-[0.98] disabled:opacity-50"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
                  />
                </svg>
                <span>{mode === 'signup' ? "S'inscrire avec Google" : "Continuer avec Google"}</span>
              </button>
            </form>
          )}

          {/* CHANNEL 2: GOOGLE */}
          {authChannel === 'google' && (
            <div className="space-y-4 text-center py-2 animate-in fade-in duration-200">
              <div className="p-4 bg-slate-50 border border-slate-200/80 rounded-2xl space-y-2 text-left">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-indigo-600" />
                  <span>Compte Google 100% Sécurisé</span>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {mode === 'signup'
                    ? 'Inscrivez-vous directement avec votre compte Google. Votre profil et votre portefeuille sécurisé sont immédiatement créés.'
                    : 'Connectez-vous directement avec votre compte Google. Votre profil et votre portefeuille sécurisé sont immédiatement synchronisés.'}
                </p>
              </div>

              {mode === 'signup' && (
                <div className="text-left">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-slate-700">
                      Code Parrainage (Optionnel)
                    </label>
                    <span className="text-[9px] font-bold text-amber-800 bg-amber-100 px-1 py-0.2 rounded">
                      +10% Bonus
                    </span>
                  </div>
                  <div className="relative">
                    <Gift className="w-4 h-4 text-amber-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-google-referral"
                      type="text"
                      value={referralCodeInput}
                      onChange={(e) => setReferralCodeInput(e.target.value.toUpperCase())}
                      placeholder="Code de parrainage (facultatif)"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all font-mono font-bold text-slate-900 uppercase"
                    />
                  </div>
                </div>
              )}

              <button
                id="auth-google-direct-btn"
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loading}
                className="w-full py-3.5 px-5 bg-white hover:bg-slate-50 text-slate-800 text-sm font-black rounded-2xl border border-slate-300 shadow-md flex items-center justify-center gap-3 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
              >
                {loading ? (
                  <div className="w-5 h-5 border-2 border-slate-400 border-t-indigo-600 rounded-full animate-spin" />
                ) : (
                  <>
                    <svg className="w-5 h-5" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
                      />
                    </svg>
                    <span>{mode === 'signup' ? "S'inscrire avec Google" : "Continuer avec Google"}</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Quick toggle between Sign in & Sign up */}
          {mode !== 'reset_secret' && (
            <div className="text-center pt-2 border-t border-slate-100">
            {mode === 'signup' ? (
              <p className="text-xs text-slate-500">
                Vous avez déjà un compte ?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                  }}
                  className="font-bold text-indigo-600 hover:underline cursor-pointer"
                >
                  Se connecter
                </button>
              </p>
            ) : (
              <p className="text-xs text-slate-500">
                Nouveau sur ThiBoost ?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setError(null);
                  }}
                  className="font-bold text-indigo-600 hover:underline cursor-pointer"
                >
                  Créer un compte en 10 secondes
                </button>
              </p>
            )}

            {/* Quick Cross-Device Pairing Shortcut */}
            <div className="pt-3">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  window.dispatchEvent(
                    new CustomEvent('thiboost_open_device_sync', {
                      detail: { initialTab: 'claim' },
                    })
                  );
                }}
                className="w-full py-2 px-3 rounded-xl bg-slate-50 hover:bg-indigo-50/70 text-indigo-700 dark:text-indigo-400 text-xs font-bold transition flex items-center justify-center gap-2 border border-slate-200 hover:border-indigo-300 cursor-pointer"
              >
                <Smartphone className="w-3.5 h-3.5 text-indigo-600" />
                <span>Déjà inscrit sur un autre appareil ? Synchroniser</span>
              </button>
            </div>
          </div>
        )}
        </div>

        {/* Footer Security Badge */}
        <div className="bg-slate-50 px-6 py-3 border-t border-slate-200 text-center">
          <p className="text-[10px] text-slate-500 font-medium flex items-center justify-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Infrastructure 100% sécurisée & certifiée ThiBoost 🇨🇲</span>
          </p>
        </div>
      </div>
    </div>
  );
};
