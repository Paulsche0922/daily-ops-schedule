import { deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import { getDb } from '../lib/firebase';
import type { PersonalDictionary } from '../types/schedule';
import {
  exportDictionaryCompressedCode,
  formatDictionarySummary,
  getPersonalDictionary,
  restorePersonalDictionaryAsync,
  summarizeDictionary,
  type DictionarySummary,
} from './personalDictService';

const COLLECTION = 'dictTransfers';
const TTL_MS = 24 * 60 * 60 * 1000; // 24 小時有效
const LS_LOCAL_TRANSFERS_KEY = 'daily_ops_dict_transfers_local_v1';

interface DictTransferDoc {
  code: string;
  payload: string;
  totalCount: number;
  summaryText: string;
  createdAt: number;
  expiresAt: number;
}

export function normalizeSixDigitCode(raw: string): string {
  const halfWidth = raw.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  return halfWidth.replace(/[\s\-－—_]/g, '').trim();
}

export function isSixDigitCode(raw: string): boolean {
  return /^\d{6}$/.test(normalizeSixDigitCode(raw));
}

export function formatSixDigitCode(code: string): string {
  const clean = normalizeSixDigitCode(code);
  return clean.length === 6 ? `${clean.slice(0, 3)}-${clean.slice(3)}` : clean;
}

function generateRandomSixDigitCode(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    // Rejection sampling below largest multiple of 1_000_000 in 2^32 to avoid modulo bias
    const limit = 4_294_000_000;
    let val = limit;
    while (val >= limit) {
      crypto.getRandomValues(buf);
      val = buf[0];
    }
    return String(val % 1_000_000).padStart(6, '0');
  }
  return String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
}

function readLocalTransferMap(): Record<string, DictTransferDoc> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LS_LOCAL_TRANSFERS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, DictTransferDoc>) : {};
  } catch {
    return {};
  }
}

function writeLocalTransferMap(map: Record<string, DictTransferDoc>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LS_LOCAL_TRANSFERS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export type CreateShortCodeResult =
  | {
      ok: true;
      code: string;
      formattedCode: string;
      summary: DictionarySummary;
      summaryText: string;
      expiresAt: number;
      isCloud: boolean;
    }
  | { ok: false; error: string };

/**
 * 產生 6 碼移轉短碼（預設暫存於雲端 24 小時，新裝置領取後自動從雲端刪除）
 */
export async function createTransferShortCode(
  dict: PersonalDictionary = getPersonalDictionary()
): Promise<CreateShortCodeResult> {
  const summary = summarizeDictionary(dict);
  if (summary.total === 0) {
    return {
      ok: false,
      error: '目前這個瀏覽器裡是空的（0 筆常用資料），請先建立常用資料，或回到原本有資料的手機／瀏覽器再產生移轉碼。',
    };
  }

  const payload = await exportDictionaryCompressedCode(dict);
  if (payload.length > 195_000) {
    return {
      ok: false,
      error: '常用資料總量超過短碼上限，請改按「下載備份檔 (.json)」傳送。',
    };
  }

  const now = Date.now();
  const expiresAt = now + TTL_MS;
  const summaryText = formatDictionarySummary(summary).slice(0, 280);
  const db = getDb();

  if (db) {
    try {
      let chosen = '';
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const candidate = generateRandomSixDigitCode();
        const ref = doc(db, COLLECTION, candidate);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          chosen = candidate;
          break;
        }
        const existing = snap.data() as Partial<DictTransferDoc>;
        if (typeof existing.expiresAt === 'number' && existing.expiresAt < now) {
          chosen = candidate;
          break;
        }
      }
      if (!chosen) chosen = generateRandomSixDigitCode();

      const record: DictTransferDoc = {
        code: chosen,
        payload,
        totalCount: summary.total,
        summaryText,
        createdAt: now,
        expiresAt,
      };
      await setDoc(doc(db, COLLECTION, chosen), record);
      return {
        ok: true,
        code: chosen,
        formattedCode: formatSixDigitCode(chosen),
        summary,
        summaryText,
        expiresAt,
        isCloud: true,
      };
    } catch {
      return {
        ok: false,
        error: '雲端短碼建立失敗（請檢查網路連線，或改用下方「複製壓縮短備份碼／下載備份檔」）。',
      };
    }
  }

  // 本機隔離測試／離線環境備援
  const map = readLocalTransferMap();
  const chosen = generateRandomSixDigitCode();
  map[chosen] = {
    code: chosen,
    payload,
    totalCount: summary.total,
    summaryText,
    createdAt: now,
    expiresAt,
  };
  writeLocalTransferMap(map);
  return {
    ok: true,
    code: chosen,
    formattedCode: formatSixDigitCode(chosen),
    summary,
    summaryText,
    expiresAt,
    isCloud: false,
  };
}

