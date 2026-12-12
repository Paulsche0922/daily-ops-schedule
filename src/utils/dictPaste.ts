/**
 * 常用儲存「貼上新增」解析器（純函式，方便測試）
 *
 * 必填條件（缺了就不存入，列在「未存入」讓使用者補）：
 *   👤 人員：級職姓名（單位、電話選填）
 *   🚗 車輛：單位＋車號＋車型（三樣都要有）
 *   📍 地點：地區／營區（營區內的某某處選填）
 *   🎒 物品：品項＊數量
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

function splitTokens(line: string): string[] {
  return line
    .split(/[\s｜|,，、/／\t]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export function hasRank(token: string): boolean {
  return RANKS.some((r) => token.startsWith(r));
}

function isExactRank(token: string): boolean {
  return RANKS.includes(token);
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
        rest: (line.slice(0, m.index) + ' ' + line.slice((m.index || 0) + m[0].length)).replace(/[（(]\s*[)）]/g, ' '),
      };
    }
  }
  return { rest: line };
}

function isUnitToken(t: string, knownUnits: string[]): boolean {
  if (knownUnits.includes(t)) return true;
  if (hasRank(t)) return false;
  return UNIT_SUFFIX_RE.test(t) && t.length <= 8;
}

/** 👤 人員：一行一位。可寫「單位 級職姓名 電話」，順序不拘；只有級職姓名是必填 */
export function parsePeoplePaste(text: string, knownUnits: string[] = []): PasteResult<PersonRow> {
  const ok: PersonRow[] = [];
  const bad: PasteBad[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanLine(raw);
    if (isSkippable(line)) continue;
    const { phone, rest } = extractPhone(line.replace(/(電話|手機|聯絡)\s*[:：]?/g, ' '));
    const rawTokens = splitTokens(rest.replace(/[（(）)]/g, ' ').replace(/(單位|姓名)\s*[:：]/g, ' '));
    // 把分開寫的「中尉 王小明」合成「中尉王小明」
    const tokens: string[] = [];
    for (let i = 0; i < rawTokens.length; i++) {
      const t = rawTokens[i];
      if (isExactRank(t) && i + 1 < rawTokens.length && !isUnitToken(rawTokens[i + 1], knownUnits)) {
        tokens.push(`${t}${rawTokens[i + 1]}`);
        i++;
      } else {
        tokens.push(t);
      }
    }
    let unit: string | undefined;
    let name: string | undefined;
    for (const t of tokens) {
      if (!/[\u4e00-\u9fffA-Za-z]/.test(t)) continue;
      if (!unit && !hasRank(t) && isUnitToken(t, knownUnits) && tokens.length > 1) {
        unit = t;
        continue;
      }
      if (!name) name = t;
      else if (!unit) unit = t;
    }
    if (!name) {
      bad.push({ line, reason: '缺少級職姓名' });
      continue;
    }
    const idx = ok.findIndex((p) => p.rankName === name);
    const row: PersonRow = { rankName: name, ...(unit ? { unit } : {}), ...(phone ? { phone } : {}) };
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

/** 🚗 車輛：一行一台。建議「單位 車號 車型」，三樣都要有才存入 */
export function parseVehiclesPaste(text: string, knownUnits: string[] = []): PasteResult<VehicleRow> {
  const ok: VehicleRow[] = [];
  const bad: PasteBad[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanLine(raw);
    if (isSkippable(line)) continue;
    const tokens = splitTokens(line.replace(/[（(）)]/g, ' ').replace(/(單位|車號|車型)\s*[:：]/g, ' '));
    const plateIdx = tokens.findIndex(looksLikePlate);
    let unit = '';
    let type = '';
    const before: string[] = [];
    const after: string[] = [];
    tokens.forEach((t, i) => {
      if (i === plateIdx) return;
      if (!unit && isUnitToken(t, knownUnits)) unit = t;
      else if (!type && VEHICLE_TYPE_RE.test(t) && !UNIT_SUFFIX_RE.test(t)) type = t;
      else (plateIdx >= 0 && i > plateIdx ? after : before).push(t);
    });
    // 認不出來的字依位置補：車號前面當單位、後面當車型
    if (!unit) unit = before.shift() || (!type ? '' : after.shift() || '');
    if (!type) type = after.shift() || before.shift() || '';
    const missing: string[] = [];
    if (!unit) missing.push('單位');
    if (plateIdx < 0) missing.push('車號');
    if (!type) missing.push('車型');
    if (missing.length) {
      bad.push({ line, reason: `缺少${missing.join('、')}` });
      continue;
    }
    const plate = normalizePlate(tokens[plateIdx]);
    const row: VehicleRow = { unit, plate, vehicleType: type };
    const idx = ok.findIndex((v) => v.plate === plate);
    if (idx >= 0) ok[idx] = row;
    else ok.push(row);
  }
  return { ok, bad };
}

/** 📍 地點：「地區／營區 某某處」；也可「營區：甲處、乙處」一次多個；只寫地區也可以 */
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
    const colon = line.match(/^([^:：]+)[:：](.*)$/);
    if (colon) {
      const spots = colon[2].split(/[、，,;；/／]+/).map((x) => x.trim()).filter(Boolean);
      if (spots.length === 0) push(colon[1]);
      else spots.forEach((s) => push(colon[1], s));
      continue;
    }
    const dash = line.match(/^(.+?)\s*(?:[－—>＞›]|\s-\s|-)\s*(.+)$/);
    if (dash) {
      push(dash[1], dash[2]);
      continue;
    }
    const parts = line.split(/\s+/).filter(Boolean);
    if (parts.length === 0) {
      bad.push({ line, reason: '缺少地區／營區' });
      continue;
    }
    push(parts[0], parts.slice(1).join(' '));
  }
  return { ok, bad };
}

const QTY_UNIT = '個張份支台箱件組瓶本雙套條把頂輛位員包盒卷片罐顆捆串桶袋';

/** 拆「品項＊數量」：水壺*10、摺疊桌 2張、礦泉水x3箱、名牌5份 */
export function splitCarry(raw: string): CarryRow | null {
  const s = raw.trim();
  if (!s) return null;
  const star = s.match(/^(.*?\S)\s*[*＊×xX]\s*(\S.*)$/);
  if (star) {
    const name = star[1].trim();
    const qty = star[2].trim();
    return name && qty ? { name, qty } : null;
  }
  const m =
    s.match(/^(.*?\S)\s+(\d+\S*)$/) ||
    s.match(new RegExp(`^(.*?[^\\d\\s])(\\d+\\s*[${QTY_UNIT}]?(?:[（(].*[)）])?)$`));
  if (!m) return null;
  const name = m[1].trim();
  const qty = m[2].trim();
  if (!name || !/\d/.test(qty)) return null;
  return { name, qty };
}

export function formatCarry(name: string, qty: string): string {
  return `${name.trim()}*${qty.trim()}`;
}

/** 🎒 物品：一行一項（或用「、」分開），一定要有數量 */
export function parseCarryPaste(text: string): PasteResult<CarryRow> {
  const ok: CarryRow[] = [];
  const bad: PasteBad[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanLine(raw);
    if (isSkippable(line)) continue;
    for (const part of line.split(/[、，,;；]+/).map((x) => x.trim()).filter(Boolean)) {
      const row = splitCarry(part);
      if (!row) {
        bad.push({ line: part, reason: '缺少數量（格式：品項*數量）' });
        continue;
      }
      const idx = ok.findIndex((c) => c.name === row.name);
      if (idx >= 0) ok[idx] = row;
      else ok.push(row);
    }
  }
  return { ok, bad };
}
