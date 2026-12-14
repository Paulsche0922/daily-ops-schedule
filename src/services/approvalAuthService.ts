import {
  EmailAuthProvider,
  getAuth,
  onAuthStateChanged,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
} from 'firebase/auth';
import { getFirebaseApp, isCloudConnected } from '../lib/firebase';

/**
 * 正式站專用審核信箱（與 firestore.rules 中 isAuthorizedApprover() 嚴格綁定）：
 * - 一般人完全免登入即可查看、新增、修改、跨日移動與刪除行程
 * - 審核人在畫面只需輸入「審核人稱呼」＋「共用審核密碼」，背景即透過 Firebase Auth 驗證此專用帳號並取得簽章 JWT
 */
export const APPROVER_AUTH_EMAIL = 'approver@daily-ops-schedule-tw.firebaseapp.com';

const LS_APPROVER_NAME_KEY = 'daily_ops_last_approver_name_v1';
const SS_ISOLATED_LOGGED_IN_KEY = 'daily_ops_isolated_approver_logged_in_v1';
const SS_ISOLATED_PW_KEY = 'daily_ops_isolated_approver_pw_v1';
const DEFAULT_ISOLATED_TEST_PASSWORD = 'admin2026';

export interface ApprovalAuthContext {
  mode: 'cloud' | 'isolated_test';
  authenticated: boolean;
  canApprove: boolean;
  uid: string;
  approverName: string;
}

export class ApprovalPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApprovalPermissionError';
  }
}

const authListeners = new Set<() => void>();
let firebaseAuthWatcherAttached = false;

function notifyAuthListeners(): void {
  authListeners.forEach((fn) => fn());
}

function ensureFirebaseAuthWatcher(): void {
  if (firebaseAuthWatcherAttached || !isCloudConnected()) return;
  const app = getFirebaseApp();
  if (!app) return;
  try {
    const auth = getAuth(app);
    firebaseAuthWatcherAttached = true;
    onAuthStateChanged(auth, () => {
      notifyAuthListeners();
    });
  } catch {
    // ignore if auth unavailable
  }
}

export function getSavedApproverName(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(LS_APPROVER_NAME_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setSavedApproverName(name: string): void {
  const clean = name.trim();
  if (typeof window === 'undefined') return;
  try {
    if (clean) {
      window.localStorage.setItem(LS_APPROVER_NAME_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
  notifyAuthListeners();
}

function getIsolatedExpectedPassword(): string {
  if (typeof window === 'undefined') return DEFAULT_ISOLATED_TEST_PASSWORD;
  try {
    const fromQuery = new URLSearchParams(window.location.search).get('testPw');
    if (fromQuery && fromQuery.length >= 4) return fromQuery;
    const saved = window.sessionStorage.getItem(SS_ISOLATED_PW_KEY);
    if (saved) return saved;
  } catch {
    // ignore
  }
  return DEFAULT_ISOLATED_TEST_PASSWORD;
}

function isIsolatedLoggedIn(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(SS_ISOLATED_LOGGED_IN_KEY) === '1';
  } catch {
    return false;
  }
}

export function subscribeApprovalAuth(listener: () => void): () => void {
  ensureFirebaseAuthWatcher();
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

export function getApprovalAuthSnapshot(): ApprovalAuthContext {
  const savedName = getSavedApproverName();
  if (isCloudConnected()) {
    ensureFirebaseAuthWatcher();
    const app = getFirebaseApp();
    try {
      const auth = app ? getAuth(app) : null;
      const user = auth?.currentUser || null;
      const isAuthorized =
        Boolean(user) && (user?.email || '').toLowerCase() === APPROVER_AUTH_EMAIL.toLowerCase();
      return {
        mode: 'cloud',
        authenticated: isAuthorized,
        canApprove: isAuthorized,
        uid: isAuthorized && user ? user.uid : '',
        approverName: savedName,
      };
    } catch {
      return {
        mode: 'cloud',
        authenticated: false,
        canApprove: false,
        uid: '',
        approverName: savedName,
      };
    }
  }

  const loggedIn = isIsolatedLoggedIn();
  return {
    mode: 'isolated_test',
    authenticated: loggedIn,
    canApprove: loggedIn,
    uid: loggedIn ? 'isolated-approver-uid' : '',
    approverName: savedName,
  };
}

function mapFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-email'
  ) {
    return '審核密碼錯誤，請重新確認密碼後再試。';
  }
  if (code === 'auth/too-many-requests') {
    return '密碼嘗試次數過多，系統暫時保護鎖定，請稍後再試。';
  }
  if (code === 'auth/network-request-failed') {
    return '網路連線異常，無法完成審核登入驗證，請檢查網路後重試。';
  }
  if (code === 'auth/configuration-not-found' || code === 'auth/operation-not-allowed') {
    return '後端尚未啟用審核密碼登入服務，請確認 Firebase Authentication 設定。';
  }
  return err instanceof Error && err.message ? err.message : '審核密碼驗證失敗，請重試。';
}

/**
 * 審核人輸入「審核人稱呼」＋「共用審核密碼」登入：
 * - 正式站（Cloud）：向 Firebase Authentication 執行 signInWithEmailAndPassword 後端驗證
 * - 離線測試環境（Isolated）：比對測試環境審核密碼並建立測試審核工作階段
 */
export async function signInApproverWithPassword(
  approverName: string,
  password: string
): Promise<{ uid: string; displayName: string }> {
  const cleanName = approverName.trim();
  if (!cleanName) {
    throw new ApprovalPermissionError('請輸入審核人稱呼（例如：王主管），以記錄最後審核人。');
  }
  if (!password) {
    throw new ApprovalPermissionError('請輸入審核密碼。');
  }

  if (isCloudConnected()) {
    const app = getFirebaseApp();
    if (!app) {
      throw new ApprovalPermissionError('雲端驗證服務未就緒，無法執行審核登入。');
    }
    ensureFirebaseAuthWatcher();
    const auth = getAuth(app);
    try {
      const cred = await signInWithEmailAndPassword(auth, APPROVER_AUTH_EMAIL, password);
      if ((cred.user.email || '').toLowerCase() !== APPROVER_AUTH_EMAIL.toLowerCase()) {
        await signOut(auth);
        throw new ApprovalPermissionError('此帳號不具工管表審核權限。');
      }
      setSavedApproverName(cleanName);
      return {
        uid: cred.user.uid,
        displayName: cleanName,
      };
    } catch (err) {
      if (err instanceof ApprovalPermissionError) throw err;
      throw new ApprovalPermissionError(mapFirebaseAuthError(err));
    }
  }

  // 離線隔離測試模式
  const expected = getIsolatedExpectedPassword();
  if (password !== expected) {
    throw new ApprovalPermissionError('審核密碼錯誤，請重新確認密碼後再試。');
  }
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(SS_ISOLATED_LOGGED_IN_KEY, '1');
    } catch {
      // ignore
    }
  }
  setSavedApproverName(cleanName);
  notifyAuthListeners();
  return {
    uid: 'isolated-approver-uid',
    displayName: cleanName,
  };
}

/** 登出審核身分（公用電腦或手機核定完畢後可隨時登出鎖定） */
export async function signOutApprover(): Promise<void> {
  if (isCloudConnected()) {
    const app = getFirebaseApp();
    if (app) {
      try {
        await signOut(getAuth(app));
      } catch {
        // ignore
      }
    }
    notifyAuthListeners();
    return;
  }
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(SS_ISOLATED_LOGGED_IN_KEY);
    } catch {
      // ignore
    }
  }
  notifyAuthListeners();
}

