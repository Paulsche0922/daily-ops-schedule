import type { ScheduleItem } from '../types/schedule';

/**
 * 「＋常用」橋接：表單／工管表 → 常用儲存 → 單筆帶回表單 或 多選直接排上指定日期工管表
 * 用 sessionStorage 暫存表單草稿與挑選結果（只在本分頁有效，關掉就清除）。
 */

export type FavPick =
  | { type: 'template'; id: string }
  | { type: 'person'; name: string; role: 'convenor' | 'host' | 'attendee' }
  | { type: 'vehicle'; plate: string }
  | { type: 'location'; value: string }
  | { type: 'carry'; value: string };

export type FavReturn = 'add' | 'board' | 'board_batch';

const DRAFT_KEY: Record<'add' | 'board', string> = {
  add: 'ops-fav-draft-add',
  board: 'ops-fav-draft-board',
};
const PICK_KEY = 'ops-fav-pick';
const TARGET_DATE_KEY = 'ops-fav-target-date';

export interface StashedDraft {
  item: ScheduleItem;
  title?: string;
}

const recentTakes = new Map<string, { value: unknown; expiresAt: number }>();

function safeSet(key: string, value: unknown) {
  recentTakes.delete(key);
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 無痕模式或空間不足時略過 */
  }
}

function safeTake<T>(key: string): T | null {
  const now = Date.now();
  const cached = recentTakes.get(key);
  if (cached && cached.expiresAt > now) {
    recentTakes.delete(key);
    return cached.value as T;
  }
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    sessionStorage.removeItem(key);
    const parsed = JSON.parse(raw) as T;
    // 相容 React 18 StrictMode 對 useState 初始化函式／useEffect 的同步雙重呼叫
    recentTakes.set(key, { value: parsed, expiresAt: now + 80 });
    if (typeof window !== 'undefined') {
      window.setTimeout(() => recentTakes.delete(key), 90);
    }
    return parsed;
  } catch {
    return null;
  }
}

export function stashDraft(where: 'add' | 'board', draft: StashedDraft): void {
  safeSet(DRAFT_KEY[where], draft);
  if (draft.item?.date) {
    setFavTargetDate(draft.item.date);
  }
}

export function takeDraft(where: 'add' | 'board'): StashedDraft | null {
  return safeTake<StashedDraft>(DRAFT_KEY[where]);
}

export function clearStashedDrafts(): void {
  recentTakes.clear();
  try {
    sessionStorage.removeItem(DRAFT_KEY.add);
    sessionStorage.removeItem(DRAFT_KEY.board);
    sessionStorage.removeItem(TARGET_DATE_KEY);
  } catch {
    /* ignore */
  }
}

export function setFavTargetDate(date: string): void {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    safeSet(TARGET_DATE_KEY, date);
  }
}

export function takeFavTargetDate(): string | null {
  const d = safeTake<string>(TARGET_DATE_KEY);
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

export function setPendingPick(pick: FavPick): void {
  safeSet(PICK_KEY, pick);
}

export function takePendingPick(): FavPick | null {
  return safeTake<FavPick>(PICK_KEY);
}
