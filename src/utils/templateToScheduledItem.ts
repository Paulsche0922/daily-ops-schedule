import type { SavedItemTemplate, ScheduleItem } from '../types/schedule';
import { computeEndTime, createBlankUnifiedItem, KIND_META, newItemId, vehicleStatusOf } from './unified';

export function templateToScheduledItem(tpl: SavedItemTemplate, targetDate: string, sortOrder: number, now: number): ScheduleItem {
  const kind = tpl.item.kind ?? 'task';
  const base = createBlankUnifiedItem(targetDate, kind);
  const cloned = JSON.parse(JSON.stringify(tpl.item || {})) as Partial<ScheduleItem>;
  const hasStart = Boolean(cloned.startTime && /^\d{4}$/.test(cloned.startTime));
  const startTime = hasStart ? cloned.startTime! : '';
  const endTime = cloned.endTime ?? (hasStart ? computeEndTime(startTime, cloned.durationMinutes) : '');
  const vehicleGroups = Array.isArray(cloned.vehicleGroups) ? cloned.vehicleGroups : [];
  const vehicleStatus = vehicleStatusOf({
    needVehicle: cloned.needVehicle,
    vehicleStatus: cloned.vehicleStatus,
    vehicleGroups,
  });
  return {
    ...base,
    ...cloned,
    id: newItemId(),
    date: targetDate,
    reviewStatus: 'approved',
    isEnabled: true,
    source: 'template',
    kind,
    categoryIcon: cloned.categoryIcon || KIND_META[kind].icon,
    title: (cloned.title || tpl.name || '').trim(),
    startTime,
    endTime,
    customTimeLabel: !hasStart && cloned.customTimeLabel?.trim() ? cloned.customTimeLabel.trim() : undefined,
    customEndTimeLabel: !endTime && cloned.customEndTimeLabel?.trim() ? cloned.customEndTimeLabel.trim() : undefined,
    isTBD: !hasStart,
    locations: Array.isArray(cloned.locations) ? cloned.locations : [],
    attendees: Array.isArray(cloned.attendees) ? cloned.attendees : [],
    carryItems: Array.isArray(cloned.carryItems) ? cloned.carryItems : [],
    vehicleGroups,
    needVehicle: vehicleStatus !== 'none',
    vehicleStatus,
    remark: cloned.remark || '',
    diagnosticWarnings:
      !hasStart && Array.isArray(cloned.diagnosticWarnings) ? cloned.diagnosticWarnings : [],
    sortOrder,
    createdAt: now,
    updatedAt: now,
  };
}
