/**
 * 常用儲存「貼上新增」解析器（純函式，方便測試）
 *
 * 統一使用明確分隔符號，不靠「空格」亂猜：
 *   👤 人員：級職姓名/單位/電話（只需填級職姓名；單位、電話選填）
 *   🚗 車輛：單位/車號/車型（三項都要填，用 / 隔開）
 *   📍 地點：地區或營區/某某處（只寫地區或營區也可以，用 / 隔開）
 *   🎒 物品：品項*數量（用 * 隔開，一定要有數量）
 */

export interface PasteBad {
  line: string;
  reason: string;
}
export interface PasteResult<T> {
  ok: T[];
  bad: PasteBad[];
}

export interface PersonRow {
  rankName: string;
  unit?: string;
  phone?: string;
}
export interface VehicleRow {
  unit: string;
  plate: string;
  vehicleType: string;
}
export interface PlaceRow {
  area: string;
  spot?: string;
}
export interface CarryRow {
  name: string;
  qty: string;
}

const RANKS = [
  '一等士官長', '二等士官長', '三等士官長', '士官長',
  '二兵', '一兵', '上兵', '下士', '中士', '上士',
  '少尉', '中尉', '上尉', '少校', '中校', '上校', '少將', '中將', '上將',
];
const UNIT_SUFFIX_RE = /(單位|連|營|旅|群|部|組|隊|室|科|處|班|排|中心|站|所|庫|廠)$/;
const VEHICLE_TYPE_RE = /(車|吉普|悍馬|卡|貨|巴士|拖|機|噸|座|T$)/i;
const PLATE_RE = /^(?:[A-Z0-9]{1,4}[-－‐][A-Z0-9]{1,5}|軍[A-Z0-9]{1,2}[-－‐][A-Z0-9]{3,6})$/i;
/** 明確欄位分隔符號（不含空白，避免誤拆含空白的名稱） */
const FIELD_DELIM_RE = /[/／｜|,，、\t]+/;

function cleanLine(raw: string): string {
  return raw
    .replace(/^[\s•・·\-–—*＊▫️◾️▪️🔹🔸⭐️✅☑️👤🚗🚙🚛📍🎒]+/u, '')
    .replace(/^(?:\d{1,2}[.、)）]|[（(]\d{1,2}[)）])\s*/, '')
    .replace(/\s+$/, '')
    .trim();
}

function isSkippable(line: string): boolean {
  if (!line) return true;
  if (/^[=─—\-_~～.。…]{2,}$/.test(line)) return true;
  if (/[:：]$/.test(line)) return true; // 標題行，如「人員名單：」
  return false;
}

export function hasRank(token: string): boolean {
  return RANKS.some((r) => token.startsWith(r));
}

/** 把「中尉 王小明」這種階級與姓名間的空白合起來 */
function collapseRankSpace(s: string): string {
  const m = s.trim().match(/^(\S+)\s+(\S+)$/);
  if (m && RANKS.includes(m[1])) return `${m[1]}${m[2]}`;
  return s.trim();
}

