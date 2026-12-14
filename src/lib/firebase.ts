import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getFirestore, initializeFirestore, type Firestore } from 'firebase/firestore';
import type { FirebaseClientConfig } from '../types/schedule';

const LEGACY_RUNTIME_FIREBASE_CONFIG_KEY = 'daily_ops_firebase_config_v1';

let currentApp: FirebaseApp | null = null;
let currentDb: Firestore | null = null;
const modeListeners = new Set<() => void>();

// 清除舊版曾存放在瀏覽器本機或網址參數中的連線設定，避免在前端儲存或顯示 apiKey
if (typeof window !== 'undefined') {
  try {
    window.localStorage.removeItem(LEGACY_RUNTIME_FIREBASE_CONFIG_KEY);
    const url = new URL(window.location.href);
    if (url.searchParams.has('cloudCfg')) {
      url.searchParams.delete('cloudCfg');
      window.history.replaceState({}, '', url.toString());
    }
  } catch {
    // ignore storage/history errors
  }
}

function readEnvConfig(): FirebaseClientConfig | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim();
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim();
  const storageBucket = import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim();
  const messagingSenderId = import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim();
  const appId = import.meta.env.VITE_FIREBASE_APP_ID?.trim();

  if (!apiKey || !projectId || !appId) {
    return null;
  }

  return {
    apiKey,
    authDomain: authDomain || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: storageBucket || `${projectId}.firebasestorage.app`,
    messagingSenderId: messagingSenderId || '',
    appId,
  };
}

function initFirestoreClient(): Firestore | null {
  if (currentDb) return currentDb;
  const config = readEnvConfig();
  if (!config) return null;

  try {
    const existing = getApps();
    currentApp = existing.length > 0 ? existing[0] : initializeApp(config);
    try {
      currentDb = initializeFirestore(currentApp, {
        ignoreUndefinedProperties: true,
      });
    } catch {
      currentDb = getFirestore(currentApp);
    }
    return currentDb;
  } catch (err) {
    console.error('[Firebase] 初始化失敗，自動降級為本地備援模式:', err);
    currentDb = null;
    return null;
  }
}

export function getDb(): Firestore | null {
  return initFirestoreClient();
}

export function getFirebaseApp(): FirebaseApp | null {
  initFirestoreClient();
  return currentApp;
}

export function isCloudConnected(): boolean {
  return getDb() !== null;
}

export function subscribeFirebaseMode(listener: () => void): () => void {
  modeListeners.add(listener);
  return () => {
    modeListeners.delete(listener);
  };
}
