import { db, doc, setDoc, getDoc, deleteDoc } from '../firebase';
import { UserAccount } from '../types';
import QRCode from 'qrcode';

export interface SyncSessionData {
  code: string;
  uid: string;
  account: UserAccount;
  createdAt: string;
  expiresAt: string;
  status: 'active' | 'claimed';
}

const BROADCAST_CHANNEL_NAME = 'thiboost_device_auth_channel';

/**
 * Normalizes a 6-character pairing code
 */
export function normalizeSyncCode(rawCode: string): string {
  return rawCode
    .toUpperCase()
    .replace(/\s+/g, '')
    .trim();
}

/**
 * Generates an easy-to-read 6-character sync PIN (e.g. TB-8429)
 */
export function generateRandomPin(): string {
  const digits = Math.floor(1000 + Math.random() * 9000);
  return `TB-${digits}`;
}

/**
 * Broadcasts an authentication change across tabs and windows
 */
export function broadcastSession(account: UserAccount | null) {
  try {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.postMessage({ type: 'THIBOOST_AUTH_SYNC', account });
      channel.close();
    }
  } catch (e) {
    // ignore
  }
}

/**
 * Synchronizes the active user session with server-side cookie and Firestore
 */
export async function persistActiveSessionAcrossDevices(account: UserAccount): Promise<void> {
  if (!account || !account.uid) return;

  // 1. Local browser storage
  try {
    localStorage.setItem('thiboost_phone_user_session', JSON.stringify(account));
    broadcastSession(account);
  } catch (e) {}

  // 2. Server-side session endpoint (sets cookie shared on domain)
  try {
    await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account }),
    });
  } catch (e) {
    console.warn('[Sync] Server session save notice:', e);
  }
}

/**
 * Checks if a session is available from the server (e.g. cookie set during browser registration)
 */
export async function checkServerSession(): Promise<UserAccount | null> {
  try {
    const res = await fetch('/api/auth/session');
    if (res.ok) {
      const data = await res.json();
      if (data.success && data.account) {
        return data.account as UserAccount;
      }
    }
  } catch (e) {
    // ignore
  }
  return null;
}

/**
 * Creates a pairing code & QR code payload for the user
 */
export async function createDeviceSyncSession(account: UserAccount): Promise<{
  code: string;
  directUrl: string;
  qrDataUrl: string;
  expiresInMinutes: number;
}> {
  const pin = generateRandomPin();
  const cleanPin = normalizeSyncCode(pin);
  const now = new Date();
  const expires = new Date(now.getTime() + 20 * 60 * 1000); // 20 minutes validity

  const sessionData: SyncSessionData = {
    code: cleanPin,
    uid: account.uid,
    account,
    createdAt: now.toISOString(),
    expiresAt: expires.toISOString(),
    status: 'active',
  };

  // 1. Save in Firestore /sync_sessions
  try {
    await setDoc(doc(db, 'sync_sessions', cleanPin), sessionData);
  } catch (err) {
    console.warn('[Sync] Firestore sync session save note:', err);
  }

  // 2. Save on Server API
  try {
    await fetch('/api/auth/sync-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: cleanPin, account, expiresAt: expires.toISOString() }),
    });
  } catch (err) {
    console.warn('[Sync] Server sync code save note:', err);
  }

  // 3. Build Direct Sync URL
  const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const directUrl = `${baseUrl}/?sync=${encodeURIComponent(cleanPin)}`;

  // 4. Generate QR Code image data URL
  let qrDataUrl = '';
  try {
    qrDataUrl = await QRCode.toDataURL(directUrl, {
      width: 320,
      margin: 2,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });
  } catch (qrErr) {
    console.warn('[Sync] QRCode generation fallback:', qrErr);
  }

  return {
    code: cleanPin,
    directUrl,
    qrDataUrl,
    expiresInMinutes: 20,
  };
}

/**
 * Claims a pairing code and resolves the associated UserAccount
 */
export async function claimDeviceSyncSession(rawCode: string): Promise<UserAccount> {
  const cleanPin = normalizeSyncCode(rawCode);
  if (!cleanPin || cleanPin.length < 3) {
    throw new Error('Veuillez saisir un code de synchronisation valide (ex: TB-4821).');
  }

  let resolvedAccount: UserAccount | null = null;

  // 1. Try resolving via Firestore /sync_sessions
  try {
    const sessionSnap = await getDoc(doc(db, 'sync_sessions', cleanPin));
    if (sessionSnap.exists()) {
      const data = sessionSnap.data() as SyncSessionData;
      if (data.expiresAt && new Date(data.expiresAt).getTime() < Date.now()) {
        throw new Error('Ce code de synchronisation a expiré. Veuillez générer un nouveau code depuis votre navigateur.');
      }
      if (data.account && data.account.uid) {
        resolvedAccount = data.account;
      }
    }
  } catch (fsErr: any) {
    if (fsErr.message?.includes('expiré')) throw fsErr;
    console.warn('[Sync] Firestore lookup notice:', fsErr);
  }

  // 2. If not found in Firestore, try Server API
  if (!resolvedAccount) {
    try {
      const res = await fetch(`/api/auth/sync-code/${encodeURIComponent(cleanPin)}`);
      if (res.ok) {
        const srvData = await res.json();
        if (srvData.success && srvData.account) {
          resolvedAccount = srvData.account;
        }
      }
    } catch (srvErr) {
      console.warn('[Sync] Server lookup notice:', srvErr);
    }
  }

  if (!resolvedAccount) {
    throw new Error('Code de synchronisation introuvable ou déjà expiré. Vérifiez le code affiché sur votre navigateur.');
  }

  // Persist locally & on server
  await persistActiveSessionAcrossDevices(resolvedAccount);

  // Mark session as claimed or delete from Firestore
  try {
    await deleteDoc(doc(db, 'sync_sessions', cleanPin));
  } catch (e) {}

  return resolvedAccount;
}
