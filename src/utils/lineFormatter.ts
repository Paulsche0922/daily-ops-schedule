import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import type { DailyScheduleDoc, ScheduleItem } from '../types/schedule';
import {
  isValidHhmm,
  KIND_META,
  SECTION_META,
  remarkOf,
  SECTION_ORDER,
  sectionOf,
  sortByTime,
  toUnified,
  type DaySection,
} from './unified';
import { rosterTextOf } from './rosterParser';

dayjs.locale('zh-tw');

export interface LineFormatOptions {
  style?: 'detailed' | 'classic';
  includePhone: boolean;
  compact: boolean;
  markPending?: boolean;
}

/**
 * 拆解「營區／區域前綴」與「精準集合位置」
 * 營區名稱不再寫死：凡是「XX－精準位置」（全形破折號）都視為「前綴－位置」。
 */
export function splitCampPrefix(rawLoc: string): { prefix: string; spot: string } {
  const trimmed = rawLoc.trim();
  const match = trimmed.match(/^(.+?)\s*－\s*(.+)$/);
  if (!match) {
    return { prefix: '', spot: trimmed };
  }
  return { prefix: match[1].trim(), spot: match[2].trim() };
}

/**
 * 智慧精簡同營區連續地點：
 * 若前一站已是「甲營區－A棟前集合場」，下一站同為甲營區時只輸出「司令台前」，不重複冠「甲營區－」。
 * 若跨營區或前往營外（如「營外－某某車站」），則自動保留新區域前綴。
 */
export function formatLocationsSmart(locations: string[], separator: string): string {
  let lastPrefix = '';
  const formatted: string[] = [];

  for (const raw of locations) {
    const clean = raw.trim();
    if (!clean) continue;
    const { prefix, spot } = splitCampPrefix(clean);
    if (prefix && prefix === lastPrefix) {
      formatted.push(spot);
    } else {
      formatted.push(prefix ? `${prefix}－${spot}` : spot);
      lastPrefix = prefix;
    }
  }

  return formatted.join(separator);
}

/**
 * 拆分為智慧去重後的陣列（供畫面膠囊標籤使用）
 */
export function getSmartLocationLabels(locations: string[]): string[] {
  let lastPrefix = '';
  return locations
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((clean) => {
      const { prefix, spot } = splitCampPrefix(clean);
      if (prefix && prefix === lastPrefix) {
        return spot;
      }
      lastPrefix = prefix;
      return prefix ? `${prefix}－${spot}` : spot;
    });
}

