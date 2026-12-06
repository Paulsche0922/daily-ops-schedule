import { deleteApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getFirestore, initializeFirestore, type Firestore } from 'firebase/firestore';
import type { FirebaseClientConfig } from '../types/schedule';

const RUNTIME_FIREBASE_CONFIG_KEY = 'daily_ops_firebase_config_v1';

let currentApp: FirebaseApp | null = null;
let currentDb: Firestore | null = null;
const modeListeners = new Set<() => void>();

// 若網址帶有 ?cloudCfg=Base64JSON 分享參數，首次開啟自動寫入本機並清除網址列參數
if (typeof window !== 'undefined') {
  try {
    const url = new URL(window.location.href);
    const encoded = url.searchParams.get('cloudCfg');
    if (encoded) {
      const jsonStr = atob(encoded);
      const parsed = JSON.parse(jsonStr) as Partial<FirebaseClientConfig>;
      if (parsed.apiKey && parsed.projectId && parsed.appId) {
        window.localStorage.setItem(RUNTIME_FIREBASE_CONFIG_KEY, JSON.stringify(parsed));
        url.searchParams.delete('cloudCfg');
        window.history.replaceState({}, '', url.toString());
      }
    }
  } catch {
    // ignore malformed URL param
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

export function readRuntimeFirebaseConfig(): FirebaseClientConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(RUNTIME_FIREBASE_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FirebaseClientConfig>;
    if (!parsed.apiKey || !parsed.projectId || !parsed.appId) return null;
    return {
      apiKey: parsed.apiKey,
      authDomain: parsed.authDomain || `${parsed.projectId}.firebaseapp.com`,
      projectId: parsed.projectId,
      storageBucket: parsed.storageBucket || '',
      messagingSenderId: parsed.messagingSenderId || '',
      appId: parsed.appId,
    };
  } catch {
    return null;
  }
}

export function buildCloudShareUrl(config: FirebaseClientConfig): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set('cloudCfg', btoa(JSON.stringify(config)));
  return url.toString();
}

/**
 * 支援貼上標準 JSON 或 Firebase Console 的 JS 程式碼片段（const firebaseConfig = { ... }）
 */
export function parseFirebaseConfigInput(rawText: string): FirebaseClientConfig | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  try {
    const direct = JSON.parse(trimmed) as Partial<FirebaseClientConfig>;
    if (direct.apiKey && direct.projectId && direct.appId) {
      return {
        apiKey: direct.apiKey.trim(),
        authDomain: (direct.authDomain || `${direct.projectId}.firebaseapp.com`).trim(),
        projectId: direct.projectId.trim(),
        storageBucket: (direct.storageBucket || '').trim(),
        messagingSenderId: (direct.messagingSenderId || '').trim(),
        appId: direct.appId.trim(),
      };
    }
  } catch {
    // 繼續嘗試寬鬆擷取鍵值
  }

  const pick = (key: string): string => {
    const re = new RegExp(`${key}\\s*:\\s*["'\`]([^"'\`]+)["'\`]`);
    const m = trimmed.match(re);
    return m ? m[1].trim() : '';
  };

  const apiKey = pick('apiKey');
  const projectId = pick('projectId');
  const appId = pick('appId');
  if (!apiKey || !projectId || !appId) return null;

  return {
    apiKey,
    authDomain: pick('authDomain') || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: pick('storageBucket'),
    messagingSenderId: pick('messagingSenderId'),
    appId,
  };
}

export function getActiveFirebaseConfig(): {
  config: FirebaseClientConfig | null;
  source: 'runtime' | 'env' | 'local_only';
} {
  const runtime = readRuntimeFirebaseConfig();
  if (runtime) return { config: runtime, source: 'runtime' };
  const env = readEnvConfig();
  if (env) return { config: env, source: 'env' };
  return { config: null, source: 'local_only' };
}

function initFirestoreClient(): Firestore | null {
  if (currentDb) return currentDb;
  const { config } = getActiveFirebaseConfig();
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

export function isCloudConnected(): boolean {
  return getDb() !== null;
}

export async function saveRuntimeFirebaseConfig(config: FirebaseClientConfig | null): Promise<void> {
  if (typeof window === 'undefined') return;
  if (config) {
    window.localStorage.setItem(RUNTIME_FIREBASE_CONFIG_KEY, JSON.stringify(config));
  } else {
    window.localStorage.removeItem(RUNTIME_FIREBASE_CONFIG_KEY);
  }

  if (currentApp) {
    try {
      await deleteApp(currentApp);
    } catch {
      // ignore cleanup error
    }
  }
  currentApp = null;
  currentDb = null;
  initFirestoreClient();
  modeListeners.forEach((fn) => fn());
}

export function subscribeFirebaseMode(listener: () => void): () => void {
  modeListeners.add(listener);
  return () => {
    modeListeners.delete(listener);
  };
}
