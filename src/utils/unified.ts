import { createEmptyManpower } from '../data/defaultSeeds';
import type { ItemKind, ScheduleItem, VehicleEntry } from '../types/schedule';
import { minutesToTimeStr, parseTimeToMinutes } from './conflictEngine';

/**
 * v3 統一欄位格式：
 * 時間、地點、主持長官、承辦人、與會人員、攜帶物品、是否需要派車、持續時間（持續時間只用來推算結束時間，LINE 不輸出）
 */
export interface UnifiedView {
  kind: ItemKind;
  kindLabel: string;
  timeLabel: string;          // 0830-0930 / 時間待定
  startTime: string;
  endTime: string;
  durationMinutes: number | null;
  durationLabel: string;      // 1小時30分 / 未填
  locations: string[];
  host: string;               // 主持長官
  convenorName: string;       // 承辦人
  convenorPhone: string;
  convenorUnit: string;
  attendees: string[];        // 與會人員
  carryItems: string[];       // 攜帶物品
  needVehicle: boolean;
  vehicles: VehicleEntry[];
}

/** 貼上匯入時「認不出時間」的標記（存在 diagnosticWarnings，不猜時間） */
export const TIME_CONFIRM_FLAG = '時間待確認';
const RAW_TIME_PREFIX = '原文時間：';

export function isTimeUnconfirmed(item: Pick<ScheduleItem, 'isTBD' | 'diagnosticWarnings'>): boolean {
  return Boolean(item.isTBD && item.diagnosticWarnings?.includes(TIME_CONFIRM_FLAG));
}

export function rawTimeOf(item: Pick<ScheduleItem, 'diagnosticWarnings'>): string {
  const hit = item.diagnosticWarnings?.find((w) => w.startsWith(RAW_TIME_PREFIX));
  return hit ? hit.slice(RAW_TIME_PREFIX.length) : '';
}

export function buildTimeConfirmWarnings(rawTime: string): string[] {
  return rawTime.trim() ? [TIME_CONFIRM_FLAG, `${RAW_TIME_PREFIX}${rawTime.trim()}`] : [TIME_CONFIRM_FLAG];
}

/** 有了明確時間後，清掉「待確認」相關標記 */
export function clearTimeConfirmWarnings(list: string[] | undefined): string[] {
  return (list || []).filter((w) => w !== TIME_CONFIRM_FLAG && !w.startsWith(RAW_TIME_PREFIX));
}

/** 舊資料的前置報到／律定事項（轉成備註文字） */
export function legacyNoteLines(item: ScheduleItem): string[] {
  const notes: string[] = [];
  for (const pt of item.preTimes || []) {
    const segs = [pt.timeStr, pt.location ? `於「${pt.location}」集合` : '', pt.reportTo ? `向${pt.reportTo}報到` : '', pt.freeText]
      .filter(Boolean)
      .join('，');
    if (segs) notes.push(segs);
  }
  for (const note of item.extraNotes || []) {
    if (note.text?.trim()) notes.push(note.text.trim());
  }
  return notes;
}

/** 取得備註（新欄位優先，沒有則沿用舊資料的律定事項） */
export function remarkOf(item: ScheduleItem): string {
  if (typeof item.remark === 'string') return item.remark.trim();
  return legacyNoteLines(item).join('\n');
}

const MEETING_TITLE_RE = /會議|會報|協調會|講習|座談|簡報|檢討會|說明會|研討/;

export function kindOf(item: Pick<ScheduleItem, 'kind' | 'categoryIcon' | 'title'>): ItemKind {
  if (item.kind) return item.kind;
  if (item.categoryIcon === '📌' || item.categoryIcon === '▪️') return 'meeting';
  if (MEETING_TITLE_RE.test(item.title || '')) return 'meeting';
  return 'task';
}

export const KIND_META: Record<ItemKind, { label: string; icon: '📌' | '📋'; badge: string }> = {
  meeting: { label: '會議', icon: '📌', badge: 'bg-indigo-100 text-indigo-900 ring-indigo-300' },
  task: { label: '行程', icon: '📋', badge: 'bg-emerald-100 text-emerald-900 ring-emerald-300' },
};