/** 依車型統計派車數量：例「中戰1、輕車1」；都沒寫車型時回傳「2車」 */
function formatVehicleSummary(vehicles: { vehicleType?: string }[]): string {
  const counts = new Map<string, number>();
  for (const v of vehicles) {
    const raw = (v.vehicleType || '').trim();
    const key = raw && raw !== '無' ? raw : '';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const hasNamed = Array.from(counts.keys()).some((k) => k !== '');
  if (!hasNamed) return `${vehicles.length}車`;
  return Array.from(counts.entries())
    .map(([k, n]) => `${k || '車輛'}${n}`)
    .join('、');
}

/**
 * 若行程標題開頭已重複包含圖示或起訖時間（例：標題誤存成「0630-0700 部隊用餐」、「0630-0700部隊用餐」、「📋0630-0700 部隊用餐」），
 * 自動去除重複的前綴時間，避免輸出成「📋0630-0700 0630-0700 部隊用餐」。
 */
export function stripDuplicateLeadingTime(
  rawTitle: string,
  startTime?: string,
  endTime?: string
): string {
  let t = (rawTitle || '').trim().replace(/^(?:[📋📌]\s*)+/u, '').trim();
  if (!t) return '';
  if (!startTime || !isValidHhmm(startTime)) {
    if (endTime && isValidHhmm(endTime)) {
      const eh = endTime.slice(0, 2);
      const em = endTime.slice(2);
      const endOnlyRe = new RegExp(`^至\\s*(?:${endTime}|${Number(eh)}[:：]${em}|${eh}[:：]${em})\\s+`);
      const strippedEnd = t.replace(endOnlyRe, '').trim();
      if (strippedEnd) return strippedEnd;
    }
    const strippedTbd = t.replace(/^(?:時間待定|待定|時間待確認|待確認)\s+/, '').trim();
    return strippedTbd || t;
  }
  const sh = startTime.slice(0, 2);
  const sm = startTime.slice(2);
  const startPat = `(?:${startTime}|${Number(sh)}[:：]${sm}|${sh}[:：]${sm})`;
  const anyEndPat = `(?:\\d{4}|\\d{1,2}[:：]\\d{2})`;
  const endPat =
    endTime && isValidHhmm(endTime)
      ? `(?:${endTime}|${Number(endTime.slice(0, 2))}[:：]${endTime.slice(2)}|${endTime.slice(0, 2)}[:：]${endTime.slice(2)}|${anyEndPat})`
      : anyEndPat;
  const fullPat = `${startPat}(?:\\s*[-－—–~～至到]\\s*${endPat})?`;
  const re = new RegExp(`^${fullPat}(?:\\s+|(?=[^\\d:：\\-－—–~～至到]))`);
  while (re.test(t)) {
    const next = t.replace(re, '').replace(/^(?:[📋📌]\s*)+/u, '').trim();
    if (!next) break;
    t = next;
  }
  return t;
}

/**
 * 單筆行程轉 LINE 標準純文字
 * 第一行：圖示＋時間 標題📍地點（不列 1. 2. 3. 項次編號）
 * 後續：主持長官、承辦人、與會人員、攜帶物品、派車（依車型計數）、📝備註
 * 未填或只有「無」的欄位整行省略；不輸出持續時間
 */
export function formatSingleItemToLine(
  item: ScheduleItem,
  options: LineFormatOptions = { style: 'detailed', includePhone: false, compact: false }
): string {
  if (item.rawTextOverride && item.rawTextOverride.trim()) {
    return item.rawTextOverride
      .trim()
      .replace(/^\d{1,2}\s*[.、．)）]\s*/, '');
  }

  const u = toUnified(item);
  const lines: string[] = [];
  const icon = KIND_META[u.kind].icon;
  const cleanedTitle = stripDuplicateLeadingTime(item.title, u.startTime, u.endTime);
  const displayTitle = cleanedTitle || item.title.trim() || '（未填名稱）';
  const locSep = item.routeMode === 'route' ? ' ➡️ ' : '、';
  const locText = formatLocationsSmart(u.locations, locSep);
  // 欄位未填、或去除前後空白後只有「無」→ 整行省略
  const has = (v: string | undefined | null) => {
    const t = (v || '').trim();
    return t !== '' && t !== '無';
  };
  const listText = (arr: string[]) => arr.map((x) => x.trim()).filter(has).join('、');

  const locPart = has(locText) ? `📍${locText}` : '';
  lines.push(`${icon}${u.timeLabel} ${displayTitle}${locPart}`);
  if (has(u.host)) lines.push(`🎖主持長官：${u.host.trim()}`);

  let convenor = u.convenorName.trim();
  if (has(convenor)) {
    if (has(u.convenorUnit) && !convenor.includes(u.convenorUnit.trim())) convenor = `${u.convenorUnit.trim()} ${convenor}`;
    if (options.includePhone && u.convenorPhone) convenor += `（📞${u.convenorPhone}）`;
    lines.push(`👤承辦人：${convenor}`);
  }
  const attendeesText = listText(u.attendees);
  if (attendeesText) lines.push(`👥與會人員：${attendeesText}`);
  const carryText = listText(u.carryItems);
  if (carryText) lines.push(`🎒攜帶物品：${carryText}`);

  // 🚗派車：只有需要派車才輸出；依車型統計台數（例：中戰1、輕車1）
  if (u.needVehicle) {
    if (u.vehicles.length === 0) {
      lines.push('🚗派車：需要（車號待補）');
    } else {
      lines.push(`🚗派車：${formatVehicleSummary(u.vehicles)}`);
      for (const v of u.vehicles) {
        const cmdPhone = options.includePhone && v.commanderPhone ? `(${v.commanderPhone})` : '';
        const drvPhone = options.includePhone && v.driverPhone ? `(${v.driverPhone})` : '';
        const segs = [
          `${v.icon}${v.plate.trim() || '車號待補'}${has(v.vehicleType) ? `（${(v.vehicleType || '').trim()}）` : ''}`,
          has(v.custodianUnit) ? v.custodianUnit.trim() : '',
          has(v.commander) ? `車長：${v.commander.trim()}${cmdPhone}` : '',
          has(v.driver) ? `駕駛：${v.driver.trim()}${drvPhone}` : '',
          has(v.note) ? (v.note || '').trim() : '',
        ].filter(Boolean);
        lines.push(`　▫️${segs.join('｜')}`);
        // 🚩集合點：A ➡️ B（只填其中一項就只印那一項）
        const asm = has(v.assemblyPoint) ? (v.assemblyPoint || '').trim() : '';
        const dest = has(v.destination) ? (v.destination || '').trim() : '';
        if (asm && dest) lines.push(`　　🚩集合點：${asm} ➡️ ${dest}`);
        else if (asm) lines.push(`　　🚩集合點：${asm}`);
        else if (dest) lines.push(`　　➡️ ${dest}`);
      }
    }
  }

  // 📝 備註（選填、多行）：有填才輸出，固定放在該筆末尾，直接 📝內容
  const remark = remarkOf(item);
  if (has(remark)) {
    const rLines = remark.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    rLines.forEach((l, i) => lines.push(i === 0 ? `📝${l}` : `　${l}`));
  }

  return lines.join('\n');
}

