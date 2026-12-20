import dayjs from 'dayjs';
import type { ItemKind, ScheduleItem, VehicleEntry } from '../types/schedule';
import {
  buildTimeConfirmWarnings,
  compareItems,
  computeEndTime,
  createBlankUnifiedItem,
  kindOf,
  KIND_META,
  splitMulti,
} from './unified';

/**
 * 📋 貼上既有訊息 → 自動拆成多筆會議／行程
 *
 * 原則：
 * 1. 能明確認出的時間才採用（0830、08:30、下午2點、14點30分、0830-0930）。
 * 2. 認不出、或沒有上下午的「8點」這類模糊寫法 → 一律標「待確認」，不猜。
 * 3. 依「日期 → 開始時間 → 原文先後」排序，與網頁、LINE／簡訊輸出同一套規則。
 */

export interface ParsedEntry {
  key: string;
  order: number;              // 在原文中的先後
  date: string;               // YYYY-MM-DD
  dateFromText: boolean;      // 日期是否由原文明確寫出
  kind: ItemKind;
  kindExplicit: boolean;      // 原文有【會議】【行程】等明確標記
  title: string;
  startTime: string;
  endTime: string;
  timeOk: boolean;            // false → 待確認（或原文明寫時間待定）
  explicitTbd: boolean;       // 原文明寫「時間待定」
  customTimeLabel?: string;   // 原文明確寫出的「待定」或「待確認」標示
  rawTime: string;            // 原文中的時間字樣（認不出時保留給使用者看）
  durationMinutes?: number;
  locations: string[];
  routeMode: 'venue' | 'route';
  host: string;
  convenorName: string;
  convenorUnit: string;
  convenorPhone: string;
  attendees: string[];
  carryItems: string[];
  needVehicle: boolean | null;
  plateTbd: boolean;
  vehicles: VehicleEntry[];
  remarkLines: string[];
  raw: string[];
}

export interface PasteParseResult {
  entries: ParsedEntry[];     // 已排序
  ignoredLines: string[];
}

