import type { ScheduleItem } from '../types/schedule';
import { stripDuplicateLeadingTime } from './lineFormatter';
import {
  buildTimeConfirmWarnings,
  createBlankUnifiedItem,
  isTimeUnconfirmed,
  isValidHhmm,
  KIND_META,
  newItemId,
  rawTimeOf,
  remarkOf,
  toUnified,
} from './unified';

export function isCopyableScheduleItem(it: ScheduleItem): boolean {
  return it.isEnabled !== false && it.reviewStatus !== 'rejected';
}

export function makeScheduleDupSignature(it: ScheduleItem): string {
  const u = toUnified(it);
  const timeKey = u.startTime ? u.startTime : u.endTime ? `~${u.endTime}` : 'TBD';
  const cleanTitle = (stripDuplicateLeadingTime(it.title || '', u.startTime, u.endTime) || it.title || '')
    .replace(/\s+/g, '')
    .toLowerCase();
  return `${timeKey}|${cleanTitle}`;
}

/**
 * 將來源日期的單筆行程安全複製成目標日期的新行程：
 * - 產生全新 id 與巢狀子項目 id（絕不覆蓋目標日既有行程，也不影響來源日）
 * - 不複製審核／退回／待審狀態、鎖表狀態、填報人 token 或舊衝突註記
 */
export function cloneScheduleItemToDate(
  src: ScheduleItem,
  targetDate: string,
  sortOrder: number,
  now: number
): ScheduleItem {
  const u = toUnified(src);
  const kind = u.kind;
  const base = createBlankUnifiedItem(targetDate, kind);
  const deep = JSON.parse(JSON.stringify(src)) as ScheduleItem;
  const unconfirmed = isTimeUnconfirmed(src);
  const hasValidStart = isValidHhmm(u.startTime);
  const startTime = hasValidStart ? u.startTime : '';
  const endTime = isValidHhmm(u.endTime) ? u.endTime : '';
  const cleanedTitle = (stripDuplicateLeadingTime(src.title || '', startTime, endTime) || src.title || '').trim();

  const vehicleGroups = Array.isArray(deep.vehicleGroups)
    ? deep.vehicleGroups.map((vg, gi) => ({
        ...vg,
        id: `vg-${now}-${gi}-${Math.random().toString(36).slice(2, 6)}`,
        vehicles: Array.isArray(vg.vehicles)
          ? vg.vehicles.map((v, vi) => ({
              ...v,
              id: `veh-${now}-${gi}-${vi}-${Math.random().toString(36).slice(2, 6)}`,
            }))
          : [],
      }))
    : [];

  const preTimes = Array.isArray(deep.preTimes)
    ? deep.preTimes.map((pt, pi) => ({
        ...pt,
        id: `pt-${now}-${pi}-${Math.random().toString(36).slice(2, 6)}`,
      }))
    : [];

  const guardShifts = Array.isArray(deep.guardShifts)
    ? deep.guardShifts.map((gs, si) => ({
        ...gs,
        id: `gs-${now}-${si}-${Math.random().toString(36).slice(2, 6)}`,
      }))
    : [];

  return {
    ...base,
    id: newItemId(),
    date: targetDate,
    reviewStatus: 'approved',
    isEnabled: true,
    isRoutineBase: false,
    source: 'inherited',
    reporter: undefined,
    conflictAck: undefined,
    rawTextOverride: undefined,
    diagnosticWarnings: unconfirmed ? buildTimeConfirmWarnings(rawTimeOf(src)) : [],
    kind,
    categoryIcon: deep.categoryIcon || KIND_META[kind].icon,
    startTime,
    endTime,
    customTimeLabel: !hasValidStart && src.customTimeLabel?.trim() ? src.customTimeLabel.trim() : undefined,
    customEndTimeLabel: !endTime && src.customEndTimeLabel?.trim() ? src.customEndTimeLabel.trim() : undefined,
    durationMinutes: u.durationMinutes ?? undefined,
    isTBD: !hasValidStart,
    sortOrder,
    title: cleanedTitle,
    routeMode: deep.routeMode === 'route' ? 'route' : 'venue',
    locations: Array.isArray(deep.locations) ? deep.locations : [],
    preTimes,
    vips: Array.isArray(deep.vips) ? deep.vips : [],
    host: deep.host ? { ...deep.host } : undefined,
    convenor: deep.convenor ? { ...deep.convenor } : undefined,
    attendees: [...u.attendees],
    carryItems: [...u.carryItems],
    needVehicle: u.needVehicle,
    vehicleStatus: u.vehicleStatus,
    manpower: deep.manpower || base.manpower,
    guardShifts,
    vehicleGroups,
    documents: Array.isArray(deep.documents) ? deep.documents : [],
    tools: Array.isArray(deep.tools) ? deep.tools : [],
    uniforms: Array.isArray(deep.uniforms) ? deep.uniforms : [],
    extraNotes: Array.isArray(deep.extraNotes) ? deep.extraNotes : [],
    attachmentImages: Array.isArray(deep.attachmentImages) ? deep.attachmentImages : [],
    remark: remarkOf(src),
    createdAt: now,
    updatedAt: now,
  };
}
