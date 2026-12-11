import type { ScheduleItem } from '../types/schedule';

/**
 * 「＋常用」橋接：表單 → 常用儲存 → 帶回表單
 * 用 sessionStorage 暫存表單草稿與挑選結果（只在本分頁有效，關掉就清除）。
 */

export type FavPick =
  | { type: 'template'; id: string }
  | { type: 'person'; name: string; role: 'convenor' | 'host' | 'attendee' }
  | { type: 'vehicle'; plate: string }
  | { type: 'location'; value: string }
  | { type: 'carry'; value: string };

export type FavReturn = 'add' | 'board';

const DRAFT_KEY: Record<FavReturn, string> = {
  add: 'ops-fav-draft-add',
  board: 'ops-fav-draft-board',
};
const PICK_KEY = 'ops-fav-pick';

export interface StashedDraft {
  item: ScheduleItem;
  title?: string;
}

function safeSet(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 無痕模式或空間不足時略過 */
  }
}

function safeTake<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    sessionStorage.removeItem(key);
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function stashDraft(where: FavReturn, draft: StashedDraft): void {
  safeSet(DRAFT_KEY[where], draft);
}

export function takeDraft(where: FavReturn): StashedDraft | null {
  return safeTake<StashedDraft>(DRAFT_KEY[where]);
}

export function setPendingPick(pick: FavPick): void {
  safeSet(PICK_KEY, pick);
}

export function takePendingPick(): FavPick | null {
  return safeTake<FavPick>(PICK_KEY);
}
