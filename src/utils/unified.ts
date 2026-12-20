import { createEmptyManpower } from '../data/defaultSeeds';
import type { ItemKind, ScheduleItem, VehicleEntry, VehicleStatus } from '../types/schedule';
import { minutesToTimeStr, parseTimeToMinutes } from './conflictEngine';

export function hasAnyVehicleData(v: VehicleEntry): boolean {
  return Boolean(
    v.plate?.trim() ||
      v.vehicleType?.trim() ||
      v.purpose?.trim() ||
      v.custodianUnit?.trim() ||
      v.operatingUnit?.trim() ||
      v.commander?.trim() ||
      v.driver?.trim() ||
      v.assemblyPoint?.trim() ||
      v.destination?.trim() ||
      v.note?.trim()
  );
}

/** 推斷派車狀態：不需用車 / 需用車・暫定 / 車號待補 / 需用車・已確認（向下相容未存 vehicleStatus 的舊資料） */
export function vehicleStatusOf(
  item: Pick<ScheduleItem, 'needVehicle' | 'vehicleStatus' | 'vehicleGroups'>
): VehicleStatus {
  if (
    item.vehicleStatus === 'none' ||
    item.vehicleStatus === 'pending' ||
    item.vehicleStatus === 'plate_tbd' ||
    item.vehicleStatus === 'confirmed'
  ) {
    return item.vehicleStatus;
  }
  const hasPlate = (item.vehicleGroups || []).some((g) =>
    (g.vehicles || []).some((v) => Boolean(v.plate?.trim()))
  );
  if (item.needVehicle === false) return 'none';
  if (item.needVehicle === true) return hasPlate ? 'confirmed' : 'pending';
  return hasPlate ? 'confirmed' : 'none';
}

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
  vehicleStatus: VehicleStatus;
  vehicles: VehicleEntry[];
}

/** 貼上匯入時「認不出時間」的標記（存在 diagnosticWarnings，不猜時間） */
export const TIME_CONFIRM_FLAG = '時間待確認';
const RAW_TIME_PREFIX = '原文時間：';

export function isTimeUnconfirmed(
  item: Pick<ScheduleItem, 'isTBD' | 'diagnosticWarnings' | 'customTimeLabel'>
): boolean {
  return Boolean(
    item.isTBD &&
      (item.diagnosticWarnings?.includes(TIME_CONFIRM_FLAG) ||
        /確認|另訂|另定|通知|未確定/.test(item.customTimeLabel || ''))
  );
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

const VALID_HHMM_RE = /^(?:[01]\d|2[0-3])[0-5]\d$/;
const UNDETERMINED_TIME_RE =
  /^(?:(?:上午|早上|中午|下午|傍晚|晚上|晚間|夜間)?\s*(?:時間待定|待定|時間未定|未定|時間待確認|待確認|時間另訂|另訂|時間另定|另定|另行通知|待通知|尚未確定|時間未確定|TBD|tbd))(?:[（(][^）)]{0,30}[)）])?$/;

const PURE_TBD_SYNONYM_RE =
  /^(?:時間待定|待定|時間未定|未定|時間待確認|待確認|時間另訂|另訂|時間另定|另定|另行通知|待通知|尚未確定|時間未確定|TBD|tbd)$/i;

/**
 * 將「待定」「待確認」「時間待定」「時間待確認」「未定」等同義詞統一合併為單一標示「待定」
 * （若有附加原文括號如「待確認（原文：下午）」，統一轉為「待定（原文：下午）」）
 */
export function normalizeUndeterminedTimeLabel(raw: string | undefined | null): string {
  const clean = (raw ?? '').trim().replace(/\s+/g, '');
  if (!clean) return '';
  if (PURE_TBD_SYNONYM_RE.test(clean)) return '待定';
  return clean.replace(
    /時間待定|時間未定|時間待確認|時間另訂|時間另定|時間未確定|尚未確定|待確認|未定|TBD|tbd/g,
    '待定'
  );
}

/** 檢查是否為合法存在的 24 小時制四碼時間（0000～2359，不含 2400 或 2599 等不存在時間） */
export function isValidHhmm(t: string | undefined | null): t is string {
  return typeof t === 'string' && VALID_HHMM_RE.test(t);
}

