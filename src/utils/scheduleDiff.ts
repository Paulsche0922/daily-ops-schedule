import dayjs from 'dayjs';
import type {
  ApprovalRecord,
  ApprovedItemSnapshot,
  DailyScheduleDoc,
  ItemChangeRecord,
  PostApprovalTag,
  ScheduleDepartureNotice,
  ScheduleItem,
  VehicleStatus,
} from '../types/schedule';
import { stripDuplicateLeadingTime } from './lineFormatter';
import {
  createBlankUnifiedItem,
  isTimeUnconfirmed,
  KIND_META,
  normalizeUndeterminedTimeLabel,
  rawTimeOf,
  remarkOf,
  sortByTime,
  toUnified,
} from './unified';

function normalizeSnapTimeLabel(label: string | undefined): string {
  const t = (label || '').trim();
  if (!t) return '待定';
  return normalizeUndeterminedTimeLabel(t) || t;
}

function normalizeSnapUnconfirmedRaw(val: string | undefined): string {
  const raw = (val || '').replace(/^UNCONFIRMED:/, '').trim();
  if (!raw || normalizeUndeterminedTimeLabel(raw) === '待定') return '';
  return raw;
}

function shortClip(text: string, max = 28): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  if (!oneLine) return '無';
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}

function formatConvenorSnap(s: Pick<ApprovedItemSnapshot, 'convenorUnit' | 'convenorName' | 'convenorPhone'>): string {
  if (!s.convenorName) return '無';
  const base =
    s.convenorUnit && !s.convenorName.includes(s.convenorUnit)
      ? `${s.convenorUnit} ${s.convenorName}`
      : s.convenorName;
  return s.convenorPhone ? `${base}(${s.convenorPhone})` : base;
}

function snapVehicleStatus(s: Pick<ApprovedItemSnapshot, 'needVehicle' | 'vehicleStatus' | 'vehicles'>): VehicleStatus {
  if (
    s.vehicleStatus === 'none' ||
    s.vehicleStatus === 'pending' ||
    s.vehicleStatus === 'plate_tbd' ||
    s.vehicleStatus === 'confirmed'
  ) {
    return s.vehicleStatus;
  }
  if (!s.needVehicle) return 'none';
  return s.vehicles.length > 0 ? 'confirmed' : 'pending';
}

function formatVehicleSnap(s: Pick<ApprovedItemSnapshot, 'needVehicle' | 'vehicleStatus' | 'vehicles'>): string {
  const status = snapVehicleStatus(s);
  if (status === 'none') return '不派車';
  if (status === 'plate_tbd') return '需要（車號待補）';
  if (status === 'pending' || !s.vehicles.length) return '需要（車輛資料暫定）';
  return s.vehicles
    .map((v) => `${v.plate || '待補'}${v.vehicleType ? `(${v.vehicleType})` : ''}`)
    .join('、');
}

