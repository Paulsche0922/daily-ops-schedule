import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import type { DailyScheduleDoc, PostApprovalTag, ScheduleItem } from '../types/schedule';
import {
  isValidHhmm,
  SECTION_META,
  remarkOf,
  SECTION_ORDER,
  sectionOf,
  sortByTime,
  toUnified,
  type DaySection,
} from './unified';
import { rosterTextOf } from './rosterParser';
import { formatItemShortDate, roleTopSquareOf, stripScheduleEmojis } from './roleBadge';
import { computeDayApprovalView } from './scheduleDiff';

dayjs.locale('zh-tw');

export interface LineFormatOptions {
  style?: 'detailed' | 'classic';
  includePhone: boolean;
  compact: boolean;
  markPending?: boolean;
  /** 是否在每筆行程前加上日期（MM/DD）；預設 false（日期保留在工管表表頭，不於每筆時間前重複顯示） */
  includeDate?: boolean;
  postApprovalTag?: PostApprovalTag;
  /** 核定後異動說明（用於【更新】／【取消】在 LINE 訊息標明哪裡修改或取消原因） */
  postApprovalChangeNote?: string;
  /** 當畫面啟用篩選／搜尋時，傳入當日完整項目供整日核定狀態比對 */
  allDayItems?: ScheduleItem[];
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
 * 每筆行程開頭為「單一最高層級方塊（🟥 防衛部高勤 ＞ 🟧 營級 ＞ 🟨 連級；都沒有才用 ⬛️）＋時間＋行程名稱」，
 * 方塊與時間之間留一格空白（日期保留於整份工管表表頭，不重複顯示），其餘 Emoji 一律移除，完整保留行程文字。
 */
export function formatSingleItemToLine(
  item: ScheduleItem,
  options: LineFormatOptions = { style: 'detailed', includePhone: false, compact: false }
): string {
  const effectiveTag: PostApprovalTag | undefined =
    options.postApprovalTag || (item.cancelledAfterApproval ? 'CANCELLED' : undefined);

  const tagPrefix =
    effectiveTag === 'NEW'
      ? '【NEW】'
      : effectiveTag === 'UPDATED'
        ? '【更新】'
        : effectiveTag === 'CANCELLED'
          ? '【取消】'
          : '';

  const u = toUnified(item);
  const cleanText = (v: string | undefined | null) => stripScheduleEmojis(v || '').trim();
  const has = (v: string | undefined | null) => {
    const t = cleanText(v);
    return t !== '' && t !== '無';
  };

  const square = roleTopSquareOf(item);
  const itemShortDate = formatItemShortDate(item.date);
  const shortDate = options.includeDate === true ? itemShortDate : '';
  const leadPrefix = shortDate ? `${square} ${shortDate}` : square;

  const rawTitleClean = cleanText(item.title);
  const cleanedTitle = stripDuplicateLeadingTime(rawTitleClean, u.startTime, u.endTime);
  const displayTitle = cleanedTitle || rawTitleClean || '（未填名稱）';
  const locSep = item.routeMode === 'route' ? ' → ' : '、';
  const locText = cleanText(formatLocationsSmart(u.locations, locSep));

  if (effectiveTag === 'CANCELLED') {
    const cancelReason = cleanText(
      options.postApprovalChangeNote ||
        (item.cancelledAfterApproval?.movedToDate
          ? `已改期移至 ${dayjs(item.cancelledAfterApproval.movedToDate).format('MM/DD')}`
          : item.cancelledAfterApproval?.reason || '原核定項目已取消')
    );
    const cancelledLines = [`${leadPrefix} ${u.timeLabel} 【取消】${displayTitle}`];
    if (has(locText)) cancelledLines.push(`地點：${locText}`);
    cancelledLines.push(`異動：${cancelReason}`);
    return cancelledLines.join('\n');
  }

  if (item.rawTextOverride && item.rawTextOverride.trim()) {
    const cleanedRaw = item.rawTextOverride
      .trim()
      .replace(/^\d{1,2}\s*[.、．)）]\s*/, '')
      .split(/\r?\n/)
      .map((line) => stripScheduleEmojis(line).replace(/\s+$/, ''))
      .join('\n')
      .trim();
    const withoutDupDate = itemShortDate
      ? cleanedRaw.replace(new RegExp(`^${itemShortDate.replace('/', '\\/')}\\s+`), '')
      : cleanedRaw;
    const out = `${leadPrefix} ${tagPrefix}${withoutDupDate}`;
    if (effectiveTag === 'UPDATED' && has(options.postApprovalChangeNote)) {
      return `${out}\n異動：${cleanText(options.postApprovalChangeNote)}`;
    }
    return out;
  }