/** 已登入審核人線上修改共用審核密碼（需先驗證目前密碼） */
export async function changeApproverPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  if (!currentPassword) {
    throw new ApprovalPermissionError('請輸入目前的審核密碼。');
  }
  if (!newPassword || newPassword.length < 6) {
    throw new ApprovalPermissionError('新審核密碼長度請至少輸入 6 個字元。');
  }

  if (isCloudConnected()) {
    const app = getFirebaseApp();
    const auth = app ? getAuth(app) : null;
    const user = auth?.currentUser || null;
    if (!auth || !user || (user.email || '').toLowerCase() !== APPROVER_AUTH_EMAIL.toLowerCase()) {
      throw new ApprovalPermissionError('請先以審核密碼登入後再修改密碼。');
    }
    try {
      const credential = EmailAuthProvider.credential(APPROVER_AUTH_EMAIL, currentPassword);
      await reauthenticateWithCredential(user, credential);
      await updatePassword(user, newPassword);
      return;
    } catch (err) {
      throw new ApprovalPermissionError(mapFirebaseAuthError(err));
    }
  }

  const expected = getIsolatedExpectedPassword();
  if (currentPassword !== expected) {
    throw new ApprovalPermissionError('目前審核密碼錯誤，無法變更密碼。');
  }
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(SS_ISOLATED_PW_KEY, newPassword);
    } catch {
      // ignore
    }
  }
}

/**
 * 儲存核定快照前的強制權限檢查：
 * - 未通過審核密碼登入者一律拋出 ApprovalPermissionError
 * - 必須具備審核人稱呼以記錄「最後審核人」
 */
export async function verifyApproverPermission(explicitApproverName?: string): Promise<{
  uid: string;
  displayName: string;
  roleLabel: string;
}> {
  const displayName = (explicitApproverName ?? getSavedApproverName()).trim();

  if (isCloudConnected()) {
    const app = getFirebaseApp();
    let user = null;
    try {
      user = app ? getAuth(app).currentUser : null;
    } catch {
      user = null;
    }
    if (!user || (user.email || '').toLowerCase() !== APPROVER_AUTH_EMAIL.toLowerCase()) {
      throw new ApprovalPermissionError('只有審核人輸入審核密碼登入後才能核定工管表。');
    }
    if (!displayName) {
      throw new ApprovalPermissionError('請輸入審核人稱呼（以記錄最後審核人）。');
    }
    return {
      uid: user.uid,
      displayName,
      roleLabel: '審核人',
    };
  }

  if (!isIsolatedLoggedIn()) {
    throw new ApprovalPermissionError('只有審核人輸入審核密碼登入後才能核定工管表。');
  }
  if (!displayName) {
    throw new ApprovalPermissionError('請輸入審核人稱呼（以記錄最後審核人）。');
  }
  return {
    uid: 'isolated-approver-uid',
    displayName,
    roleLabel: '審核人',
  };
}