// ───────────────────────── 正規化 ─────────────────────────
const FULLWIDTH_DIGIT_RE = /[０-９]/g;
function normalizeLine(s: string): string {
  return s
    .replace(FULLWIDTH_DIGIT_RE, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .replace(/\t/g, ' ')
    .trimEnd();
}

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu;
function stripEmoji(s: string): string {
  return s.replace(EMOJI_RE, '').trim();
}

const EMPTY_VALUES = new Set(['', '無', '无', '待確認', '待确认', '未填', '（無）', '(無)', '-', '—', '－', '免', 'N/A', 'n/a']);
function cleanValue(s: string): string {
  const v = s.trim().replace(/^[：:]\s*/, '').trim();
  return EMPTY_VALUES.has(v) ? '' : v;
}

// ───────────────────────── 日期 ─────────────────────────
const DATE_RE =
  /(?<!\d)(?:(\d{2,4})\s*(?:[/年]|[-.])\s*)?(\d{1,2})(?:\s*[/月]\s*|[-.])(\d{1,2})(?!\d|\s*(?:小時|小时|hr|分|點|点|時|时|[:：]))\s*[日號号]?/;

const pad2 = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => dayjs(`${y}-${pad2(m)}-${pad2(d)}`);

function toYear(raw: string | undefined, month: number, day: number, baseDate: string): number {
  if (raw) {
    const n = Number(raw);
    if (raw.length === 4) return n;
    if (raw.length === 3) return n + 1911; // 民國年
    return 2000 + n;
  }
  // 沒寫年份：取離基準日最近的那一年
  const base = dayjs(baseDate);
  const candidates = [base.year() - 1, base.year(), base.year() + 1].map((y) => ymd(y, month, day));
  candidates.sort((a, b) => Math.abs(a.diff(base, 'day')) - Math.abs(b.diff(base, 'day')));
  return candidates[0].year();
}

function matchDate(text: string, baseDate: string): { date: string; index: number; length: number } | null {
  const m = text.match(DATE_RE);
  if (!m || m.index === undefined) return null;
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // 避免把「0830-0930」這類時間誤判成日期：月日兩段都必須 ≤ 2 碼（regex 已保證），且不能緊接時間字樣
  const year = toYear(m[1], month, day, baseDate);
  const d = ymd(year, month, day);
  if (!d.isValid() || d.date() !== day) return null;
  return { date: d.format('YYYY-MM-DD'), index: m.index, length: m[0].length };
}

const WEEKDAY_RE = /[（(]\s*(?:週|周|星期)?[一二三四五六日天]\s*[）)]|(?:週|周|星期)[一二三四五六日天]/g;
const RELATIVE_DAY: Record<string, number> = { 今日: 0, 今天: 0, 明日: 1, 明天: 1, 後天: 2, 后天: 2 };

/** 整行主要是日期（例：12/11（五）、🌟2026/12/11（五）工管表、明日行程） */
function detectDateHeader(line: string, baseDate: string, today: string): string | null {
  const plain = stripEmoji(line);
  const m = matchDate(plain, baseDate);
  if (m) {
    const rest = (plain.slice(0, m.index) + plain.slice(m.index + m.length))
      .replace(WEEKDAY_RE, '')
      .replace(/工管表|行程表?|預定|預劃|規劃|安排|彙整|綜整|如下|[：:，,。\s【】[\]（）()~～-]/g, '');
    if (rest.length <= 4) return m.date;
    return null;
  }
  const rel = plain.replace(/[：:\s，,。！!]/g, '').match(/^(今日|今天|明日|明天|後天|后天)(?:行程|工管表|行程表|預定)?(?:如下)?$/);
  if (rel) return dayjs(today).add(RELATIVE_DAY[rel[1]], 'day').format('YYYY-MM-DD');
  return null;
}

// ───────────────────────── 時間 ─────────────────────────
interface TimeHit {
  minutes: number | null;     // null → 有時間字樣但不明確
  index: number;
  length: number;
  raw: string;
}

const PERIOD_WORDS = '上午|早上|清晨|凌晨|中午|下午|晚上|晚間|夜間|傍晚';
// 1) 下午2點30分 / 14點 / 8點半   2) 08:30 / 下午2:30   3) 0830
const TIME_TOKEN_SRC = `(?:(${PERIOD_WORDS})\\s*)?(?:(\\d{1,2})\\s*[點点時时](?:\\s*(半|\\d{1,2})\\s*分?)?|(\\d{1,2})\\s*[:：]\\s*(\\d{2})|(?<!\\d)(\\d{4})(?!\\d|[/.年]\\d|[\\-－]\\d{3}(?!\\d)))`;

function applyPeriod(period: string | undefined, h: number): number | null {
  if (!period) return h;
  if (/上午|早上|清晨/.test(period)) return h === 12 ? 0 : h;
  if (/凌晨/.test(period)) return h === 12 ? 0 : h;
  if (/中午/.test(period)) return h === 12 ? 12 : h < 3 ? h + 12 : h;
  // 下午、晚上、夜間、傍晚
  return h < 12 ? h + 12 : h;
}

function tokenToMinutes(m: RegExpExecArray): number | null {
  const period = m[1];
  if (m[2] !== undefined) {
    // X點 寫法
    let h = Number(m[2]);
    const min = m[3] === '半' ? 30 : m[3] ? Number(m[3]) : 0;
    if (h > 24 || min > 59) return null;
    if (!period && h <= 12) return null; // 「8點」沒寫上午／下午 → 不猜
    const hh = applyPeriod(period, h);
    if (hh === null) return null;
    h = hh === 24 ? 0 : hh;
    return h * 60 + min;
  }
  if (m[4] !== undefined) {
    let h = Number(m[4]);
    const min = Number(m[5]);
    if (h > 23 || min > 59) return null;
    const hh = applyPeriod(period, h);
    if (hh === null) return null;
    h = hh;
    return h * 60 + min;
  }
  if (m[6] !== undefined) {
    const h = Number(m[6].slice(0, 2));
    const min = Number(m[6].slice(2));
    if (h > 24 || min > 59) return null;
    if (h === 24 && min > 0) return null;
    const hh = applyPeriod(period, h);
    if (hh === null) return null;
    return (hh % 24) * 60 + min;
  }
  return null;
}

function findTimeTokens(text: string): TimeHit[] {
  const re = new RegExp(TIME_TOKEN_SRC, 'g');
  const hits: TimeHit[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    hits.push({ minutes: tokenToMinutes(m), index: m.index, length: m[0].length, raw: m[0].trim() });
    if (m[0].length === 0) re.lastIndex += 1;
  }
  return hits;
}

const RANGE_SEP_RE = /^\s*(?:-|－|—|–|~|～|〜|至|到)\s*$/;
const FUZZY_TIME_RE = new RegExp(`(${PERIOD_WORDS}|全天|整天|全日|半天|待定|另訂|另定|另行通知|晚點|稍後|上班時間|下班後|午休|早餐後|午餐後|晚餐後)`);

function toHhmm(mins: number): string {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}`;
}

interface TimeParse {
  start: string;
  end: string;
  ok: boolean;
  raw: string;
  consumed: { index: number; length: number } | null;
}

/** 從一段文字取出時間（或時間區間）。只採用明確寫法；其餘回傳 ok=false 並保留原文字樣 */
function parseTimeText(text: string): TimeParse {
  const hits = findTimeTokens(text);
  if (hits.length === 0) {
    const fuzzy = text.match(FUZZY_TIME_RE);
    return { start: '', end: '', ok: false, raw: fuzzy ? fuzzy[0] : '', consumed: null };
  }
  const first = hits[0];
  if (first.minutes === null) {
    return { start: '', end: '', ok: false, raw: first.raw, consumed: { index: first.index, length: first.length } };
  }
  let end = '';
  let consumedLen = first.length;
  const second = hits[1];
  if (second) {
    const between = text.slice(first.index + first.length, second.index);
    if (RANGE_SEP_RE.test(between)) {
      consumedLen = second.index + second.length - first.index;
      if (second.minutes !== null) {
        let endMin = second.minutes;
        // 「下午2點-4點」：前段有上下午、後段沒寫 → 沿用前段的上下午（同一句話內的明確語意，非猜測）
        const periodOfFirst = text.slice(first.index, first.index + first.length).match(new RegExp(PERIOD_WORDS));
        if (endMin < first.minutes && periodOfFirst && endMin + 720 > first.minutes && endMin < 720) endMin += 720;
        end = toHhmm(endMin);
      } else {
        const periodOfFirst = text.slice(first.index, first.index + first.length).match(new RegExp(PERIOD_WORDS));
        const bare = second.raw.match(/^(\d{1,2})\s*[點点時时](?:\s*(半|\d{1,2})\s*分?)?$/);
        if (periodOfFirst && bare) {
          const h = applyPeriod(periodOfFirst[0], Number(bare[1]));
          const mm = bare[2] === '半' ? 30 : bare[2] ? Number(bare[2]) : 0;
          if (h !== null && h < 24 && mm < 60) end = toHhmm(h * 60 + mm);
        }
      }
    }
  }
  return {
    start: toHhmm(first.minutes),
    end,
    ok: true,
    raw: text.slice(first.index, first.index + consumedLen).trim(),
    consumed: { index: first.index, length: consumedLen },
  };
}

// ───────────────────────── 時長 ─────────────────────────
function parseDuration(text: string): number | undefined {
  const t = text.replace(/\s/g, '');
  if (/^半(小時|小时|hr|h)$/i.test(t)) return 30;
  let total = 0;
  let matched = false;
  const h = t.match(/(\d+(?:\.\d+)?)(?:個)?(?:小時|小时|hr|hrs|h|H)/);
  if (h) {
    total += Math.round(parseFloat(h[1]) * 60);
    matched = true;
  }
  const m = t.match(/(\d+)(?:分鐘|分钟|分|min|mins|m)(?![a-z])/i);
  if (m) {
    total += Number(m[1]);
    matched = true;
  }
  if (/小時半|小时半/.test(t)) total += 30;
  return matched && total > 0 ? total : undefined;
}

// ───────────────────────── 欄位標籤 ─────────────────────────
type FieldKey =
  | 'time'
  | 'location'
  | 'host'
  | 'convenor'
  | 'attendees'
  | 'carry'
  | 'vehicle'
  | 'duration'
  | 'remark'
  | 'title'
  | 'kind'
  | 'date';

const LABELS: { key: FieldKey; words: string[] }[] = [
  { key: 'time', words: ['起訖時間', '起迄時間', '時間', '時段'] },
  { key: 'date', words: ['日期'] },
  { key: 'location', words: ['集合地點', '行車路線', '地點', '地址', '場地', '位置', '路線'] },
  { key: 'host', words: ['主持長官', '主持人', '督導長官', '主持', '主席'] },
  { key: 'convenor', words: ['承辦人', '聯絡人', '負責人', '召集人', '承辦', '主責', '窗口'] },
  { key: 'attendees', words: ['與會人員', '參加人員', '出席人員', '參與人員', '出席長官', '與會', '參加', '出席', '人員'] },
  { key: 'carry', words: ['攜帶物品', '攜帶資料', '攜帶裝備', '準備物品', '攜行', '攜帶'] },
  { key: 'vehicle', words: ['是否需要派車', '是否派車', '派車', '車輛', '用車'] },
  { key: 'duration', words: ['持續時間', '所需時間', '預計時間', '時長', '歷時'] },
  { key: 'remark', words: ['注意事項', '備註', '附註', '說明'] },
  { key: 'title', words: ['會議名稱', '行程名稱', '名稱', '事由', '主題', '任務'] },
  { key: 'kind', words: ['類型', '類別'] },
];

const LABEL_LOOKUP = new Map<string, FieldKey>();
for (const g of LABELS) for (const w of g.words) LABEL_LOOKUP.set(w, g.key);
const LABEL_WORDS = Array.from(LABEL_LOOKUP.keys()).sort((a, b) => b.length - a.length);
// 「持續時間」比「時間」長，排序後優先比對
const LABEL_RE = new RegExp(`(?:^|[\\s｜|，,；;、]|[\\p{Extended_Pictographic}\\u{FE0F}])(${LABEL_WORDS.join('|')})\\s*[：:]`, 'gu');

interface Segment {
  key: FieldKey | null;
  value: string;
}

function splitSegments(line: string): Segment[] {
  const out: Segment[] = [];
  const re = new RegExp(LABEL_RE.source, LABEL_RE.flags);
  const marks: { key: FieldKey; start: number; valueStart: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const word = m[1];
    const wordStart = m.index + m[0].indexOf(word);
    marks.push({ key: LABEL_LOOKUP.get(word)!, start: wordStart, valueStart: m.index + m[0].length });
  }
  if (marks.length === 0) return [{ key: null, value: line }];
  if (marks[0].start > 0) out.push({ key: null, value: line.slice(0, marks[0].start) });
  marks.forEach((mk, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].start : line.length;
    out.push({ key: mk.key, value: line.slice(mk.valueStart, end).replace(/[｜|，,；;\s]+$/, '') });
  });
  return out
    .map((s) => ({ ...s, value: stripEmoji(s.value).replace(/^[｜|，,；;、\s]+|[｜|，,；;、\s]+$/g, '') }))
    .filter((s) => s.key !== null || s.value);
}

// ───────────────────────── 行首判斷 ─────────────────────────
const NUMBERING_RE =
  /^\s*(?:[\p{Extended_Pictographic}\u{FE0F}\s]*)(?:(\d{1,2})\s*[.、．)）](?!\d)|[（(]\s*(\d{1,2})\s*[)）]|([一二三四五六七八九十]{1,3})\s*[、.．]|([①-⑳]))\s*/u;
const BULLET_RE = /^\s*(?:[-•●◆◇■□▪▫★☆✅✔︎➤➢►▶]|[\u{1F539}\u{1F538}\u{25AA}\u{25AB}\u{2B50}][\u{FE0F}]?)\s*/u;

const SKIP_LINE_RE =
  /^(?:共\s*\d+\s*項|最後審核人[：:]|核定後有異動|━+|─+|—+|={3,}|-{3,}|\*{3,})|^━━.*━━$|^[-=]{2,}.*[-=]{2,}$/;
const ROSTER_RE = /^(?:留職編組|防衛部戰情中心|留守主官|值日官|戰情中心高勤官|高勤官|指管長)\s*[：:]?/;
const KIND_TAG_RE = /[【[]\s*(會議|行程|任務|活動)\s*[】\]]/;

function startsWithTime(text: string): boolean {
  const t = stripEmoji(text);
  const hits = findTimeTokens(t);
  return hits.length > 0 && hits[0].index === 0;
}

// ───────────────────────── 主流程 ─────────────────────────
interface Draft {
  entry: ParsedEntry;
  timeSource: 'label' | 'header' | null;
}

function emptyEntry(order: number, date: string, dateFromText: boolean): ParsedEntry {
  return {
    key: `p-${order}-${Math.random().toString(36).slice(2, 7)}`,
    order,
    date,
    dateFromText,
    kind: 'task',
    kindExplicit: false,
    title: '',
    startTime: '',
    endTime: '',
    timeOk: false,
    explicitTbd: false,
    rawTime: '',
    locations: [],
    routeMode: 'venue',
    host: '',
    convenorName: '',
    convenorUnit: '',
    convenorPhone: '',
    attendees: [],
    carryItems: [],
    needVehicle: null,
    plateTbd: false,
    vehicles: [],
    remarkLines: [],
    raw: [],
  };
}

/** 解析時參考的下拉選項（來自「常用儲存 → 下拉選項」；不內建任何單位或營區） */
export interface PasteParseOptions {
  units?: string[];
  camps?: string[];
}
let optUnits: string[] = [];
let optCamps: string[] = [];
function escapeRe(x: string): string {
  return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/** 「營區－位置」：已設定的營區可用各種分隔符；未設定的一律以全形「－」判斷 */
function matchCampPrefix(p: string): { prefix: string; spot: string } | null {
  const camps = optCamps.filter(Boolean).sort((a, b) => b.length - a.length);
  if (camps.length) {
    const m = p.match(new RegExp(`^(${camps.map(escapeRe).join('|')})\\s*[－\\-—:：]\\s*(.+)$`));
    if (m) return { prefix: m[1], spot: m[2].trim() };
  }
  const g = p.match(/^(.{1,12}?)\s*－\s*(.+)$/);
  return g ? { prefix: g[1].trim(), spot: g[2].trim() } : null;
}
function parseLocations(text: string): { list: string[]; route: boolean } {
  const route = /➡️|➡|→|⇒|>/.test(text);
  const parts = text
    .split(route ? /\s*(?:➡️|➡|→|⇒|>)\s*/ : /[、，,；;]/)
    .map((s) => stripEmoji(s).trim())
    .filter((s) => s && !EMPTY_VALUES.has(s));
  // 反向還原「同營區省略前綴」：甲營區－A、B → 甲營區－A、甲營區－B
  let lastPrefix = '';
  const list = parts.map((p) => {
    const m = matchCampPrefix(p);
    if (m) {
      lastPrefix = m.prefix;
      return `${m.prefix}－${m.spot}`;
    }
    return lastPrefix ? `${lastPrefix}－${p}` : p;
  });
  return { list, route: route && list.length >= 2 };
}

const PHONE_RE = /(?:📞\s*)?((?:0\d{1,3}[-\s]?\d{3,4}[-\s]?\d{3,4})|(?:\d{3,4}-\d{3,4})|(?:軍線\s*\d{4,6}))/;
function parsePerson(text: string): { name: string; unit: string; phone: string } {
  let t = text.trim();
  let phone = '';
  const pm = t.match(PHONE_RE);
  if (pm) {
    phone = pm[1].trim();
    t = t.replace(pm[0], '');
  }
  t = t.replace(/[（(]\s*[）)]/g, '').replace(/[（(]\s*$/, '').trim();
  let unit = '';
  for (const u of [...optUnits].filter(Boolean).sort((x, y) => y.length - x.length)) {
    if (t.startsWith(`${u} `) || t.startsWith(`${u}　`) || (t.startsWith(u) && t.length > u.length + 1)) {
      unit = u;
      t = t.slice(u.length).trim();
      break;
    }
  }
  if (!unit) {
    const spaceSplit = t.match(/^([^\s📞（(]{2,10})[\s　]+([^\s📞（(]{2,14})$/);
    if (spaceSplit) {
      unit = spaceSplit[1];
      t = spaceSplit[2];
    }
  }
  return { name: cleanValue(t), unit, phone };
}

const PLATE_RE = /(軍\s*\d{1,2}\s*[-－]\s*\d{4,5}|[A-Z]{2,3}\s*[-－]\s*\d{3,4}|\d{3,4}\s*[-－]\s*[A-Z]{2,3})/i;
function parseVehicleLine(text: string, idSeed: number): VehicleEntry | null {
  const pm = text.match(PLATE_RE);
  if (!pm) return null;
  const plate = pm[1].replace(/\s/g, '').replace('－', '-').toUpperCase();
  // 管理單位：舊格式「X保管」，或新格式「車號｜單位｜車長：…」的第二段
  let unit = text.match(/([\p{Script=Han}\w]{2,8}?)保管/u)?.[1] || '';
  if (!unit) {
    const segs = text.split(/[｜|]/).map((x) => x.trim());
    const second = segs[1] || '';
    if (second && !/車長|駕駛|集結|前往/.test(second) && second.length <= 12) unit = second;
  }
  const cmd = text.match(/車長[：:\s]*([^｜|，,、]+)/)?.[1]?.trim() || '';
  const drv = text.match(/駕駛[：:\s]*([^｜|，,、]+)/)?.[1]?.trim() || '';
  // 車型：我們輸出的「車號（車型）」
  const after = text.slice((pm.index ?? 0) + pm[0].length);
  const vehicleType = after.match(/^\s*[（(]([^）)]{1,12})[）)]/)?.[1]?.trim() || '';
  return {
    id: `veh-p${idSeed}-${Math.random().toString(36).slice(2, 6)}`,
    icon: /🚛|大車|卡車|3\.5T|大貨/.test(text) ? '🚛' : '🚗',
    plate,
    purpose: '',
    custodianUnit: unit,
    operatingUnit: unit,
    commander: cmd.replace(/\s*(?:\(.*\)|（.*）)\s*$/, '').trim(),
    driver: drv.replace(/\s*(?:\(.*\)|（.*）)\s*$/, '').trim(),
    ...(vehicleType ? { vehicleType } : {}),
  };
}

function applySegment(d: Draft, seg: Segment, baseDate: string) {
  const e = d.entry;
  const v = seg.value;
  switch (seg.key) {
    case 'time': {
      const dm = matchDate(v, baseDate);
      let rest = v;
      if (dm) {
        e.date = dm.date;
        e.dateFromText = true;
        rest = v.slice(0, dm.index) + v.slice(dm.index + dm.length);
      }
      const tp = parseTimeText(rest);
      const explicitLabelMatch = !tp.ok
        ? rest.trim().match(/^(時間待定|待定|時間未定|未定|時間待確認|待確認)$/)
        : null;
      if (explicitLabelMatch) {
        e.startTime = '';
        e.endTime = '';
        e.timeOk = false;
        e.explicitTbd = true;
        e.customTimeLabel = '待定';
        e.rawTime = '';
        d.timeSource = 'label';
        break;
      }
      e.startTime = tp.ok ? tp.start : '';
      e.endTime = tp.ok ? tp.end : '';
      e.timeOk = tp.ok;
      e.rawTime = tp.ok ? '' : cleanValue(rest) ? rest.trim() : tp.raw;
      d.timeSource = 'label';
      break;
    }
    case 'date': {
      const dm = matchDate(v, baseDate);
      if (dm) {
        e.date = dm.date;
        e.dateFromText = true;
      }
      break;
    }
    case 'location': {
      const { list, route } = parseLocations(v);
      e.locations.push(...list.filter((l) => !e.locations.includes(l)));
      if (route) e.routeMode = 'route';
      break;
    }
    case 'host':
      e.host = cleanValue(v);
      break;
    case 'convenor': {
      const p = parsePerson(v);
      e.convenorName = p.name;
      e.convenorUnit = p.unit;
      e.convenorPhone = p.phone;
      break;
    }
    case 'attendees':
      if (cleanValue(v)) e.attendees.push(...splitMulti(v).filter((x) => !e.attendees.includes(x)));
      break;
    case 'carry':
      if (cleanValue(v)) e.carryItems.push(...splitMulti(v).filter((x) => !e.carryItems.includes(x)));
      break;
    case 'vehicle': {
      const t = v.replace(/\s/g, '');
      if (/^(不需要|不用|否|無|免|不派|不需)/.test(t)) {
        e.needVehicle = false;
        e.plateTbd = false;
      } else if (t) {
        e.needVehicle = true;
        if (/車號待補/.test(t)) e.plateTbd = true;
      }
      const veh = parseVehicleLine(v, e.order);
      if (veh) e.vehicles.push(veh);
      break;
    }
    case 'duration': {
      const mins = parseDuration(v);
      if (mins) e.durationMinutes = mins;
      else if (cleanValue(v)) e.remarkLines.push(`持續時間：${v.trim()}`);
      break;
    }
    case 'remark':
      if (cleanValue(v)) e.remarkLines.push(v.trim());
      break;
    case 'title':
      if (cleanValue(v)) e.title = v.trim();
      break;
    case 'kind':
      if (/會議|會報/.test(v)) e.kind = 'meeting';
      else if (v.trim()) e.kind = 'task';
      if (v.trim()) e.kindExplicit = true;
      break;
    default:
      break;
  }
}

/** 處理「標題行」：取出編號、類型、日期、時間、行內 📍地點，其餘當作名稱 */
function applyHeaderText(d: Draft, text: string, baseDate: string) {
  const e = d.entry;
  let t = text;
  const kindTag = t.match(KIND_TAG_RE);
  if (kindTag) {
    e.kind = kindTag[1] === '會議' ? 'meeting' : 'task';
    e.kindExplicit = true;
    t = t.replace(kindTag[0], ' ');
  }
  if (!e.kindExplicit && /📌/.test(t)) {
    e.kind = 'meeting';
    e.kindExplicit = true;
  } else if (!e.kindExplicit && /📋/.test(t)) {
    e.kind = 'task';
    e.kindExplicit = true;
  }
  // 行內 📍地點（例：📋1310-1710 運送物資📍某某市火車站）
  const locIdx = t.indexOf('📍');
  if (locIdx >= 0) {
    const locRaw = t.slice(locIdx + '📍'.length).replace(/^地點[：:]\s*/, '').trim();
    t = t.slice(0, locIdx);
    if (locRaw) applySegment(d, { key: 'location', value: locRaw }, baseDate);
  }
  t = stripEmoji(t);
  const dm = matchDate(t, baseDate);
  if (dm) {
    e.date = dm.date;
    e.dateFromText = true;
    t = (t.slice(0, dm.index) + t.slice(dm.index + dm.length)).replace(WEEKDAY_RE, ' ');
  }
  if (d.timeSource !== 'label') {
    const tbdMatch = t.trim().match(/^(?:時間待定|待定|時間未定|未定|時間待確認|待確認)(?:\s+|$)/);
    if (tbdMatch) {
      e.startTime = '';
      e.endTime = '';
      e.timeOk = false;
      e.explicitTbd = true;
      e.customTimeLabel = '待定';
      e.rawTime = '';
      d.timeSource = 'header';
      t = t.trim().slice(tbdMatch[0].length);
    } else {
      const tp = parseTimeText(t);
      if (tp.ok || tp.raw) {
        e.startTime = tp.ok ? tp.start : '';
        e.endTime = tp.ok ? tp.end : '';
        e.timeOk = tp.ok;
        e.rawTime = tp.ok ? '' : tp.raw;
        d.timeSource = 'header';
      }
      if (tp.consumed) {
        t = t.slice(0, tp.consumed.index) + ' ' + t.slice(tp.consumed.index + tp.consumed.length);
      }
      // 若原文標題重複了兩次相同時間（例：「0630-0700 0630-0700 部隊用餐」），一併清除重複前綴
      if (tp.ok && e.startTime) {
        while (true) {
          const dup = parseTimeText(t.trim());
          if (
            dup.ok &&
            dup.consumed &&
            dup.consumed.index === 0 &&
            dup.start === e.startTime &&
            (!dup.end || !e.endTime || dup.end === e.endTime)
          ) {
            t = t.trim().slice(dup.consumed.length);
          } else {
            break;
          }
        }
      }
    }
  }
  const title = t
    .replace(/^[\s:：,，、.。\-－~～]+|[\s:：,，、.。]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (title && !e.title) e.title = title;
  else if (title) e.remarkLines.push(title);
}

export function parsePastedSchedule(
  text: string,
  defaultDate: string,
  today = dayjs().format('YYYY-MM-DD'),
  options: PasteParseOptions = {}
): PasteParseResult {
  optUnits = options.units || [];
  optCamps = options.camps || [];
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n').map(normalizeLine);
  const ignoredLines: string[] = [];

  // 是否為「編號清單」格式：有 2 行以上編號開頭 → 只有編號行才開新的一筆
  const numberedCount = rawLines.filter((l) => NUMBERING_RE.test(l) && !SKIP_LINE_RE.test(stripEmoji(l))).length;
  const numberedMode = numberedCount >= 2;

  const drafts: Draft[] = [];
  let current: Draft | null = null;
  let currentDate = defaultDate;
  let currentDateFromText = false;
  let inRoster = false;
  let order = 0;

  const startNew = (): Draft => {
    order += 1;
    const d: Draft = { entry: emptyEntry(order, currentDate, currentDateFromText), timeSource: null };
    drafts.push(d);
    current = d;
    return d;
  };

  let prevVehicleLine = false;
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    const wasVehicleLine = prevVehicleLine;
    prevVehicleLine = false;
    const plain = stripEmoji(trimmed);

    // 日期標題行
    const headerDate = detectDateHeader(trimmed, currentDate, today);
    if (headerDate) {
      currentDate = headerDate;
      currentDateFromText = true;
      current = null;
      inRoster = false;
      continue;
    }
    // 分隔線、統計列
    if (!plain || SKIP_LINE_RE.test(plain) || /^(上午|下午|晚上|時間待定|時間待定／待確認)$/.test(plain)) {
      continue;
    }
    // 留職編組等頁尾
    if (ROSTER_RE.test(plain)) {
      inRoster = true;
      current = null;
      ignoredLines.push(trimmed);
      continue;
    }
    if (inRoster && !NUMBERING_RE.test(trimmed) && !startsWithTime(trimmed)) {
      ignoredLines.push(trimmed);
      continue;
    }
    inRoster = false;

    // 我們自己的派車續行「　　🚩集合點：A ➡️ B」（舊格式「集結上車：A ➡️ 前往：B」也可）→ 歸到上一台車
    const lastVehDraft = current && (current as Draft).entry.vehicles.length ? (current as Draft) : null;
    if (
      lastVehDraft &&
      (/^(集合點|集結上車|前往)[：:]/.test(plain) || (wasVehicleLine && /^[\s　]*(?:➡️|➡|→)/u.test(trimmed)))
    ) {
      const vs = lastVehDraft.entry.vehicles;
      const last = vs[vs.length - 1];
      const t = trimmed.replace(/^[\s　]*(?:🚩|🚏)?\s*/u, '');
      const m = t.match(/^(?:集合點|集結上車)[：:]\s*(.+?)(?:\s*(?:➡️|➡|→)\s*(?:前往[：:])?\s*(.+))?$/u);
      if (m) {
        if (m[1]?.trim()) last.assemblyPoint = m[1].trim();
        if (m[2]?.trim()) last.destination = m[2].trim();
      } else {
        const dm = t.match(/^(?:(?:➡️|➡|→)\s*)?(?:前往[：:])?\s*(.+)$/u);
        if (dm?.[1]?.trim()) last.destination = dm[1].trim();
      }
      lastVehDraft.entry.raw.push(trimmed);
      continue;
    }

    // 我們自己的派車明細行（新格式「- AB-1234｜…」或舊格式「▫️🚗AB-1234｜…」）
    if (
      current &&
      (/^(?:[\u25AB\u25AA\uFE0F\s])*[🚗🚛]/u.test(trimmed) ||
        (/^[\s\u3000]*[-•・\u25AB\u25AA]\uFE0F?\s*/u.test(line) && (current as Draft).entry.needVehicle)) &&
      PLATE_RE.test(trimmed)
    ) {
      const veh = parseVehicleLine(trimmed, (current as Draft).entry.order);
      if (veh) {
        prevVehicleLine = true;
        (current as Draft).entry.vehicles.push(veh);
        (current as Draft).entry.needVehicle = true;
        (current as Draft).entry.raw.push(trimmed);
        continue;
      }
    }

    // 我們自己的備註行「📝1231」（省略「備註：」時也要歸屬上一筆）
    if (current && /^📝/u.test(trimmed) && !/^(?:備註|注意事項|附註|說明)[：:]/.test(plain)) {
      const note = trimmed.replace(/^📝\s*/u, '').trim();
      if (note && note !== '無') (current as Draft).entry.remarkLines.push(note);
      (current as Draft).entry.raw.push(trimmed);
      continue;
    }

    const numMatch = trimmed.match(NUMBERING_RE);
    const segments = splitSegments(numMatch ? trimmed.slice(numMatch[0].length) : trimmed.replace(BULLET_RE, ''));
    const firstIsLabel = segments[0]?.key !== null;
    const isLabelOnly = segments.every((s) => s.key !== null);

    // 縮排或以 ※、*、→、（ 開頭的行，視為上一筆的補充說明
    const indented = /^\s+/.test(line) || /^[※*＊→↳（(]/.test(trimmed);
    let startsItem: boolean;
    if (numberedMode) {
      startsItem = Boolean(numMatch);
    } else {
      // 非編號格式：一行一筆；「標籤：值」與縮排行歸屬上一筆
      startsItem = Boolean(numMatch) || (!firstIsLabel && !indented) || !current;
    }
    // 一行全是「標籤：值」且已有進行中的項目 → 屬於該項目
    if (isLabelOnly && current && !numMatch) startsItem = false;

    const d: Draft = startsItem || !current ? startNew() : (current as Draft);
    d.entry.raw.push(trimmed);

    // 行內「需要派車／不需派車」關鍵字
    for (const seg of segments) {
      if (/不需(?:要)?派車|不用派車|免派車|毋需派車/.test(seg.value)) {
        d.entry.needVehicle = false;
        seg.value = seg.value.replace(/不需(?:要)?派車|不用派車|免派車|毋需派車/g, '').trim();
      } else if (/(?:需要|需|要)派車/.test(seg.value)) {
        d.entry.needVehicle = true;
        seg.value = seg.value.replace(/(?:需要|需|要)派車/g, '').trim();
      }
    }

    segments.forEach((seg, idx) => {
      if (seg.key) {
        applySegment(d, seg, currentDate);
      } else if (idx === 0 && (startsItem || !d.entry.title || (!d.timeSource && startsWithTime(seg.value)))) {
        applyHeaderText(d, seg.value, currentDate);
      } else if (seg.value) {
        // 備註續行（我們輸出的多行備註以全形空白縮排）
        d.entry.remarkLines.push(seg.value);
      }
    });
  }

  const entries = drafts
    .map((d) => d.entry)
    .filter((e) => e.title || e.timeOk || e.locations.length || e.remarkLines.length)
    .map((e) => {
      if (!e.title) e.title = e.remarkLines.shift() || '（未命名）';
      if (!e.kindExplicit) e.kind = kindOf({ title: e.title, kind: undefined, categoryIcon: '📋' });
      if (e.timeOk && e.endTime && !e.durationMinutes) {
        const s = Number(e.startTime.slice(0, 2)) * 60 + Number(e.startTime.slice(2));
        const en = Number(e.endTime.slice(0, 2)) * 60 + Number(e.endTime.slice(2));
        if (en > s) e.durationMinutes = en - s;
      }
      if (e.vehicles.length && e.needVehicle === null) e.needVehicle = true;
      return e;
    });

  entries.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    const at = a.timeOk ? a.startTime : '9999';
    const bt = b.timeOk ? b.startTime : '9999';
    if (at !== bt) return at.localeCompare(bt);
    return a.order - b.order;
  });

  return { entries, ignoredLines };
}

/** 轉成可直接上表的 ScheduleItem（時間認不出 → 待確認，不猜） */
export function entryToScheduleItem(e: ParsedEntry, sortOrder: number): ScheduleItem {
  const base = createBlankUnifiedItem(e.date, e.kind);
  const vehicles = e.vehicles;
  const item: ScheduleItem = {
    ...base,
    source: 'line_import',
    kind: e.kind,
    categoryIcon: KIND_META[e.kind].icon,
    title: e.title,
    startTime: e.timeOk ? e.startTime : '',
    customTimeLabel: !e.timeOk && e.customTimeLabel ? e.customTimeLabel : undefined,
    isTBD: !e.timeOk,
    durationMinutes: e.durationMinutes,
    endTime: '',
    locations: e.locations,
    routeMode: e.routeMode,
    host: e.host ? { rankName: e.host } : undefined,
    vips: e.host ? [e.host] : [],
    convenor: e.convenorName
      ? {
          rankName: e.convenorName,
          ...(e.convenorUnit ? { unit: e.convenorUnit } : {}),
          ...(e.convenorPhone ? { phone: e.convenorPhone } : {}),
        }
      : undefined,
    attendees: e.attendees,
    carryItems: e.carryItems,
    needVehicle: Boolean(e.needVehicle),
    vehicleStatus: !e.needVehicle ? 'none' : vehicles.length > 0 ? 'confirmed' : e.plateTbd ? 'plate_tbd' : 'pending',
    vehicleGroups: vehicles.length
      ? [{ id: 'vg-main', groupTitle: '', displayStyle: 'inline', vehicles }]
      : [],
    remark: e.remarkLines.join('\n'),
    diagnosticWarnings: e.timeOk || e.explicitTbd ? [] : buildTimeConfirmWarnings(e.rawTime),
    sortOrder,
  };
  item.endTime = e.timeOk ? e.endTime || computeEndTime(item.startTime, item.durationMinutes) : '';
  return item;
}

/** 依網頁同一套規則排序（給預覽用） */
export function sortParsedItems(items: ScheduleItem[]): ScheduleItem[] {
  return [...items].sort((a, b) => (a.date !== b.date ? a.date.localeCompare(b.date) : compareItems(a, b)));
}
