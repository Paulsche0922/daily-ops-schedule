import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import type { DailyScheduleDoc, ScheduleItem, VehicleGroup } from '../types/schedule';

dayjs.locale('zh-tw');

export interface LineFormatOptions {
  style: 'detailed' | 'classic';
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

function formatTimeLabel(item: ScheduleItem): string {
  if (item.isTBD || !item.startTime) return '時間待定';
  return item.endTime ? `${item.startTime}-${item.endTime}` : item.startTime;
}

function formatPerson(
  rankName: string,
  phone?: string,
  includePhone = false,
  rolePrefix = '',
  isVIP = false
): string {
  const star = isVIP ? '🌟' : '';
  const tel = includePhone && phone ? `（📞${phone}）` : '';
  return `${rolePrefix}${star}${rankName}${tel}`;
}

function formatVehicleGroups(groups: VehicleGroup[], includePhone: boolean, style: 'detailed' | 'classic'): string[] {
  const lines: string[] = [];

  for (const group of groups) {
    if (!group.vehicles.length) continue;
    if (group.groupTitle.trim()) {
      lines.push(`🔸${group.groupTitle.trim()}`);
    }

    for (const v of group.vehicles) {
      if (!v.plate.trim()) continue;
      const cmdPhone = includePhone && v.commanderPhone ? `(${v.commanderPhone})` : '';
      const drvPhone = includePhone && v.driverPhone ? `(${v.driverPhone})` : '';

      const unitDiff =
        v.custodianUnit && v.operatingUnit && v.custodianUnit !== v.operatingUnit
          ? `${v.custodianUnit}保管出車／${v.operatingUnit}執行`
          : v.custodianUnit
            ? `${v.custodianUnit}保管`
            : v.operatingUnit;

      if (style === 'classic' || group.displayStyle === 'inline') {
        const segs = [
          `${v.icon}${v.plate}${v.purpose ? `（${v.purpose}）` : ''}`,
          unitDiff ? `單位：${unitDiff}` : '',
          v.commander ? `車長：${v.commander}${cmdPhone}` : '',
          v.driver ? `駕駛：${v.driver}${drvPhone}` : '',
          v.note?.trim() ? `備註：${v.note.trim()}` : '',
        ].filter(Boolean);
        lines.push(segs.join('｜'));
      } else {
        const noteSuffix = v.note?.trim() ? `（${v.note.trim()}）` : '';
        lines.push(`${v.icon}車號：${v.plate}${v.purpose ? ` ${v.purpose}` : ''}${noteSuffix}`);
        if (unitDiff) {
          lines.push(`  ▫️調派：${unitDiff}`);
        }
        const crewSegs = [
          v.commander ? `車長：${v.commander}${cmdPhone}` : '',
          v.driver ? `駕駛：${v.driver}${drvPhone}` : '',
        ].filter(Boolean);
        if (crewSegs.length) {
          lines.push(`  ▫️${crewSegs.join('｜')}`);
        }
      }
    }
  }

  return lines;
}

/**
 * 單筆行程卡片轉 LINE 標準純文字
 */
export function formatSingleItemToLine(
  item: ScheduleItem,
  options: LineFormatOptions = { style: 'detailed', includePhone: false, compact: false }
): string {
  if (item.rawTextOverride && item.rawTextOverride.trim()) {
    return item.rawTextOverride.trim();
  }

  const lines: string[] = [];
  const timePart = formatTimeLabel(item);
  const pendingTag = options.markPending && item.reviewStatus === 'pending' ? '【⏳待審中】' : '';
  const displayTitle = item.title.trim() || '（請於上方填入任務名稱）';
  const locSep = item.routeMode === 'route' ? ' ➡️ ' : '、';
  const locText = formatLocationsSmart(item.locations, locSep);

  if (options.style === 'classic' && locText && item.routeMode === 'venue') {
    lines.push(`${item.categoryIcon}${timePart} ${pendingTag}${displayTitle}`);
    lines.push(`➡️${locText}`);
  } else {
    lines.push(`${item.categoryIcon}${timePart} ${pendingTag}${displayTitle}`);
    if (locText) {
      lines.push(item.routeMode === 'route' ? `➡️路線：${locText}` : `➡️地點：${locText}`);
    }
  }

  // 判斷主行程是否全數位於同一營區，若是則前置報到同營區時亦不重複營區名
  const mainPrefixes = Array.from(
    new Set(
      item.locations
        .map((l) => splitCampPrefix(l).prefix)
        .filter(Boolean)
    )
  );
  const singleMainCamp = mainPrefixes.length === 1 ? mainPrefixes[0] : '';

  // 前置報到提醒
  for (const pt of item.preTimes) {
    const segs: string[] = [];
    if (pt.timeStr) segs.push(pt.timeStr);
    if (pt.location) {
      const { prefix, spot } = splitCampPrefix(pt.location);
      const ptLocDisplay =
        prefix && singleMainCamp && prefix === singleMainCamp
          ? spot
          : pt.location.trim();
      segs.push(`於「${ptLocDisplay}」集合`);
    }
    if (pt.reportTo) {
      const tel = options.includePhone && pt.phone ? `(${pt.phone})` : '';
      segs.push(`向${pt.reportTo}${tel}報到`);
    }
    if (pt.freeText) segs.push(pt.freeText);
    if (segs.length > 0) {
      lines.push(`⏰${segs.join('，')}`);
    }
  }

  // 出席長官
  if (item.vips.length > 0) {
    lines.push(`🌟出席長官：${item.vips.join('、')}`);
  }

  // 主持人／召集人
  const leaders: string[] = [];
  if (item.host?.rankName) {
    leaders.push(
      formatPerson(
        item.host.rankName,
        item.host.phone,
        options.includePhone,
        item.host.rolePrefix || '主持人：',
        item.host.isVIP
      )
    );
  }
  if (item.convenor?.rankName) {
    leaders.push(
      formatPerson(
        item.convenor.rankName,
        item.convenor.phone,
        options.includePhone,
        item.convenor.rolePrefix || '召集人：',
        item.convenor.isVIP
      )
    );
  }
  if (leaders.length > 0) {
    lines.push(`👤${leaders.join('｜')}`);
  }

  // 兵力／公差配置
  const { manpower } = item;
  const crewSuffix = manpower.includeVehicleCrew ? '（包含車長駕駛）' : '';
  if (manpower.mode === 'quota' && manpower.quotaText.trim()) {
    lines.push(`👥人員：${manpower.quotaText.trim()}${crewSuffix}`);
  } else if (manpower.mode === 'per_unit') {
    const unitParts = Object.entries(manpower.unitCounts)
      .filter(([, count]) => count > 0)
      .map(([unit, count]) => `${unit}${count}員`);
    if (unitParts.length > 0) {
      const prefix = manpower.quotaText.trim() ? `${manpower.quotaText.trim()}｜` : '';
      lines.push(`👥公差：${prefix}${unitParts.join('、')}${crewSuffix}`);
    } else if (manpower.quotaText.trim()) {
      lines.push(`👥公差：${manpower.quotaText.trim()}${crewSuffix}`);
    }
  } else if (manpower.mode === 'named') {
    const namedLines: string[] = [];
    for (const [unit, list] of Object.entries(manpower.namedByUnit)) {
      if (!list || list.length === 0) continue;
      const peopleStr = list
        .map((p) => {
          const tel = options.includePhone && p.phone ? `(${p.phone})` : '';
          return `${p.rankName}${tel}`;
        })
        .join('、');
      namedLines.push(`${unit}：${peopleStr}`);
    }
    if (namedLines.length > 0) {
      lines.push(`👥指派名單${crewSuffix}：`);
      for (const nl of namedLines) {
        lines.push(`  ▫️${nl}`);
      }
    }
  }

  // 衛哨四班
  for (const gs of item.guardShifts) {
    const filledSlots = gs.slots.filter((s) => s.person.trim());
    if (filledSlots.length === 0) continue;
    if (gs.shiftTitle.trim()) {
      lines.push(`🔰${gs.shiftTitle.trim()}`);
    }
    for (const slot of filledSlots) {
      lines.push(`${slot.period}${slot.person.trim()}`);
    }
  }

  // 派車編組
  const vLines = formatVehicleGroups(item.vehicleGroups, options.includePhone, options.style);
  lines.push(...vLines);

  // 攜帶資料、工具、服裝
  if (item.documents.length > 0) {
    lines.push(`📄攜帶資料：${item.documents.join('、')}`);
  }
  if (item.tools.length > 0) {
    lines.push(`🛠️器材工具：${item.tools.join('、')}`);
  }
  if (item.uniforms.length > 0) {
    lines.push(`👕服裝規定：${item.uniforms.join('、')}`);
  }

  // 律定事項
  for (const note of item.extraNotes) {
    if (note.text.trim()) {
      lines.push(`${note.icon || '⚠️'}${note.text.trim()}`);
    }
  }

  return lines.join('\n');
}

/**
 * 完整全日工管表匯出引擎
 */
export function formatDailyScheduleToLine(
  doc: DailyScheduleDoc,
  items: ScheduleItem[],
  options: LineFormatOptions = { style: 'detailed', includePhone: false, compact: false }
): string {
  const d = dayjs(doc.date);
  const weekday = d.format('dddd'); // 星期一 ~ 星期日
  const statusSuffix = doc.status === 'locked' ? '（已核定）' : '（彙整草稿）';
  const header = `🌟${d.format('YYYY年MM月DD日')} ${weekday} 工管表${statusSuffix}`;

  const activeItems = items.filter((it) => it.isEnabled && it.reviewStatus !== 'rejected');
  const cardBlocks = activeItems.map((it) => formatSingleItemToLine(it, options));

  const separator = options.compact ? '\n' : '\n\n';
  const body = cardBlocks.length > 0 ? cardBlocks.join(separator) : '（本日尚無排定勤務項目）';

  const footerLines: string[] = [];
  const { dutyRoster, commandPostRoster } = doc;
  if (dutyRoster.unitCommander || dutyRoster.dutyOfficer) {
    footerLines.push('🌟留職編組');
    if (dutyRoster.unitCommander) footerLines.push(`留守主官：${dutyRoster.unitCommander}`);
    if (dutyRoster.dutyOfficer) footerLines.push(`值日官：${dutyRoster.dutyOfficer}`);
  }
  if (
    commandPostRoster.commander ||
    commandPostRoster.seniorOfficer ||
    commandPostRoster.controller
  ) {
    if (footerLines.length > 0 && !options.compact) footerLines.push('');
    footerLines.push('🌟防衛部戰情中心');
    if (commandPostRoster.commander) footerLines.push(`留守主官：${commandPostRoster.commander}`);
    if (commandPostRoster.seniorOfficer) {
      footerLines.push(`戰情中心高勤官：${commandPostRoster.seniorOfficer}`);
    }
    if (commandPostRoster.controller) footerLines.push(`指管長：${commandPostRoster.controller}`);
  }

  return [header, body, footerLines.join('\n')].filter(Boolean).join('\n\n');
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
