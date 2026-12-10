import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import type { DailyScheduleDoc, ScheduleItem } from '../types/schedule';
import {
  KIND_META,
  SECTION_META,
  kindOf,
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

const KNOWN_CAMP_PREFIX_RE =
  /^(南埔營區|復興北營區|大埔營區|內灣營區|營外地區)\s*[－\-—:：]\s*(.+)$/;

/**
 * 拆解「營區／區域前綴」與「精準集合位置」
 */
export function splitCampPrefix(rawLoc: string): { prefix: string; spot: string } {
  const trimmed = rawLoc.trim();
  const match = trimmed.match(KNOWN_CAMP_PREFIX_RE);
  if (!match) {
    return { prefix: '', spot: trimmed };
  }
  return { prefix: match[1], spot: match[2].trim() };
}

/**
 * 智慧精簡同營區連續地點：
 * 若前一站已是「南埔營區－104營舍前集合場」，下一站同為南埔營區時自動輸出「大操場司令台前」，不重複冠「南埔營區－」！
 * 若跨營區或前往營外地區（如「營外地區－成功彈庫」），則自動保留新區域前綴。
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
 * 固定順序：時間、地點、主持長官、承辦人、與會人員、攜帶物品、是否派車、持續時間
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
  const empty = (s: string, fallback = '無') => (s.trim() ? s : fallback);

  lines.push(`${num}${icon}【${u.kindLabel}】${displayTitle}`);
  lines.push(`🕘時間：${u.timeLabel}`);
  lines.push(`📍地點：${empty(locText, '待確認')}`);
  lines.push(`🎖主持長官：${empty(u.host)}`);

  let convenor = u.convenorName;
  if (convenor) {
    if (u.convenorUnit && !convenor.includes(u.convenorUnit)) convenor = `${u.convenorUnit} ${convenor}`;
    if (options.includePhone && u.convenorPhone) convenor += `（📞${u.convenorPhone}）`;
  }
  lines.push(`👤承辦人：${empty(convenor, '待確認')}`);
  lines.push(`👥與會人員：${empty(u.attendees.join('、'))}`);
  lines.push(`🎒攜帶物品：${empty(u.carryItems.join('、'))}`);

  if (!u.needVehicle) {
    lines.push('🚗派車：不需要');
  } else if (u.vehicles.length === 0) {
    lines.push('🚗派車：需要（車號待補）');
  } else {
    lines.push(`🚗派車：需要（${u.vehicles.length}車）`);
    for (const v of u.vehicles) {
      const cmdPhone = options.includePhone && v.commanderPhone ? `(${v.commanderPhone})` : '';
      const drvPhone = options.includePhone && v.driverPhone ? `(${v.driverPhone})` : '';
      const segs = [
        `${v.icon}${v.plate}${v.purpose ? `（${v.purpose}）` : ''}`,
        v.custodianUnit ? `${v.custodianUnit}保管` : '',
        v.commander ? `車長：${v.commander}${cmdPhone}` : '',
        v.driver ? `駕駛：${v.driver}${drvPhone}` : '',
        v.note?.trim() ? v.note.trim() : '',
      ].filter(Boolean);
      lines.push(`　▫️${segs.join('｜')}`);
    }
  }
  lines.push(`⏳持續時間：${empty(u.durationLabel, '未填')}`);

  // 舊資料的前置報到與律定事項 → 統一放在「備註」
  const notes: string[] = [];
  for (const pt of item.preTimes || []) {
    const segs = [pt.timeStr, pt.location ? `於「${pt.location}」集合` : '', pt.reportTo ? `向${pt.reportTo}報到` : '', pt.freeText]
      .filter(Boolean)
      .join('，');
    if (segs) notes.push(segs);
  }
  for (const note of item.extraNotes || []) {
    if (note.text.trim()) notes.push(note.text.trim());
  }
  for (const n of notes) lines.push(`📝備註：${n}`);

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
  (['morning', 'afternoon', 'evening', 'tbd'] as DaySection[]).forEach((sec) => {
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