/** "0830" → "08:30"（給 <input type="time"> 用） */
export function hhmmToInput(t: string): string {
  return /^\d{4}$/.test(t) ? `${t.slice(0, 2)}:${t.slice(2)}` : '';
}

/** "08:30" → "0830" */
export function inputToHhmm(v: string): string {
  const m = v.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return '';
  return `${m[1].padStart(2, '0')}${m[2]}`;
}

export function computeEndTime(start: string, durationMinutes: number | null | undefined): string {
  const s = parseTimeToMinutes(start);
  if (s === null || !durationMinutes || durationMinutes <= 0) return '';
  const e = s + durationMinutes;
  if (e >= 1440) return '2359';
  return minutesToTimeStr(e);
}

export function formatDuration(mins: number | null | undefined): string {
  if (!mins || mins <= 0) return '';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h && m) return `${h}小時${m}分`;
  if (h) return `${h}小時`;
  return `${m}分鐘`;
}

function legacyDuration(item: ScheduleItem): number | null {
  if (item.durationMinutes && item.durationMinutes > 0) return item.durationMinutes;
  const s = parseTimeToMinutes(item.startTime);
  const e = item.endTime ? parseTimeToMinutes(item.endTime) : null;
  if (s === null || e === null || e <= s) return null;
  return e - s;
}

function legacyAttendees(item: ScheduleItem, host: string): string[] {
  if (Array.isArray(item.attendees)) return item.attendees;
  const out: string[] = [];
  for (const v of item.vips || []) {
    if (v && v !== host) out.push(v);
  }
  const mp = item.manpower;
  if (mp) {
    if (mp.mode === 'quota' && mp.quotaText?.trim()) out.push(mp.quotaText.trim());
    if (mp.mode === 'per_unit') {
      if (mp.quotaText?.trim()) out.push(mp.quotaText.trim());
      for (const [u, n] of Object.entries(mp.unitCounts || {})) {
        if (n > 0) out.push(`${u}${n}員`);
      }
    }
    if (mp.mode === 'named') {
      for (const list of Object.values(mp.namedByUnit || {})) {
        for (const p of list || []) if (p.rankName) out.push(p.rankName);
      }
    }
  }
  for (const gs of item.guardShifts || []) {
    for (const s of gs.slots || []) if (s.person?.trim()) out.push(`${s.period} ${s.person.trim()}`);
  }
  return Array.from(new Set(out));
}

export function toUnified(item: ScheduleItem): UnifiedView {
  const kind = kindOf(item);
  const duration = legacyDuration(item);
  const endTime = item.endTime || computeEndTime(item.startTime, duration);
  const host = item.host?.rankName?.trim() || '';
  const vehicles = (item.vehicleGroups || []).flatMap((g) => g.vehicles || []).filter((v) => v.plate?.trim());
  const carry = Array.isArray(item.carryItems)
    ? item.carryItems
    : [...(item.documents || []), ...(item.tools || []), ...(item.uniforms || [])];

  return {
    kind,
    kindLabel: KIND_META[kind].label,
    timeLabel: isTimeUnconfirmed(item)
      ? `待確認${rawTimeOf(item) ? `（原文：${rawTimeOf(item)}）` : ''}`
      : item.isTBD || !item.startTime
        ? '時間待定'
        : endTime
          ? `${item.startTime}-${endTime}`
          : item.startTime,
    startTime: item.startTime,
    endTime,
    durationMinutes: duration,
    durationLabel: formatDuration(duration),
    locations: item.locations || [],
    host,
    convenorName: item.convenor?.rankName?.trim() || '',
    convenorPhone: item.convenor?.phone?.trim() || '',
    convenorUnit: item.convenor?.unit?.trim() || '',
    attendees: legacyAttendees(item, host),
    carryItems: carry,
    needVehicle: typeof item.needVehicle === 'boolean' ? item.needVehicle : vehicles.length > 0,
    vehicles,
  };
}

/** 依時間把行程分段：上午／下午／晚上／時間待定 */
export type DaySection = 'morning' | 'afternoon' | 'evening' | 'tbd';