/**
 * 完整全日工管表匯出（保留日期標題、不列統計行、不列 1. 2. 3. 項次）
 */
export function formatDailyScheduleToLine(
  doc: DailyScheduleDoc,
  items: ScheduleItem[],
  options: LineFormatOptions = { style: 'detailed', includePhone: false, compact: false }
): string {
  const d = dayjs(doc.date);
  const header = `🌟${d.format('YYYY/MM/DD')}（${d.format('dd')}）工管表`;

  const activeItems = sortByTime(items.filter((it) => it.isEnabled && it.reviewStatus !== 'rejected'));

  const separator = options.compact ? '\n' : '\n\n';
  const blocks: string[] = [];
  SECTION_ORDER.forEach((sec: DaySection) => {
    const secItems = activeItems.filter((it) => sectionOf(it) === sec);
    if (secItems.length === 0) return;
    const cards = secItems.map((it) => formatSingleItemToLine(it, options));
    blocks.push(`━━ ${SECTION_META[sec].label} ━━\n${cards.join(separator)}`);
  });

  const body = blocks.length > 0 ? blocks.join('\n\n') : '（本日尚無排定行程）';

  const footer = rosterTextOf(doc, options.compact);

  return [header, body, footer].filter(Boolean).join('\n\n');
}

/**
 * 💬 一鍵協調訊息產生器
 */
export function buildCoordinationMessage(params: {
  date: string;
  timeRange: string;
  resourceName: string;
  existingTitle: string;
  newTitle: string;
}): string {
  const tomorrowStr = dayjs().add(1, 'day').format('YYYY-MM-DD');
  const dayLabel =
    params.date === tomorrowStr ? '明日' : dayjs(params.date).format('MM/DD(dd)');
  return `【行程協調通知】${dayLabel} ${params.timeRange} 於「${params.resourceName}」已有排定「${params.existingTitle}」，與您填報的「${params.newTitle}」時段重疊，請確認是否調整時間或更換場地／人員？`;
}

/**
 * 📢 核定後異動快報產生器
 */
export function buildAmendmentBulletin(before: ScheduleItem, after: ScheduleItem): string {
  const mmdd = dayjs(after.date).format('MM/DD');
  const oldTime = before.endTime ? `${before.startTime}-${before.endTime}` : before.startTime || '待定';
  const newTime = after.endTime ? `${after.startTime}-${after.endTime}` : after.startTime || '待定';
  const beforeTitle = stripDuplicateLeadingTime(before.title, before.startTime, before.endTime) || before.title;
  const afterTitle = stripDuplicateLeadingTime(after.title, after.startTime, after.endTime) || after.title;

  const diffs: string[] = [];
  if (oldTime !== newTime) {
    diffs.push(`時間改為 ${newTime}`);
  }
  if (beforeTitle !== afterTitle) {
    diffs.push(`名稱調整為「${afterTitle}」`);
  }
  const oldLoc = formatLocationsSmart(before.locations, '、');
  const newLoc = formatLocationsSmart(after.locations, '、');
  if (oldLoc !== newLoc && newLoc) {
    diffs.push(`地點改至「${newLoc}」`);
  }
  if (!after.isEnabled && before.isEnabled) {
    diffs.push('本項勤務取消');
  }
  const oldPlates = before.vehicleGroups
    .flatMap((g) => g.vehicles.map((v) => v.plate))
    .join('、');
  const newPlates = after.vehicleGroups
    .flatMap((g) => g.vehicles.map((v) => v.plate))
    .join('、');
  if (oldPlates !== newPlates && newPlates) {
    diffs.push(`派車異動為 ${newPlates}`);
  }
  if (diffs.length === 0) {
    diffs.push(`${newTime}「${afterTitle}」內容與人員配置更新`);
  }

  return `⚠️【${mmdd} 工管表異動通報】原 ${oldTime}「${beforeTitle}」➡️ 異動為：${diffs.join('；')}，請相關單位與人員配合辦理。`;
}