/** 取出電話（手機、市話、軍線／分機），回傳電話與去掉電話後的文字 */
export function extractPhone(line: string): { phone?: string; rest: string } {
  const pats = [
    /(?:\+?886[-\s]?|0)9\d{2}[-\s]?\d{3}[-\s]?\d{3}/,
    /\(?0\d{1,2}\)?[-\s]?\d{3,4}[-\s]?\d{4}/,
    /(?:軍線|分機|軍用|專線|#)\s*[:：]?\s*\d{3,6}/,
  ];
  for (const re of pats) {
    const m = line.match(re);
    if (m) {
      return {
        phone: m[0].replace(/\s+/g, ''),
        rest: (line.slice(0, m.index) + ' ' + line.slice((m.index || 0) + m[0].length)).replace(/[（(]\s*[)）]/g, ' ').trim(),
      };
    }
  }
  return { rest: line.trim() };
}

function isUnitToken(t: string, knownUnits: string[]): boolean {
  if (knownUnits.includes(t)) return true;
  if (hasRank(t)) return false;
  return UNIT_SUFFIX_RE.test(t) && t.length <= 8;
}

/**
 * 判斷一筆名稱是否像「團體／公差／不具名人數」（例：各連公差*2、乙單位公差*9員、各單位主管、全體同仁）
 * 這類項目只放「與會人員」，不該出現在主持長官、承辦人、車長、駕駛。
 */
export function looksLikeGroupEntry(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  // 含 *數量／×數量（例：各連公差*2、乙單位公差*9員）
  if (/[*＊×]\s*\d/.test(s) || /[xX]\s*\d/.test(s)) return true;
  // 含明確人數詞（例：公差2員、派3人、9員、5名）
  if (/\d+\s*[員人名組班排]/.test(s)) return true;
  // 若開頭是具體個人軍階（如 中尉王小明）且不含數量／公差，算個人
  if (hasRank(s) && !/(公差|全體|全員|各[單位連排班組科處])/.test(s)) return false;
  // 明顯團體／職務集合詞（不具名）
  if (/(公差|全體|全員|全營|全連|官兵|同仁|人員|代表|幹部|主管|值星|衛哨|哨兵|安官)/.test(s)) return true;
  if (/^各[\u4e00-\u9fff]{1,4}$/.test(s)) return true;
  return false;
}

/**
 * 👥 團體／公差：一行一筆（也支援用「、」分開）。
 * 例：各單位主管、各單位公差*2、乙單位公差*9員
 */
export function parseGroupsPaste(text: string): PasteResult<string> {
  const ok: string[] = [];
  const bad: PasteBad[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanLine(raw);
    if (isSkippable(line)) continue;
    for (const part of line.split(/[、，,;；]+/).map((x) => x.trim()).filter(Boolean)) {
      if (!/[\u4e00-\u9fffA-Za-z]/.test(part)) {
        bad.push({ line: part, reason: '缺少團體或公差名稱' });
        continue;
      }
      if (!ok.includes(part)) ok.push(part);
    }
  }
  return { ok, bad };
}

/**
 * 👤 個人名單：一行一位。
 * 標準格式：「級職姓名/單位/電話」（單位、電話可不填；支援 / ／ ｜ 、 ， Tab 分隔）。
 * 不靠空格拆欄位，名字有空格也不會被亂拆；公差／人數會提醒改貼到「團體／公差」。
 */
export function parsePeoplePaste(text: string, knownUnits: string[] = []): PasteResult<PersonRow> {
  const ok: PersonRow[] = [];
  const bad: PasteBad[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanLine(raw);
    if (isSkippable(line)) continue;

    let name = '';
    let unit = '';
    let phone = '';

    if (FIELD_DELIM_RE.test(line)) {
      const parts = line
        .split(FIELD_DELIM_RE)
        .map((p) => p.replace(/^(?:姓名|級職姓名|單位|電話|手機|聯絡)\s*[:：]\s*/, '').trim())
        .filter(Boolean);
      const nonPhone: string[] = [];
      for (const p of parts) {
        const ex = extractPhone(p);
        if (ex.phone && !phone) {
          phone = ex.phone;
          if (ex.rest) nonPhone.push(collapseRankSpace(ex.rest));
        } else {
          nonPhone.push(collapseRankSpace(p));
        }
      }
      if (nonPhone.length === 1) {
        name = nonPhone[0];
      } else if (nonPhone.length >= 2) {
        // 若使用者習慣把「單位」放第一欄、「級職姓名」放第二欄，也自動對調辨識
        if (isUnitToken(nonPhone[0], knownUnits) && !isUnitToken(nonPhone[1], knownUnits)) {
          unit = nonPhone[0];
          name = nonPhone[1];
        } else {
          name = nonPhone[0];
          unit = nonPhone[1];
        }
      }
    } else {
      // 沒有斜線／逗號：只抽掉電話，其餘當作姓名（不亂拆空格）
      const ex = extractPhone(line.replace(/(電話|手機|聯絡)\s*[:：]?/g, ' '));
      if (ex.phone) phone = ex.phone;
      name = collapseRankSpace(ex.rest.replace(/^(?:姓名|級職姓名)\s*[:：]\s*/, ''));
    }

    if (!name || !/[\u4e00-\u9fffA-Za-z]/.test(name)) {
      bad.push({ line, reason: '缺少級職姓名（格式：級職姓名/單位/電話）' });
      continue;
    }
    if (looksLikeGroupEntry(name) && !phone) {
      bad.push({ line, reason: '這筆像公差／人數（沒寫個人姓名），請貼到下方「👥 團體／公差」' });
      continue;
    }
    const row: PersonRow = { rankName: name, ...(unit ? { unit } : {}), ...(phone ? { phone } : {}) };
    const idx = ok.findIndex((p) => p.rankName === name);
    if (idx >= 0) ok[idx] = { ...ok[idx], ...row };
    else ok.push(row);
  }
  return { ok, bad };
}

export function normalizePlate(p: string): string {
  return p.trim().toUpperCase().replace(/[－‐]/g, '-');
}

export function looksLikePlate(t: string): boolean {
  return PLATE_RE.test(t.trim());
}

/**
 * 🚗 車輛：一行一台。
 * 標準格式：「單位/車號/車型」（三項都要填，用 / 隔開；支援 / ／ ｜ 、 ， Tab）。
 */
export function parseVehiclesPaste(text: string, knownUnits: string[] = []): PasteResult<VehicleRow> {
  const ok: VehicleRow[] = [];
  const bad: PasteBad[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanLine(raw);
    if (isSkippable(line)) continue;

    if (!FIELD_DELIM_RE.test(line)) {
      bad.push({ line, reason: '請用「/」隔開三欄（格式：單位/車號/車型）' });
      continue;
    }
    const parts = line
      .split(FIELD_DELIM_RE)
      .map((p) => p.replace(/^(?:單位|管理單位|車號|車型)\s*[:：]\s*/, '').trim())
      .filter(Boolean);

    if (parts.length < 3) {
      bad.push({ line, reason: `缺少欄位（需要單位/車號/車型共 3 欄，目前只有 ${parts.length} 欄）` });
      continue;
    }

    // 預設照格式順序：第 1 欄＝單位、第 2 欄＝車號、第 3 欄＝車型
    let unit = parts[0];
    let plateRaw = parts[1];
    let type = parts.slice(2).join('/');

    // 若使用者把車號寫在第 1 欄或第 3 欄，也自動對位
    const plateIdx = parts.findIndex(looksLikePlate);
    if (plateIdx >= 0 && plateIdx !== 1) {
      plateRaw = parts[plateIdx];
      const others = parts.filter((_, i) => i !== plateIdx);
      if (isUnitToken(others[0], knownUnits) || (!isUnitToken(others[1], knownUnits) && VEHICLE_TYPE_RE.test(others[1]))) {
        unit = others[0];
        type = others[1];
      } else if (isUnitToken(others[1], knownUnits)) {
        unit = others[1];
        type = others[0];
      } else {
        unit = others[0];
        type = others[1];
      }
    }

    const plate = normalizePlate(plateRaw);
    if (!/[A-Z0-9]/i.test(plate)) {
      bad.push({ line, reason: '第 2 欄不像車號（格式：單位/車號/車型）' });
      continue;
    }

    const row: VehicleRow = { unit, plate, vehicleType: type };
    const idx = ok.findIndex((v) => v.plate === plate);
    if (idx >= 0) ok[idx] = row;
    else ok.push(row);
  }
  return { ok, bad };
}

/**
 * 📍 地點：一行一筆。
 * 標準格式：「地區或營區/某某處」（只寫地區或營區也可以；用 / 隔開，不靠空格拆欄）。
 * 也支援「甲營區：中山室、大門口」或「甲營區－中山室」。
 */
export function parsePlacesPaste(text: string): PasteResult<PlaceRow> {
  const ok: PlaceRow[] = [];
  const bad: PasteBad[] = [];
  const push = (area: string, spot?: string) => {
    const a = area.trim();
    const s = (spot || '').trim();
    if (!a) return;
    if (!ok.some((r) => r.area === a && (r.spot || '') === s)) ok.push(s ? { area: a, spot: s } : { area: a });
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanLine(raw);
    if (!line || /^[=─—\-_~～.。…]{2,}$/.test(line)) continue;

    // 明確分隔符號：/ ／ ： : － — > ＞
    const m = line.match(/^([^/／:：－—>＞]*)[/／:：－—>＞](.*)$/);
    if (m) {
      const area = m[1].trim();
      if (!area) {
        bad.push({ line, reason: '缺少地區或營區（格式：地區或營區/某某處）' });
        continue;
      }
      const spots = m[2]
        .split(/[、，,;；]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (spots.length === 0) push(area);
      else spots.forEach((s) => push(area, s));
      continue;
    }
    // 沒有分隔符號 → 整行就是地區／營區（不靠空格硬拆）
    push(line);
  }
  return { ok, bad };
}

/** 拆「品項*數量」：只認 * ／ ＊ ／ ×（以及 x 後接數字，如 礦泉水x3箱），不靠空格猜 */
export function splitCarry(raw: string): CarryRow | null {
  const s = raw.trim();
  if (!s) return null;
  const m = s.match(/^(.*?\S)\s*[*＊×]\s*(\S.*)$/) || s.match(/^(.*?\S)\s*[xX]\s*(\d\S*)$/);
  if (!m) return null;
  const name = m[1].trim();
  const qty = m[2].trim();
  return name && qty ? { name, qty } : null;
}

export function formatCarry(name: string, qty: string): string {
  return `${name.trim()}*${qty.trim()}`;
}

/**
 * 🎒 物品：一行一項（或用「、」分開）。
 * 標準格式：「品項*數量」（一定要有 * 與數量）。
 */
export function parseCarryPaste(text: string): PasteResult<CarryRow> {
  const ok: CarryRow[] = [];
  const bad: PasteBad[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanLine(raw);
    if (isSkippable(line)) continue;
    for (const part of line.split(/[、，,;；]+/).map((x) => x.trim()).filter(Boolean)) {
      const row = splitCarry(part);
      if (!row) {
        bad.push({ line: part, reason: '請用「*」寫上數量（格式：品項*數量）' });
        continue;
      }
      const idx = ok.findIndex((c) => c.name === row.name);
      if (idx >= 0) ok[idx] = row;
      else ok.push(row);
    }
  }
  return { ok, bad };
}