export const SECTION_META: Record<
  DaySection,
  { label: string; range: string; min: string; max: string; defaultStart: string }
> = {
  morning: { label: '上午', range: '0000-1159', min: '0000', max: '1159', defaultStart: '0800' },
  afternoon: { label: '下午', range: '1200-1759', min: '1200', max: '1759', defaultStart: '1300' },
  evening: { label: '晚上', range: '1800-2359', min: '1800', max: '2359', defaultStart: '1900' },
  tbd: { label: '時間待定／待確認', range: '', min: '', max: '', defaultStart: '' },
};

export const SECTION_ORDER: DaySection[] = ['morning', 'afternoon', 'evening', 'tbd'];

export function sectionOfTime(startTime: string, isTBD: boolean): DaySection {
  if (isTBD || !/^\d{4}$/.test(startTime)) return 'tbd';
  if (startTime < '1200') return 'morning';
  if (startTime < '1800') return 'afternoon';
  return 'evening';
}

export function sectionOf(item: ScheduleItem): DaySection {
  return sectionOfTime(item.startTime, item.isTBD);
}

/**
 * 嚴格依時間排序（待定置底、同時間依 sortOrder（拖曳調整的先後）、再依建立時間）。
 * 網頁顯示與 LINE／簡訊匯出共用這一個排序，確保順序完全一致。
 */
export function compareItems(a: ScheduleItem, b: ScheduleItem): number {
  const aT = a.isTBD || !/^\d{4}$/.test(a.startTime) ? '9999' : a.startTime;
  const bT = b.isTBD || !/^\d{4}$/.test(b.startTime) ? '9999' : b.startTime;
  if (aT !== bT) return aT.localeCompare(bT);
  if ((a.sortOrder || 0) !== (b.sortOrder || 0)) return (a.sortOrder || 0) - (b.sortOrder || 0);
  if ((a.createdAt || 0) !== (b.createdAt || 0)) return (a.createdAt || 0) - (b.createdAt || 0);
  return a.id.localeCompare(b.id);
}

export function sortByTime(items: ScheduleItem[]): ScheduleItem[] {
  return [...items].sort(compareItems);
}

/** 新增的行程排在同時間既有項目之後 */
export function nextSortOrder(items: ScheduleItem[]): number {
  return items.reduce((m, it) => Math.max(m, it.sortOrder || 0), 0) + 10;
}

export function newItemId(): string {
  return `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 建立空白統一格式行程（直接上表，不設審核） */
export function createBlankUnifiedItem(date: string, kind: ItemKind = 'task'): ScheduleItem {
  const now = Date.now();
  return {
    id: newItemId(),
    date,
    reviewStatus: 'approved',
    isEnabled: true,
    isRoutineBase: false,
    source: 'submit_page',
    categoryIcon: KIND_META[kind].icon,
    kind,
    // 表單預設全部留空（不帶入任何以前填過的內容）
    startTime: '',
    endTime: '',
    durationMinutes: undefined,
    isTBD: false,
    sortOrder: 0,
    title: '',
    routeMode: 'venue',
    locations: [],
    preTimes: [],
    vips: [],
    host: undefined,
    convenor: undefined,
    attendees: [],
    carryItems: [],
    needVehicle: false,
    manpower: createEmptyManpower(),
    guardShifts: [],
    vehicleGroups: [],
    documents: [],
    tools: [],
    uniforms: [],
    extraNotes: [],
    attachmentImages: [],
    remark: '',
    createdAt: now,
    updatedAt: now,
  };
}

/** 舊資料轉為可編輯的統一格式（帶入推導值，保留原欄位） */
export function normalizeForEdit(item: ScheduleItem): ScheduleItem {
  const u = toUnified(item);
  return {
    ...item,
    kind: u.kind,
    durationMinutes: u.durationMinutes ?? undefined,
    endTime: u.endTime,
    attendees: [...u.attendees],
    carryItems: [...u.carryItems],
    needVehicle: u.needVehicle,
    remark: remarkOf(item),
  };
}

/** 切割使用者輸入的多筆文字（、，, 換行） */
export function splitMulti(text: string): string[] {
  return text
    .split(/[、，,;；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
