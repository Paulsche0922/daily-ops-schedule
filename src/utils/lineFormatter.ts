import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import type { DailyScheduleDoc, ScheduleItem } from '../types/schedule';
import {
  KIND_META,
  SECTION_META,
  kindOf,
  remarkOf,
  SECTION_ORDER,
  sectionOf,
  sortByTime,
  toUnified,
  type DaySection,
} from './unified';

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

/**
 * 單筆行程轉 LINE 標準純文字（v3 統一欄位格式）
 * 固定順序：時間、地點、主持長官、承辦人、與會人員、攜帶物品、派車、備註
 * 未填或只有「無」的欄位整行省略；不輸出持續時間
 */
export function formatSingleItemToLine(
  item: ScheduleItem,
  options: LineFormatOptions = { style: 'detailed', includePhone: false, compact: false },
  index?: number
): string {
  if (item.rawTextOverride && item.rawTextOverride.trim()) {
    return item.rawTextOverride.trim();
  }

  const u = toUnified(item);
  const lines: string[] = [];
  const num = typeof index === 'number' ? `${index}. ` : '';
  const icon = KIND_META[u.kind].icon;
  const displayTitle = item.title.trim() || '（未填名稱）';
  const locSep = item.routeMode === 'route' ? ' ➡️ ' : '、';
  const locText = formatLocationsSmart(u.locations, locSep);
  // 欄位未填、或去除前後空白後只有「無」→ 整行省略
  const has = (v: string | undefined | null) => {
    const t = (v || '').trim();
    return t !== '' && t !== '無';
  };
  const listText = (arr: string[]) => arr.map((x) => x.trim()).filter(has).join('、');

  lines.push(`${num}${icon}【${u.kindLabel}】${displayTitle}`);
  lines.push(`🕘時間：${u.timeLabel}`);
  if (has(locText)) lines.push(`📍地點：${locText}`);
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

  // 🚗派車：只有需要派車才輸出；不需要時整行省略
  if (u.needVehicle) {
    if (u.vehicles.length === 0) {
      lines.push('🚗派車：需要（車號待補）');
    } else {
      lines.push(`🚗派車：需要（${u.vehicles.length}車）`);
      for (const v of u.vehicles) {
        const cmdPhone = options.includePhone && v.commanderPhone ? `(${v.commanderPhone})` : '';
        const drvPhone = options.includePhone && v.driverPhone ? `(${v.driverPhone})` : '';
        const segs = [
          `${v.icon}${v.plate.trim() || '車號待補'}`,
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

  // 📝 備註（選填、多行）：有填才輸出，固定放在該筆末尾
  const remark = remarkOf(item);
  if (has(remark)) {
    const rLines = remark.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    rLines.forEach((l, i) => lines.push(i === 0 ? `📝備註：${l}` : `　${l}`));
  }

  return lines.join('\n');
}

/**
 * 完整全日工管表匯出（依時間自動排序、分段排版，會議與行程合併同一張表）
 */
export function formatDailyScheduleToLine(
  doc: DailyScheduleDoc,
  items: ScheduleItem[],
  options: LineFormatOptions = { style: 'detailed', includePhone: false, compact: false }
): string {
  const d = dayjs(doc.date);
  const header = `🌟${d.format('YYYY/MM/DD')}（${d.format('dd')}）工管表`;

  const activeItems = sortByTime(items.filter((it) => it.isEnabled && it.reviewStatus !== 'rejected'));
  const meetingCount = activeItems.filter((it) => kindOf(it) === 'meeting').length;
  const summary = `共 ${activeItems.length} 項｜📌會議 ${meetingCount} 場｜📋行程 ${activeItems.length - meetingCount} 項`;

  const separator = options.compact ? '\n' : '\n\n';
  const blocks: string[] = [];
  let counter = 0;
  SECTION_ORDER.forEach((sec: DaySection) => {
    const secItems = activeItems.filter((it) => sectionOf(it) === sec);
    if (secItems.length === 0) return;
    const cards = secItems.map((it) => {
      counter += 1;
      return formatSingleItemToLine(it, options, counter);
    });
    blocks.push(`━━ ${SECTION_META[sec].label} ━━\n${cards.join(separator)}`);
  });

  const body = blocks.length > 0 ? blocks.join('\n\n') : '（本日尚無排定行程）';

  const footerLines: string[] = [];
  const { dutyRoster, commandPostRoster } = doc;
  if (dutyRoster?.unitCommander || dutyRoster?.dutyOfficer) {
    footerLines.push('🌟留職編組');
    if (dutyRoster.unitCommander) footerLines.push(`留守主官：${dutyRoster.unitCommander}`);
    if (dutyRoster.dutyOfficer) footerLines.push(`值日官：${dutyRoster.dutyOfficer}`);
  }
  if (commandPostRoster?.commander || commandPostRoster?.seniorOfficer || commandPostRoster?.controller) {
    if (footerLines.length > 0 && !options.compact) footerLines.push('');
    footerLines.push('🌟防衛部戰情中心');
    if (commandPostRoster.commander) footerLines.push(`留守主官：${commandPostRoster.commander}`);
    if (commandPostRoster.seniorOfficer) footerLines.push(`戰情中心高勤官：${commandPostRoster.seniorOfficer}`);
    if (commandPostRoster.controller) footerLines.push(`指管長：${commandPostRoster.controller}`);
  }

  return [`${header}\n${summary}`, body, footerLines.join('\n')].filter(Boolean).join('\n\n');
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

  const diffs: string[] = [];
  if (oldTime !== newTime) {
    diffs.push(`時間改為 ${newTime}`);
  }
  if (before.title !== after.title) {
    diffs.push(`名稱調整為「${after.title}」`);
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
    diffs.push(`${newTime}「${after.title}」內容與人員配置更新`);
  }

  return `⚠️【${mmdd} 工管表異動通報】原 ${oldTime}「${before.title}」➡️ 異動為：${diffs.join('；')}，請相關單位與人員配合辦理。`;
}