export type ClaimShortCodeResult =
  | {
      ok: true;
      code: string;
      mode: 'merge' | 'overwrite';
      imported: DictionarySummary;
      after: DictionarySummary;
      deletedFromCloud: boolean;
    }
  | { ok: false; error: string };

/**
 * 在新手機輸入 6 碼移轉短碼領取還原，領取成功後自動刪除雲端暫存包裹
 */
export async function claimTransferShortCode(
  rawCode: string,
  mode: 'merge' | 'overwrite' = 'merge'
): Promise<ClaimShortCodeResult> {
  const code = normalizeSixDigitCode(rawCode);
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: '請輸入完整的 6 位數移轉碼（例如：847291）。' };
  }

  const now = Date.now();
  const db = getDb();

  if (db) {
    try {
      const ref = doc(db, COLLECTION, code);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        return {
          ok: false,
          error: `找不到移轉碼「${formatSixDigitCode(code)}」（可能已領取並自動銷毀、輸入有誤，或尚未在原裝置產生）。`,
        };
      }
      const data = snap.data() as Partial<DictTransferDoc>;
      if (typeof data.expiresAt === 'number' && data.expiresAt < now) {
        try {
          await deleteDoc(ref);
        } catch {
          // ignore cleanup failure
        }
        return {
          ok: false,
          error: `移轉碼「${formatSixDigitCode(code)}」已超過 24 小時過期並自動銷毀，請回原裝置重新產生。`,
        };
      }
      if (!data.payload || typeof data.payload !== 'string') {
        return { ok: false, error: '移轉碼包裹內容異常，請在原裝置重新產生。' };
      }

      const restored = await restorePersonalDictionaryAsync(data.payload, mode);
      if (!restored.ok) return restored;

      let deletedFromCloud = false;
      try {
        await deleteDoc(ref);
        deletedFromCloud = true;
      } catch {
        deletedFromCloud = false;
      }

      return {
        ok: true,
        code,
        mode,
        imported: restored.imported,
        after: restored.after,
        deletedFromCloud,
      };
    } catch {
      return {
        ok: false,
        error: '連線雲端領取移轉碼失敗，請確認網路正常後再試一次。',
      };
    }
  }

  // 本機備援模式
  const map = readLocalTransferMap();
  const entry = map[code];
  if (!entry) {
    return {
      ok: false,
      error: `找不到移轉碼「${formatSixDigitCode(code)}」（可能已領取銷毀或輸入錯誤）。`,
    };
  }
  if (entry.expiresAt < now) {
    delete map[code];
    writeLocalTransferMap(map);
    return {
      ok: false,
      error: `移轉碼「${formatSixDigitCode(code)}」已過期並自動銷毀，請重新產生。`,
    };
  }

  const restored = await restorePersonalDictionaryAsync(entry.payload, mode);
  if (!restored.ok) return restored;

  delete map[code];
  writeLocalTransferMap(map);
  return {
    ok: true,
    code,
    mode,
    imported: restored.imported,
    after: restored.after,
    deletedFromCloud: true,
  };
}

/** 原裝置主動銷毀尚未領取的 6 碼移轉碼 */
export async function revokeTransferShortCode(rawCode: string): Promise<boolean> {
  const code = normalizeSixDigitCode(rawCode);
  if (!/^\d{6}$/.test(code)) return false;
  const db = getDb();
  if (db) {
    try {
      await deleteDoc(doc(db, COLLECTION, code));
      return true;
    } catch {
      return false;
    }
  }
  const map = readLocalTransferMap();
  if (code in map) {
    delete map[code];
    writeLocalTransferMap(map);
  }
  return true;
}