export function buildCanonicalSnapshot(item: ScheduleItem): ApprovedItemSnapshot {
  const u = toUnified(item);
  const cleanTitle = (stripDuplicateLeadingTime(item.title || '', u.startTime, u.endTime) || item.title || '').trim();
  const locations = (u.locations || []).map((x) => x.trim()).filter(Boolean);
  const routeMode = locations.length > 1 && item.routeMode === 'route' ? 'route' : 'venue';
  const attendees = (u.attendees || []).map((x) => x.trim()).filter(Boolean);
  const carryItems = (u.carryItems || []).map((x) => x.trim()).filter(Boolean);
  const vehicles = u.needVehicle
    ? (u.vehicles || []).map((v) => ({
        plate: (v.plate || '').trim().toUpperCase(),
        vehicleType: (v.vehicleType || '').trim(),
        custodianUnit: (v.custodianUnit || '').trim(),
        commander: (v.commander || '').trim(),
        driver: (v.driver || '').trim(),
        assemblyPoint: (v.assemblyPoint || '').trim(),
        destination: (v.destination || '').trim(),
        note: (v.note || '').trim(),
      }))
    : [];
  const rawUnc = isTimeUnconfirmed(item) ? normalizeSnapUnconfirmedRaw(rawTimeOf(item)) : '';

  return {
    kind: u.kind,
    startTime: u.startTime,
    endTime: u.endTime,
    customTimeLabel:
      !u.startTime && item.customTimeLabel?.trim()
        ? normalizeUndeterminedTimeLabel(item.customTimeLabel)
        : undefined,
    customEndTimeLabel:
      !u.endTime && item.customEndTimeLabel?.trim()
        ? normalizeUndeterminedTimeLabel(item.customEndTimeLabel)
        : undefined,
    timeLabel: u.timeLabel,
    unconfirmedRawTime: rawUnc ? `UNCONFIRMED:${rawUnc}` : '',
    title: cleanTitle,
    routeMode,
    locations,
    host: u.host.trim(),
    convenorName: u.convenorName.trim(),
    convenorUnit: u.convenorUnit.trim(),
    convenorPhone: u.convenorPhone.trim(),
    attendees,
    carryItems,
    needVehicle: Boolean(u.needVehicle),
    ...(u.vehicleStatus === 'pending' || u.vehicleStatus === 'plate_tbd'
      ? { vehicleStatus: u.vehicleStatus }
      : {}),
    vehicles,
    remark: remarkOf(item).trim(),
  };
}

/** 計算單筆行程內容指紋（含時間標示，不含 sortOrder / updatedAt / lastChange 等內部欄位） */
export function contentFingerprint(item: ScheduleItem): string {
  const s = buildCanonicalSnapshot(item);
  return JSON.stringify(s);
}

export interface ScheduleItemDiffResult {
  changed: boolean;
  changedFields: string[];
  onlyTimeChanged: boolean;
  summary: string;
}

export function diffSnapshots(a: ApprovedItemSnapshot, b: ApprovedItemSnapshot): ScheduleItemDiffResult {
  const changedFields: string[] = [];
  const details: string[] = [];

  if (a.kind !== b.kind) {
    changedFields.push('類型');
    details.push(`${KIND_META[a.kind].label}→${KIND_META[b.kind].label}`);
  }
  const aTimeLabel = normalizeSnapTimeLabel(a.timeLabel);
  const bTimeLabel = normalizeSnapTimeLabel(b.timeLabel);
  if (
    a.startTime !== b.startTime ||
    a.endTime !== b.endTime ||
    aTimeLabel !== bTimeLabel ||
    normalizeSnapUnconfirmedRaw(a.unconfirmedRawTime) !== normalizeSnapUnconfirmedRaw(b.unconfirmedRawTime)
  ) {
    changedFields.push('時間');
    details.push(`${aTimeLabel}→${bTimeLabel}`);
  }
  if (a.title !== b.title) {
    changedFields.push('名稱');
    details.push(`「${a.title || '未填'}」→「${b.title || '未填'}」`);
  }
  if (a.routeMode !== b.routeMode || JSON.stringify(a.locations) !== JSON.stringify(b.locations)) {
    changedFields.push('地點');
    const sepA = a.routeMode === 'route' ? '➡️' : '、';
    const sepB = b.routeMode === 'route' ? '➡️' : '、';
    details.push(`地點「${shortClip(a.locations.join(sepA))}」→「${shortClip(b.locations.join(sepB))}」`);
  }
  if (a.host !== b.host) {
    changedFields.push('主持長官');
    details.push(`長官「${a.host || '無'}」→「${b.host || '無'}」`);
  }
  if (
    a.convenorName !== b.convenorName ||
    a.convenorUnit !== b.convenorUnit ||
    a.convenorPhone !== b.convenorPhone
  ) {
    changedFields.push('承辦人');
    details.push(`承辦「${formatConvenorSnap(a)}」→「${formatConvenorSnap(b)}」`);
  }
  if (JSON.stringify(a.attendees) !== JSON.stringify(b.attendees)) {
    changedFields.push('與會人員');
    details.push(`與會「${shortClip(a.attendees.join('、'))}」→「${shortClip(b.attendees.join('、'))}」`);
  }
  if (JSON.stringify(a.carryItems) !== JSON.stringify(b.carryItems)) {
    changedFields.push('攜帶物品');
    details.push(`物品「${shortClip(a.carryItems.join('、'))}」→「${shortClip(b.carryItems.join('、'))}」`);
  }
  if (
    a.needVehicle !== b.needVehicle ||
    snapVehicleStatus(a) !== snapVehicleStatus(b) ||
    JSON.stringify(a.vehicles) !== JSON.stringify(b.vehicles)
  ) {
    changedFields.push('派車');
    details.push(`${formatVehicleSnap(a)}→${formatVehicleSnap(b)}`);
  }
  if (a.remark !== b.remark) {
    changedFields.push('備註');
    details.push(`備註「${shortClip(a.remark)}」→「${shortClip(b.remark)}」`);
  }

  if (changedFields.length === 0) {
    return {
      changed: false,
      changedFields: [],
      onlyTimeChanged: false,
      summary: '',
    };
  }

  return {
    changed: true,
    changedFields,
    onlyTimeChanged: changedFields.length === 1 && changedFields[0] === '時間',
    summary: details.join('｜'),
  };
}