export type ParsedTimeInput =
  | { status: 'empty'; hhmm: '' }
  | { status: 'valid'; hhmm: string }
  | { status: 'tbd'; hhmm: ''; label: string }
  | { status: 'invalid_format' | 'invalid_range'; hhmm: ''; message: string };

/**
 * 解析手機數字鍵盤輸入（例：0830）、貼上含冒號時間（例：08:30、8:30、全形０８：３０），
 * 或尚未確定的時間標示（統一合併為「待定」，向下相容輸入「待定」「待確認」「未定」等）
 * - 空字串 → empty（保持留空，絕不自動補 0000）
 * - 待定（含舊寫法待確認／未定等）→ tbd（允許直接上表，統一標示為「待定」）
 * - 格式不符或超出 00:00～23:59 → 回傳明確錯誤原因
 */
export function parseTimeInput(raw: string | undefined | null): ParsedTimeInput {
  const original = (raw ?? '').trim();
  if (!original) return { status: 'empty', hhmm: '' };

  if (UNDETERMINED_TIME_RE.test(original)) {
    return {
      status: 'tbd',
      hhmm: '',
      label: normalizeUndeterminedTimeLabel(original) || '待定',
    };
  }

  const normalized = original
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[：]/g, ':')
    .trim();

  if (!normalized) return { status: 'empty', hhmm: '' };

  const colonMatch = normalized.match(/^(\d{1,2}):(\d{2})$/);
  if (colonMatch) {
    const hh = Number(colonMatch[1]);
    const mm = Number(colonMatch[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
      return {
        status: 'invalid_range',
        hhmm: '',
        message: `不存在的時間「${original}」（小時須為 00～23、分鐘須為 00～59）`,
      };
    }
    return { status: 'valid', hhmm: `${String(hh).padStart(2, '0')}${colonMatch[2]}` };
  }

  const fourDigitMatch = normalized.match(/^(\d{2})(\d{2})$/);
  if (fourDigitMatch) {
    const hh = Number(fourDigitMatch[1]);
    const mm = Number(fourDigitMatch[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
      return {
        status: 'invalid_range',
        hhmm: '',
        message: `不存在的時間「${original}」（小時須為 00～23、分鐘須為 00～59）`,
      };
    }
    return { status: 'valid', hhmm: `${fourDigitMatch[1]}${fourDigitMatch[2]}` };
  }

  return {
    status: 'invalid_format',
    hhmm: '',
    message: `時間格式無效「${original}」（請輸入 4 碼如 0830、08:30，或勾選「時間待定」）`,
  };
}

/** "0830" → "08:30"（僅合法 0000～2359 才轉換） */
export function hhmmToInput(t: string): string {
  return isValidHhmm(t) ? `${t.slice(0, 2)}:${t.slice(2)}` : '';
}

/** "08:30" / "0830" → "0830"（僅合法 0000～2359 才回傳，否則空字串） */
export function inputToHhmm(v: string): string {
  const p = parseTimeInput(v);
  return p.status === 'valid' ? p.hhmm : '';
}

export function computeEndTime(start: string, durationMinutes: number | null | undefined): string {
  if (!isValidHhmm(start)) return '';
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
  const rawStart = item.isTBD ? '' : (item.startTime || '').trim();
  const validStart = isValidHhmm(rawStart) ? rawStart : '';

  const rawEnd = typeof item.endTime === 'string' ? item.endTime.trim() : '';
  // 僅當舊版資料從未存過 endTime 欄位（undefined）時才由 durationMinutes 推算；若已明確存為 "" 代表留空，絕不補回原時間
  const legacyInferredEnd =
    typeof item.endTime === 'string'
      ? ''
      : validStart
        ? computeEndTime(validStart, item.durationMinutes)
        : '';
  const candidateEnd = isValidHhmm(rawEnd) ? rawEnd : isValidHhmm(legacyInferredEnd) ? legacyInferredEnd : '';
  const validEnd =
    validStart && candidateEnd
      ? candidateEnd > validStart
        ? candidateEnd
        : ''
      : candidateEnd;

  const sMin = validStart ? parseTimeToMinutes(validStart) : null;
  const eMin = validEnd ? parseTimeToMinutes(validEnd) : null;
  const duration = sMin !== null && eMin !== null && eMin > sMin ? eMin - sMin : null;

  const host = item.host?.rankName?.trim() || '';
  const vehicleStatus = vehicleStatusOf(item);
  const needVehicle = vehicleStatus !== 'none';
  const vehicles = needVehicle
    ? (item.vehicleGroups || [])
        .flatMap((g) => g.vehicles || [])
        .filter((v) =>
          vehicleStatus === 'pending' || vehicleStatus === 'plate_tbd'
            ? hasAnyVehicleData(v)
            : Boolean(v.plate?.trim())
        )
    : [];
  const carry = Array.isArray(item.carryItems)
    ? item.carryItems
    : [...(item.documents || []), ...(item.tools || []), ...(item.uniforms || [])];

  const customStartLabel = normalizeUndeterminedTimeLabel(item.customTimeLabel);
  const customEndLabel = normalizeUndeterminedTimeLabel(item.customEndTimeLabel);
  const rawUnconfirmed = rawTimeOf(item).trim();
  const hasDistinctRaw = Boolean(
    rawUnconfirmed && !PURE_TBD_SYNONYM_RE.test(rawUnconfirmed.replace(/\s+/g, ''))
  );
  const legacyUnconfirmedLabel =
    isTimeUnconfirmed(item) && hasDistinctRaw ? `待定（原文：${rawUnconfirmed}）` : '';
  const startDisplay = validStart || customStartLabel || legacyUnconfirmedLabel;

  const timeLabel =
    validStart && validEnd
      ? `${validStart}-${validEnd}`
      : validStart && customEndLabel
        ? `${validStart}-${customEndLabel}`
        : validStart
          ? validStart
          : startDisplay && validEnd
            ? `${startDisplay}-${validEnd}`
            : validEnd
              ? `至${validEnd}`
              : startDisplay || '待定';

  return {
    kind,
    kindLabel: KIND_META[kind].label,
    timeLabel,
    startTime: validStart,
    endTime: validEnd,
    durationMinutes: duration,
    durationLabel: formatDuration(duration),
    locations: item.locations || [],
    host,
    convenorName: item.convenor?.rankName?.trim() || '',
    convenorPhone: item.convenor?.phone?.trim() || '',
    convenorUnit: item.convenor?.unit?.trim() || '',
    attendees: legacyAttendees(item, host),
    carryItems: carry,
    needVehicle,
    vehicleStatus,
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
  tbd: { label: '時間待定', range: '', min: '', max: '', defaultStart: '' },
};

export const SECTION_ORDER: DaySection[] = ['morning', 'afternoon', 'evening', 'tbd'];

export function sectionOfTime(startTime: string, isTBD: boolean): DaySection {
  if (isTBD || !isValidHhmm(startTime)) return 'tbd';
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
  const aT = a.isTBD || !isValidHhmm(a.startTime) ? '9999' : a.startTime;
  const bT = b.isTBD || !isValidHhmm(b.startTime) ? '9999' : b.startTime;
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
    vehicleStatus: 'none',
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

/** 資料轉為可編輯的統一格式（已清空的時間保持留空，不補回舊時間或 00:00；保留時間待定標示） */
export function normalizeForEdit(item: ScheduleItem): ScheduleItem {
  const u = toUnified(item);
  return {
    ...item,
    kind: u.kind,
    startTime: u.startTime,
    endTime: u.endTime,
    customTimeLabel:
      !u.startTime && item.customTimeLabel?.trim()
        ? normalizeUndeterminedTimeLabel(item.customTimeLabel)
        : undefined,
    customEndTimeLabel:
      !u.endTime && item.customEndTimeLabel?.trim()
        ? normalizeUndeterminedTimeLabel(item.customEndTimeLabel)
        : undefined,
    isTBD: !u.startTime,
    durationMinutes: u.durationMinutes ?? undefined,
    attendees: [...u.attendees],
    carryItems: [...u.carryItems],
    needVehicle: u.needVehicle,
    vehicleStatus: u.vehicleStatus,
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