  const lines: string[] = [];
  const listText = (arr: string[]) => arr.map(cleanText).filter(has).join('、');

  lines.push(`${leadPrefix} ${u.timeLabel} ${tagPrefix}${displayTitle}`);
  if (effectiveTag === 'UPDATED' && has(options.postApprovalChangeNote)) {
    lines.push(`異動：${cleanText(options.postApprovalChangeNote)}`);
  }
  if (has(locText)) lines.push(`地點：${locText}`);
  if (has(u.host)) lines.push(`主持長官：${cleanText(u.host)}`);

  let convenor = cleanText(u.convenorName);
  if (has(convenor)) {
    const unit = cleanText(u.convenorUnit);
    if (has(unit) && !convenor.includes(unit)) convenor = `${unit} ${convenor}`;
    if (options.includePhone && u.convenorPhone) convenor += `（${cleanText(u.convenorPhone)}）`;
    lines.push(`承辦人：${convenor}`);
  }
  const attendeesText = listText(u.attendees);
  if (attendeesText) lines.push(`與會人員：${attendeesText}`);
  const carryText = listText(u.carryItems);
  if (carryText) lines.push(`攜帶物品：${carryText}`);

  // 派車：只有需要派車才輸出；車號待補或未確認顯示單行摘要，確認後依車型統計台數與明細
  if (u.needVehicle) {
    if (u.vehicleStatus === 'plate_tbd') {
      lines.push('派車：需要（車號待補）');
    } else if (u.vehicleStatus === 'pending' || u.vehicles.length === 0) {
      lines.push('派車：需要（車輛資料暫定）');
    } else {
      lines.push(`派車：${cleanText(formatVehicleSummary(u.vehicles))}`);
      for (const v of u.vehicles) {
        const cmdPhone = options.includePhone && v.commanderPhone ? `(${cleanText(v.commanderPhone)})` : '';
        const drvPhone = options.includePhone && v.driverPhone ? `(${cleanText(v.driverPhone)})` : '';
        const plate = cleanText(v.plate) || '車號待補';
        const vType = cleanText(v.vehicleType);
        const unit = cleanText(v.custodianUnit);
        const cmd = cleanText(v.commander);
        const drv = cleanText(v.driver);
        const note = cleanText(v.note);
        const segs = [
          `${plate}${has(vType) ? `（${vType}）` : ''}`,
          has(unit) ? unit : '',
          has(cmd) ? `車長：${cmd}${cmdPhone}` : '',
          has(drv) ? `駕駛：${drv}${drvPhone}` : '',
          has(note) ? note : '',
        ].filter(Boolean);
        lines.push(`　- ${segs.join('｜')}`);
        const asm = cleanText(v.assemblyPoint);
        const dest = cleanText(v.destination);
        if (has(asm) && has(dest)) lines.push(`　　集合點：${asm} → ${dest}`);
        else if (has(asm)) lines.push(`　　集合點：${asm}`);
        else if (has(dest)) lines.push(`　　前往：${dest}`);
      }
    }
  }

  // 備註（選填、多行）：有填才輸出，固定放在該筆末尾
  const remark = remarkOf(item);
  if (has(remark)) {
    const rLines = remark
      .split(/\r?\n/)
      .map((l) => cleanText(l))
      .filter(Boolean);
    rLines.forEach((l, i) => lines.push(i === 0 ? `備註：${l}` : `　${l}`));
  }

  return lines.join('\n');
}

/**
 * 完整全日工管表匯出：
 * - 已核定且無異動：標題標示【已核定】並列出最後審核人
 * - 核定後有異動：標題標示【RENEW】，列出原審核人與異動統計，並逐筆標示【NEW】、【更新】、【取消】
 */