/** 比對儲存前後是否「真正修改」欄位內容；若完全未變動則 changed = false（未改動的存檔不標） */
export function diffScheduleItems(before: ScheduleItem, after: ScheduleItem): ScheduleItemDiffResult {
  return diffSnapshots(buildCanonicalSnapshot(before), buildCanonicalSnapshot(after));
}

export function buildEditChangeRecord(diff: ScheduleItemDiffResult, now = Date.now()): ItemChangeRecord {
  return {
    id: `chg-${now}-${Math.random().toString(36).slice(2, 6)}`,
    at: now,
    kind: diff.onlyTimeChanged ? 'time_changed' : 'updated',
    label: `修改${diff.changedFields.join('、')}`,
    ...(diff.summary ? { detail: diff.summary } : {}),
  };
}

/** 當已核定項目遭外部硬刪除時，從核定快照還原一筆【取消】佔位項目，確保刪除後不直接消失 */
export function reconstructCancelledItemFromSnapshot(
  date: string,
  id: string,
  snap: ApprovedItemSnapshot,
  cancelledAt: number,
  sortOrder = 999
): ScheduleItem {
  const base = createBlankUnifiedItem(date, snap.kind);
  return {
    ...base,
    id,
    date,
    kind: snap.kind,
    categoryIcon: KIND_META[snap.kind].icon,
    startTime: snap.startTime,
    endTime: snap.endTime,
    customTimeLabel: snap.customTimeLabel,
    customEndTimeLabel: snap.customEndTimeLabel,
    isTBD: !snap.startTime,
    sortOrder,
    title: snap.title,
    routeMode: snap.routeMode,
    locations: [...snap.locations],
    host: snap.host ? { rankName: snap.host } : undefined,
    convenor: snap.convenorName
      ? {
          rankName: snap.convenorName,
          unit: snap.convenorUnit || undefined,
          phone: snap.convenorPhone || undefined,
        }
      : undefined,
    attendees: [...snap.attendees],
    carryItems: [...snap.carryItems],
    needVehicle: snap.needVehicle,
    vehicleStatus: snapVehicleStatus(snap),
    remark: snap.remark,
    cancelledAfterApproval: {
      at: cancelledAt,
      reason: '原核定項目已取消',
    },
    lastChange: {
      id: `chg-cancel-${id}`,
      at: cancelledAt,
      kind: 'cancelled',
      label: '核定後刪除（已取消）',
    },
    createdAt: cancelledAt,
    updatedAt: cancelledAt,
  };
}

export interface DayApprovalView {
  /**
   * - unapproved: 尚未核定
   * - approved: 已核定且當下內容與核定快照一致（顯示【已核定】）
   * - renew: 核定後有新增／修改／取消異動（顯示【RENEW】）
   */
  state: 'unapproved' | 'approved' | 'renew';
  approval: ApprovalRecord | null;
  /** 包含目前有效行程＋核定後保留之【取消】項目的排序清單 */
  displayItems: ScheduleItem[];
  /** 僅包含目前未取消的有效行程（供核定新版本時計數與快照） */
  liveActiveItems: ScheduleItem[];
  itemTags: Record<string, PostApprovalTag>;
  /** 各異動項目的具體異動說明（顯示於網頁反白卡片與 LINE 訊息） */
  itemChangeNotes: Record<string, string>;
  newCount: number;
  updatedCount: number;
  cancelledCount: number;
  reorderedAfterApproval: boolean;
  postApprovalDepartures: ScheduleDepartureNotice[];
  activeDepartures: ScheduleDepartureNotice[];
  resolvedChangesForNextApproval: string[];
}

export function computeDayApprovalView(
  doc: DailyScheduleDoc | null | undefined,
  rawItems: ScheduleItem[]
): DayApprovalView {
  const enabledItems = rawItems.filter((it) => it.isEnabled !== false && it.reviewStatus !== 'rejected');
  const allDepartures = doc?.departureNotices || [];
  const ap = doc?.approval || null;

  if (!ap) {
    const liveActiveItems = sortByTime(enabledItems.filter((it) => !it.cancelledAfterApproval));
    return {
      state: 'unapproved',
      approval: null,
      displayItems: liveActiveItems,
      liveActiveItems,
      itemTags: {},
      itemChangeNotes: {},
      newCount: 0,
      updatedCount: 0,
      cancelledCount: 0,
      reorderedAfterApproval: false,
      postApprovalDepartures: [],
      activeDepartures: allDepartures,
      resolvedChangesForNextApproval: [],
    };
  }

  // 保留所有有效項目，以及屬於原核定版本的【取消】項目；若某筆原核定項目被外部直接硬刪除，從 approvedSnapshots 補回【取消】列
  const keptItems: ScheduleItem[] = enabledItems.filter(
    (it) => !it.cancelledAfterApproval || it.id in ap.itemFingerprints
  );
  const presentIds = new Set(keptItems.map((it) => it.id));

  ap.orderedItemIds.forEach((approvedId, idx) => {
    if (!presentIds.has(approvedId) && ap.approvedSnapshots?.[approvedId]) {
      keptItems.push(
        reconstructCancelledItemFromSnapshot(
          doc?.date || dayjs().format('YYYY-MM-DD'),
          approvedId,
          ap.approvedSnapshots[approvedId],
          doc?.updatedAt || ap.approvedAt,
          (idx + 1) * 10
        )
      );
      presentIds.add(approvedId);
    }
  });

  const displayItems = sortByTime(keptItems);
  const liveActiveItems = displayItems.filter((it) => !it.cancelledAfterApproval);

  const itemTags: Record<string, PostApprovalTag> = {};
  const itemChangeNotes: Record<string, string> = {};
  let newCount = 0;
  let updatedCount = 0;
  let cancelledCount = 0;
  const resolvedChangesForNextApproval: string[] = [];

  for (const it of displayItems) {
    const u = toUnified(it);
    const cleanTitle = (
      stripDuplicateLeadingTime(it.title || '', u.startTime, u.endTime) ||
      it.title ||
      '未命名'
    ).trim();

    if (it.cancelledAfterApproval) {
      itemTags[it.id] = 'CANCELLED';
      cancelledCount += 1;
      const cancelNote = it.cancelledAfterApproval.movedToDate
        ? `已改期移至 ${dayjs(it.cancelledAfterApproval.movedToDate).format('MM/DD')}`
        : it.cancelledAfterApproval.reason || '原核定項目已取消';
      itemChangeNotes[it.id] = cancelNote;
      resolvedChangesForNextApproval.push(`取消【取消】：${u.timeLabel} ${cleanTitle}（${cancelNote}）`);
    } else if (!(it.id in ap.itemFingerprints)) {
      itemTags[it.id] = 'NEW';
      newCount += 1;
      const newNote =
        it.lastChange?.kind === 'moved_in'
          ? `${it.lastChange.label}${it.lastChange.detail ? `（${it.lastChange.detail}）` : ''}`
          : '核定後新增';
      itemChangeNotes[it.id] = newNote;
      resolvedChangesForNextApproval.push(`新增【NEW】：${u.timeLabel} ${cleanTitle}`);
    } else if (contentFingerprint(it) !== ap.itemFingerprints[it.id]) {
      itemTags[it.id] = 'UPDATED';
      updatedCount += 1;
      let editNote = '';
      const baseSnap = ap.approvedSnapshots?.[it.id];
      if (baseSnap) {
        const snapDiff = diffSnapshots(baseSnap, buildCanonicalSnapshot(it));
        if (snapDiff.changed) {
          editNote = `修改${snapDiff.changedFields.join('、')}${snapDiff.summary ? `（${snapDiff.summary}）` : ''}`;
        }
      }
      if (!editNote && it.lastChange) {
        editNote = `${it.lastChange.label}${it.lastChange.detail ? `（${it.lastChange.detail}）` : ''}`;
      }
      if (!editNote) editNote = '核定後修改內容';
      itemChangeNotes[it.id] = editNote;
      resolvedChangesForNextApproval.push(`修改【更新】：${u.timeLabel} ${cleanTitle}（${editNote}）`);
    } else if (it.lastChange && it.lastChange.at > ap.approvedAt && it.lastChange.kind === 'reordered') {
      itemTags[it.id] = 'UPDATED';
      updatedCount += 1;
      itemChangeNotes[it.id] = '調整同日順序';
      resolvedChangesForNextApproval.push(`調整順序【更新】：${u.timeLabel} ${cleanTitle}`);
    }
  }

  // 若舊版核定紀錄沒有 approvedSnapshots 且有項目被刪除
  const missingWithoutSnapshotIds = ap.orderedItemIds.filter((id) => !presentIds.has(id));
  if (missingWithoutSnapshotIds.length > 0) {
    cancelledCount += missingWithoutSnapshotIds.length;
    resolvedChangesForNextApproval.push(`取消已核定項目 ${missingWithoutSnapshotIds.length} 筆`);
  }

  const postApprovalDepartures = allDepartures.filter((d) => d.movedAt > ap.approvedAt);

  const reorderedAfterApproval =
    cancelledCount === 0 &&
    newCount === 0 &&
    liveActiveItems.map((i) => i.id).join(',') !== ap.orderedItemIds.join(',');

  if (reorderedAfterApproval && updatedCount === 0) {
    resolvedChangesForNextApproval.push('調整同日行程排序');
  }

  const hasDiffSinceApproval =
    newCount > 0 ||
    updatedCount > 0 ||
    cancelledCount > 0 ||
    postApprovalDepartures.length > 0 ||
    reorderedAfterApproval;

  return {
    state: hasDiffSinceApproval ? 'renew' : 'approved',
    approval: ap,
    displayItems,
    liveActiveItems,
    itemTags,
    itemChangeNotes,
    newCount,
    updatedCount,
    cancelledCount,
    reorderedAfterApproval,
    postApprovalDepartures,
    activeDepartures: postApprovalDepartures,
    resolvedChangesForNextApproval,
  };
}

/**
 * 判斷單筆行程是否應在網頁上「反白／高亮」顯示：
 * - 尚未核定前：一般修改不在主頁直接高亮（修改歷程收在卡片「展開」內，維持主頁乾淨）。
 * - 已核定後：僅針對核定後【NEW】、【更新】、【取消】的異動項目反白標示；重新核定後自動清除本輪標記與反白。
 */
export function isItemHighlightedOnWeb(
  _item: ScheduleItem,
  doc: DailyScheduleDoc | null | undefined,
  postApprovalTag?: PostApprovalTag
): boolean {
  return Boolean(doc?.approval && postApprovalTag);
}