export function formatDailyScheduleToLine(
  doc: DailyScheduleDoc,
  items: ScheduleItem[],
  options: LineFormatOptions = { style: 'detailed', includePhone: false, compact: false }
): string {
  const d = dayjs(doc.date);
  const baseItems = options.allDayItems ?? items;
  const approvalView = computeDayApprovalView(doc, baseItems);

  // 若呼叫端傳入的是篩選後的子集（options.allDayItems 存在且長度不同），僅輸出篩選命中的項目；否則輸出完整 displayItems（含補回之【取消】項目）
  const targetItems = options.allDayItems
    ? sortByTime(items.filter((it) => it.isEnabled && it.reviewStatus !== 'rejected'))
    : approvalView.displayItems;

  const headerLines: string[] = [];
  if (approvalView.state === 'approved' && approvalView.approval) {
    headerLines.push(`${d.format('YYYY/MM/DD')}（${d.format('dd')}）工管表【已核定】`);
    headerLines.push(
      `最後審核人：${stripScheduleEmojis(approvalView.approval.approvedByName).trim()}（${dayjs(approvalView.approval.approvedAt).format('MM/DD HH:mm')}）`
    );
  } else if (approvalView.state === 'renew' && approvalView.approval) {
    headerLines.push(`${d.format('YYYY/MM/DD')}（${d.format('dd')}）工管表【RENEW】`);
    const diffParts = [
      approvalView.newCount > 0 ? `【NEW】新增${approvalView.newCount}` : '',
      approvalView.updatedCount > 0 ? `【更新】修改${approvalView.updatedCount}` : '',
      approvalView.cancelledCount > 0 ? `【取消】刪除${approvalView.cancelledCount}` : '',
      approvalView.reorderedAfterApproval && approvalView.updatedCount === 0 ? '順序調整' : '',
    ].filter(Boolean);
    headerLines.push(
      `核定後有異動（原審核人：${stripScheduleEmojis(approvalView.approval.approvedByName).trim()}${diffParts.length ? `｜${diffParts.join('、')}` : ''}）`
    );
  } else {
    headerLines.push(`${d.format('YYYY/MM/DD')}（${d.format('dd')}）工管表`);
  }
  const header = headerLines.join('\n');

  const separator = options.compact ? '\n' : '\n\n';
  const blocks: string[] = [];
  SECTION_ORDER.forEach((sec: DaySection) => {
    const secItems = targetItems.filter((it) => sectionOf(it) === sec);
    if (secItems.length === 0) return;
    const cards = secItems.map((it) =>
      formatSingleItemToLine(it, {
        ...options,
        postApprovalTag: approvalView.itemTags[it.id],
        postApprovalChangeNote: approvalView.itemChangeNotes[it.id],
      })
    );
    blocks.push(`━━ ${SECTION_META[sec].label} ━━\n${cards.join(separator)}`);
  });

  const body = blocks.length > 0 ? blocks.join('\n\n') : '（本日尚無排定行程）';

  const rawFooter = rosterTextOf(doc, options.compact);
  const footer = rawFooter
    ? rawFooter
        .split('\n')
        .map((line) => stripScheduleEmojis(line).replace(/\s+$/, ''))
        .join('\n')
        .trim()
    : '';

  return [header, body, footer].filter(Boolean).join('\n\n');
}

/**
 * 多日區間（如 7 日綜整／搜尋結果）轉 LINE 純文字，與單日工管表採用完全相同的四色方塊與去 Emoji 格式。
 */
export function formatScheduleRangeToLine(
  groups: {
    date: string;
    items: ScheduleItem[];
    itemTags?: Record<string, PostApprovalTag>;
    itemChangeNotes?: Record<string, string>;
  }[],
  options: LineFormatOptions = { style: 'detailed', includePhone: false, compact: false }
): string {
  const nonEmpty = groups.filter((g) => g.items.length > 0);
  if (nonEmpty.length === 0) return '';
  const separator = options.compact ? '\n' : '\n\n';
  return nonEmpty
    .map((g) => {
      const header = `━━ ${dayjs(g.date).format('YYYY/MM/DD（dd）')} ━━`;
      const body = g.items
        .map((it) =>
          formatSingleItemToLine(it, {
            ...options,
            postApprovalTag: g.itemTags?.[it.id],
            postApprovalChangeNote: g.itemChangeNotes?.[it.id],
          })
        )
        .join(separator);
      return `${header}\n${body}`;
    })
    .join('\n\n');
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

  return `【${mmdd} 工管表異動通報】原 ${oldTime}「${beforeTitle}」→ 異動為：${diffs.join('；')}，請相關單位與人員配合辦理。`;
}
