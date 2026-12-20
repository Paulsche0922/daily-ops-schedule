import dayjs from 'dayjs';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  buildInitialDemoItems,
  createDefaultScheduleDoc,
  DEFAULT_SCENARIO_SNIPPETS,
} from '../data/defaultSeeds';
import { getDb, isCloudConnected, subscribeFirebaseMode } from '../lib/firebase';
import type {
  ApprovalHistoryEntry,
  ApprovalRecord,
  ApprovedItemSnapshot,
  AppSettingsConfig,
  DailyScheduleDoc,
  ItemChangeRecord,
  ScenarioSnippet,
  ScheduleDepartureNotice,
  ScheduleItem,
} from '../types/schedule';
import { stripDuplicateLeadingTime } from '../utils/lineFormatter';
import { sortScheduleItems } from '../utils/lineParser';
import { cloneScheduleItemToDate, isCopyableScheduleItem, makeScheduleDupSignature } from '../utils/scheduleClone';
import { buildCanonicalSnapshot, computeDayApprovalView, contentFingerprint } from '../utils/scheduleDiff';
import { newItemId, nextSortOrder, sortByTime, toUnified } from '../utils/unified';
import { verifyApproverPermission } from './approvalAuthService';

const LS_DOCS_KEY = 'daily_ops_schedule_docs_v1';
const LS_ITEMS_KEY = 'daily_ops_schedule_items_v1';
const LS_SETTINGS_KEY = 'daily_ops_settings_config_v1';
const LS_CUSTOM_TEMPLATES_KEY = 'daily_ops_custom_templates_v1';
const LS_SEEDED_FLAG = 'daily_ops_demo_seeded_v1';

const LS_CLIENT_TOKEN_KEY = 'daily_ops_client_token_v1';
const LS_REPORTER_PROFILE_KEY = 'daily_ops_reporter_profile_v1';
const LS_LAST_DRAFT_KEY = 'daily_ops_last_submit_draft_v1';
const SS_ADMIN_UNLOCKED_KEY = 'daily_ops_admin_unlocked_v1';

const localBus = new Set<() => void>();

function emitLocalChange(): void {
  localBus.forEach((fn) => fn());
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (
      e.key === LS_DOCS_KEY ||
      e.key === LS_ITEMS_KEY ||
      e.key === LS_SETTINGS_KEY ||
      e.key === LS_CUSTOM_TEMPLATES_KEY
    ) {
      emitLocalChange();
    }
  });
}

function stripUndefinedDeep<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function ensureLocalSeeded(): void {
  if (typeof window === 'undefined') return;
  if (window.localStorage.getItem(LS_SEEDED_FLAG)) return;

  const today = dayjs().format('YYYY-MM-DD');
  const tomorrow = dayjs().add(1, 'day').format('YYYY-MM-DD');
  const demoItemsMap = buildInitialDemoItems(today, tomorrow);

  const docsMap: Record<string, DailyScheduleDoc> = {
    [today]: createDefaultScheduleDoc(today, 'open'),
    [tomorrow]: createDefaultScheduleDoc(tomorrow, 'open'),
  };

  window.localStorage.setItem(LS_DOCS_KEY, JSON.stringify(docsMap));
  window.localStorage.setItem(LS_ITEMS_KEY, JSON.stringify(demoItemsMap));
  window.localStorage.setItem(LS_SEEDED_FLAG, '1');
}

function readLocalDocsMap(): Record<string, DailyScheduleDoc> {
  ensureLocalSeeded();
  try {
    const raw = window.localStorage.getItem(LS_DOCS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, DailyScheduleDoc>) : {};
  } catch {
    return {};
  }
}

function writeLocalDocsMap(map: Record<string, DailyScheduleDoc>): void {
  window.localStorage.setItem(LS_DOCS_KEY, JSON.stringify(map));
  emitLocalChange();
}

function readLocalItemsMap(): Record<string, ScheduleItem[]> {
  ensureLocalSeeded();
  try {
    const raw = window.localStorage.getItem(LS_ITEMS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, ScheduleItem[]>) : {};
  } catch {
    return {};
  }
}

function writeLocalItemsMap(map: Record<string, ScheduleItem[]>): void {
  window.localStorage.setItem(LS_ITEMS_KEY, JSON.stringify(map));
  emitLocalChange();
}

/**
 * 即時訂閱單日工管表主檔與行程陣列（自動在 Firestore onSnapshot 與 LocalStorage 間無縫切換）
 */
export function subscribeDailySchedule(
  date: string,
  onUpdate: (docData: DailyScheduleDoc, items: ScheduleItem[]) => void
): () => void {
  let activeCleanup: (() => void) | null = null;

  const attach = () => {
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }

    const db = getDb();
    if (db) {
      let latestDoc: DailyScheduleDoc = createDefaultScheduleDoc(date, 'open');
      let latestItems: ScheduleItem[] = [];

      const unsubDoc = onSnapshot(
        doc(db, 'schedules', date),
        (snap) => {
          if (snap.exists()) {
            const d = snap.data() as Partial<DailyScheduleDoc>;
            latestDoc = {
              ...createDefaultScheduleDoc(date, 'open'),
              ...d,
              date,
            };
          } else {
            latestDoc = createDefaultScheduleDoc(date, 'open');
          }
          onUpdate(latestDoc, latestItems);
        },
        (err) => {
          console.warn('[Firestore] schedules doc snapshot fallback:', err);
          const localDocs = readLocalDocsMap();
          const localItems = readLocalItemsMap();
          onUpdate(
            localDocs[date] || createDefaultScheduleDoc(date, 'open'),
            sortScheduleItems(localItems[date] || [])
          );
        }
      );

      const unsubItems = onSnapshot(
        collection(db, 'schedules', date, 'items'),
        (snap) => {
          const list: ScheduleItem[] = [];
          snap.forEach((docSnap) => {
            list.push(docSnap.data() as ScheduleItem);
          });
          latestItems = sortScheduleItems(list);
          onUpdate(latestDoc, latestItems);
        },
        (err) => {
          console.warn('[Firestore] items snapshot fallback:', err);
        }
      );

      activeCleanup = () => {
        unsubDoc();
        unsubItems();
      };
    } else {
      const pushLocal = () => {
        const docsMap = readLocalDocsMap();
        const itemsMap = readLocalItemsMap();
        const d = docsMap[date] || createDefaultScheduleDoc(date, 'open');
        const list = sortScheduleItems(itemsMap[date] || []);
        onUpdate(d, list);
      };
      pushLocal();
      localBus.add(pushLocal);
      activeCleanup = () => {
        localBus.delete(pushLocal);
      };
    }
  };

  attach();
  const unsubMode = subscribeFirebaseMode(attach);

  return () => {
    unsubMode();
    if (activeCleanup) activeCleanup();
  };
}

/**
 * 單次讀取指定日期的所有行程（直接查詢 items 子集合，避免 subscribeDailySchedule 主檔先回傳空陣列的競態問題）
 */
export async function fetchDailyScheduleItems(date: string): Promise<ScheduleItem[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  const db = getDb();
  if (db) {
    try {
      const snap = await getDocs(collection(db, 'schedules', date, 'items'));
      const list: ScheduleItem[] = [];
      snap.forEach((docSnap) => {
        list.push(docSnap.data() as ScheduleItem);
      });
      return sortScheduleItems(list);
    } catch (err) {
      console.warn('[Firestore] fetchDailyScheduleItems fallback to local:', err);
    }
  }
  const itemsMap = readLocalItemsMap();
  return sortScheduleItems(itemsMap[date] || []);
}

/**
 * 單次讀取指定日期的工管表主檔（含核定紀錄、核定歷史與移出異動提示）
 */
export async function fetchDailyScheduleDoc(date: string): Promise<DailyScheduleDoc> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return createDefaultScheduleDoc(dayjs().format('YYYY-MM-DD'), 'open');
  }
  const db = getDb();
  if (db) {
    try {
      const snap = await getDoc(doc(db, 'schedules', date));
      if (snap.exists()) {
        const d = snap.data() as Partial<DailyScheduleDoc>;
        return {
          ...createDefaultScheduleDoc(date, 'open'),
          ...d,
          date,
        };
      }
      return createDefaultScheduleDoc(date, 'open');
    } catch (err) {
      console.warn('[Firestore] fetchDailyScheduleDoc fallback to local:', err);
    }
  }
  const docsMap = readLocalDocsMap();
  return docsMap[date] || createDefaultScheduleDoc(date, 'open');
}

/**
 * 將已存在的會議／行程「只換日期」移到目標日期：
 * - 完整保留原項目的起訖時間（startTime / endTime / isTBD / durationMinutes）與所有欄位內容
 * - 原子性寫入：成功時只在目標日期新增一筆（不覆蓋目標既有資料）、從原日期移除原筆，並在原日期留下移出異動提示
 * - 若寫入前或寫入時失敗，完整回復／不變動原日期項目與目標日期既有資料
 */
export async function moveScheduleItemToDate(params: {
  sourceItem: ScheduleItem;
  targetDate: string;
  simulateFailure?: boolean;
}): Promise<{ movedItem: ScheduleItem; notice: ScheduleDepartureNotice }> {
  const sourceDate = params.sourceItem.date;
  const targetDate = params.targetDate;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(sourceDate) || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    throw new Error('日期格式無效，請重新選擇有效日期（YYYY-MM-DD）。');
  }
  if (sourceDate === targetDate) {
    throw new Error('目標日期與來源日期相同，請選擇其他日期。');
  }

  const [sourceItems, targetItems, sourceDoc] = await Promise.all([
    fetchDailyScheduleItems(sourceDate),
    fetchDailyScheduleItems(targetDate),
    fetchDailyScheduleDoc(sourceDate),
  ]);

  const persistedSource = sourceItems.find((x) => x.id === params.sourceItem.id);
  if (!persistedSource) {
    throw new Error('找不到來源日期的原項目，未變動任何資料。');
  }

  const simFailFromUrl =
    !isCloudConnected() &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('simMoveFail') === '1';

  if (params.simulateFailure || simFailFromUrl) {
    throw new Error('移動失敗：寫入目標日期時發生連線或儲存中斷，原日期項目與目標日既有資料皆未變動。');
  }

  const targetIdSet = new Set(targetItems.map((x) => x.id));
  let movedId = newItemId();
  while (targetIdSet.has(movedId) || movedId === persistedSource.id) {
    movedId = newItemId();
  }

  const now = Date.now();
  const u = toUnified(persistedSource);
  const cleanTitle = (
    stripDuplicateLeadingTime(persistedSource.title || '', u.startTime, u.endTime) ||
    persistedSource.title ||
    '未命名'
  ).trim();

  const moveRec: ItemChangeRecord = {
    id: `chg-${now}-${Math.random().toString(36).slice(2, 6)}`,
    at: now,
    kind: 'moved_in',
    label: `自 ${dayjs(sourceDate).format('MM/DD')} 移入`,
    detail: `原日期 ${dayjs(sourceDate).format('YYYY/MM/DD')}（保留原時間 ${u.timeLabel}）`,
  };

  const clonedBase = stripUndefinedDeep(persistedSource);
  delete clonedBase.cancelledAfterApproval;
  const movedItem: ScheduleItem = stripUndefinedDeep({
    ...clonedBase,
    id: movedId,
    date: targetDate,
    sortOrder: nextSortOrder(targetItems),
    reviewStatus: 'approved',
    isEnabled: true,
    lastChange: moveRec,
    changeHistory: [moveRec, ...(persistedSource.changeHistory || [])].slice(0, 30),
    updatedAt: now,
  });

  const wasApprovedOnSource = Boolean(
    sourceDoc.approval && persistedSource.id in sourceDoc.approval.itemFingerprints
  );

  const cancelMoveRec: ItemChangeRecord = {
    id: `chg-${now}-${Math.random().toString(36).slice(2, 6)}`,
    at: now,
    kind: 'cancelled',
    label: `已改期移至 ${dayjs(targetDate).format('MM/DD')}`,
  };

  const cancelledSourceItem: ScheduleItem | null = wasApprovedOnSource
    ? stripUndefinedDeep({
        ...persistedSource,
        cancelledAfterApproval: {
          at: now,
          reason: `已改期移至 ${dayjs(targetDate).format('MM/DD')}`,
          movedToDate: targetDate,
        },
        lastChange: cancelMoveRec,
        changeHistory: [cancelMoveRec, ...(persistedSource.changeHistory || [])].slice(0, 30),
        updatedAt: now,
      })
    : null;

  const notice: ScheduleDepartureNotice = {
    id: `dep-${now}-${Math.random().toString(36).slice(2, 6)}`,
    itemId: persistedSource.id,
    title: cleanTitle,
    timeLabel: u.timeLabel,
    kind: u.kind,
    fromDate: sourceDate,
    toDate: targetDate,
    movedAt: now,
  };

  const nextSourceDoc: DailyScheduleDoc = stripUndefinedDeep({
    ...sourceDoc,
    date: sourceDate,
    departureNotices: [notice, ...(sourceDoc.departureNotices || [])].slice(0, 50),
    updatedAt: now,
  });

  const db = getDb();
  if (db) {
    const batch = writeBatch(db);
    batch.set(doc(db, 'schedules', targetDate, 'items', movedItem.id), movedItem);
    if (cancelledSourceItem) {
      batch.set(doc(db, 'schedules', sourceDate, 'items', persistedSource.id), cancelledSourceItem);
    } else {
      batch.delete(doc(db, 'schedules', sourceDate, 'items', persistedSource.id));
    }
    batch.set(doc(db, 'schedules', sourceDate), nextSourceDoc, { merge: true });
    await batch.commit();
  }

  if (typeof window !== 'undefined') {
    const rawItemsBackup = window.localStorage.getItem(LS_ITEMS_KEY);
    const rawDocsBackup = window.localStorage.getItem(LS_DOCS_KEY);
    try {
      const itemsMap = readLocalItemsMap();
      const docsMap = readLocalDocsMap();
      const remainingSource = (itemsMap[sourceDate] || []).filter((x) => x.id !== persistedSource.id);
      itemsMap[sourceDate] = sortScheduleItems(
        cancelledSourceItem ? [...remainingSource, cancelledSourceItem] : remainingSource
      );
      const existingTarget = (itemsMap[targetDate] || []).filter((x) => x.id !== movedItem.id);
      itemsMap[targetDate] = sortScheduleItems([...existingTarget, movedItem]);
      docsMap[sourceDate] = nextSourceDoc;
      window.localStorage.setItem(LS_ITEMS_KEY, JSON.stringify(itemsMap));
      window.localStorage.setItem(LS_DOCS_KEY, JSON.stringify(docsMap));
      emitLocalChange();
    } catch (err) {
      if (rawItemsBackup !== null) window.localStorage.setItem(LS_ITEMS_KEY, rawItemsBackup);
      else window.localStorage.removeItem(LS_ITEMS_KEY);
      if (rawDocsBackup !== null) window.localStorage.setItem(LS_DOCS_KEY, rawDocsBackup);
      else window.localStorage.removeItem(LS_DOCS_KEY);
      throw err;
    }
  }

  return { movedItem, notice };
}

/**
 * 將既有行程「延續」到隔日或連續多日：
 * - 完整保留來源日期原項目不動（不刪除、不標【取消】、不寫入移出紀錄）
 * - 為每個目標日期建立獨立副本（不帶原核定狀態／異動標記；目標日若已核定會自動顯示【NEW】）
 * - 預設自動略過已存在相同簽章（同時間＋同標題）的日期，避免重複延續
 */
export async function extendScheduleItemToDates(params: {
  sourceItem: ScheduleItem;
  targetDates: string[];
  skipDuplicates?: boolean;
}): Promise<{ addedDates: string[]; skippedDates: string[]; createdItems: ScheduleItem[] }> {
  const sourceDate = params.sourceItem.date;
  const skipDuplicates = params.skipDuplicates ?? true;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(sourceDate)) {
    throw new Error('來源日期格式無效，無法延續行程。');
  }

  const uniqueTargets = Array.from(
    new Set(
      params.targetDates
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d !== sourceDate)
    )
  ).sort();

  if (uniqueTargets.length === 0) {
    throw new Error('請至少選擇一個不同於原日期的目標日期。');
  }
  if (uniqueTargets.length > 31) {
    throw new Error('單次最多延續 31 天，請縮短日期區間後再分批延續。');
  }

  const sourceItems = await fetchDailyScheduleItems(sourceDate);
  const persistedSource = sourceItems.find((x) => x.id === params.sourceItem.id);
  if (!persistedSource) {
    throw new Error('找不到來源日期的原項目，未新增任何資料。');
  }

  const sourceSig = makeScheduleDupSignature(persistedSource);
  const now = Date.now();
  const addedDates: string[] = [];
  const skippedDates: string[] = [];
  const createdItems: ScheduleItem[] = [];

  // 逐批讀取目標日既有項目並準備寫入
  for (let i = 0; i < uniqueTargets.length; i += 6) {
    const chunk = uniqueTargets.slice(i, i + 6);
    const loaded = await Promise.all(chunk.map(async (d) => ({ date: d, items: await fetchDailyScheduleItems(d) })));
    for (const { date: targetDate, items: targetItems } of loaded) {
      if (skipDuplicates) {
        const existingSigs = new Set(
          targetItems
            .filter((x) => !x.cancelledAfterApproval && isCopyableScheduleItem(x))
            .map(makeScheduleDupSignature)
        );
        if (existingSigs.has(sourceSig)) {
          skippedDates.push(targetDate);
          continue;
        }
      }
      const cloned = stripUndefinedDeep(
        cloneScheduleItemToDate(persistedSource, targetDate, nextSortOrder(targetItems), now)
      );
      createdItems.push(cloned);
      addedDates.push(targetDate);
    }
  }

  if (createdItems.length === 0) {
    return { addedDates, skippedDates, createdItems };
  }

  const db = getDb();
  if (db) {
    const batch = writeBatch(db);
    for (const it of createdItems) {
      batch.set(doc(db, 'schedules', it.date, 'items', it.id), it);
    }
    await batch.commit();
  }

  if (typeof window !== 'undefined') {
    const rawItemsBackup = window.localStorage.getItem(LS_ITEMS_KEY);
    try {
      const itemsMap = readLocalItemsMap();
      for (const it of createdItems) {
        const existing = (itemsMap[it.date] || []).filter((x) => x.id !== it.id);
        itemsMap[it.date] = sortScheduleItems([...existing, it]);
      }
      window.localStorage.setItem(LS_ITEMS_KEY, JSON.stringify(itemsMap));
      emitLocalChange();
    } catch (err) {
      if (rawItemsBackup !== null) window.localStorage.setItem(LS_ITEMS_KEY, rawItemsBackup);
      else window.localStorage.removeItem(LS_ITEMS_KEY);
      throw err;
    }
  }

  return { addedDates, skippedDates, createdItems };
}

/**
 * 刪除行程（支援核定後保留【取消】標示）：
 * - 若該日尚未核定、或該筆為核定後才新增的未核定草稿：直接移除
 * - 若該日已核定、且該筆屬於原已核定版本：保留原筆並標記為【取消】（cancelledAfterApproval），不直接消失！
 */
export async function cancelOrDeleteScheduleItems(
  date: string,
  itemIds: string[]
): Promise<{ cancelledCount: number; deletedCount: number }> {
  if (!itemIds.length) return { cancelledCount: 0, deletedCount: 0 };
  const [currentDoc, currentItems] = await Promise.all([
    fetchDailyScheduleDoc(date),
    fetchDailyScheduleItems(date),
  ]);
  const approvedFingerprints = currentDoc.approval?.itemFingerprints || null;
  const now = Date.now();
  const toSoftCancel: ScheduleItem[] = [];
  const toHardDelete: string[] = [];

  for (const id of itemIds) {
    const found = currentItems.find((x) => x.id === id);
    if (found && approvedFingerprints && id in approvedFingerprints) {
      const cancelRec: ItemChangeRecord = {
        id: `chg-${now}-${Math.random().toString(36).slice(2, 6)}`,
        at: now,
        kind: 'cancelled',
        label: '原核定項目已取消',
      };
      toSoftCancel.push(
        stripUndefinedDeep({
          ...found,
          cancelledAfterApproval: {
            at: now,
            reason: '原核定項目已取消',
          },
          lastChange: cancelRec,
          changeHistory: [cancelRec, ...(found.changeHistory || [])].slice(0, 30),
          updatedAt: now,
        })
      );
    } else {
      toHardDelete.push(id);
    }
  }

  await batchSaveDayItems(date, toSoftCancel, toHardDelete);
  return {
    cancelledCount: toSoftCancel.length,
    deletedCount: toHardDelete.length,
  };
}

/** 將核定後誤刪標為【取消】的項目恢復為正常行程 */
export async function restoreCancelledScheduleItem(item: ScheduleItem): Promise<void> {
  const clone = stripUndefinedDeep(item);
  delete clone.cancelledAfterApproval;
  const filteredHistory = (clone.changeHistory || []).filter((r) => r.kind !== 'cancelled');
  clone.changeHistory = filteredHistory.length > 0 ? filteredHistory : undefined;
  clone.lastChange = filteredHistory[0];
  await upsertScheduleItem(clone);
}

/**
 * 整日「已核定／重新核定」：
 * - 先通過 verifyApproverPermission() 驗證已輸入審核密碼登入，並記錄最後審核人（approvedByName）
 * - 對當下所有未取消的有效行程建立內容指紋與欄位快照（核定當下版本）
 * - 重新核定時自動將本輪【取消】項目歸檔移除、清除【NEW】／【更新】與【RENEW】標記，並保留完整歷史紀錄
 */
export async function approveDailySchedule(
  date: string,
  explicitApproverName?: string
): Promise<DailyScheduleDoc> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('日期格式無效，無法核定。');
  }
  const actor = await verifyApproverPermission(explicitApproverName);
  const [currentDoc, allItems] = await Promise.all([
    fetchDailyScheduleDoc(date),
    fetchDailyScheduleItems(date),
  ]);

  const enabledItems = allItems.filter((it) => it.isEnabled !== false && it.reviewStatus !== 'rejected');
  const softCancelledIds = enabledItems
    .filter((it) => Boolean(it.cancelledAfterApproval))
    .map((it) => it.id);
  const liveActiveItems = sortByTime(enabledItems.filter((it) => !it.cancelledAfterApproval));
  const prevView = computeDayApprovalView(currentDoc, allItems);
  const now = Date.now();
  const version = (currentDoc.approval?.version ?? 0) + 1;

  const itemFingerprints: Record<string, string> = {};
  const approvedSnapshots: Record<string, ApprovedItemSnapshot> = {};
  for (const it of liveActiveItems) {
    itemFingerprints[it.id] = contentFingerprint(it);
    approvedSnapshots[it.id] = buildCanonicalSnapshot(it);
  }
  const orderedItemIds = liveActiveItems.map((it) => it.id);
  const departureCountAtApproval = (currentDoc.departureNotices || []).length;

  const approval: ApprovalRecord = {
    version,
    approvedAt: now,
    approvedByUid: actor.uid,
    approvedByName: actor.displayName,
    approvedByRole: actor.roleLabel,
    itemFingerprints,
    approvedSnapshots,
    orderedItemIds,
    departureCountAtApproval,
    itemCount: liveActiveItems.length,
  };

  const resolvedChangesSummary =
    version === 1
      ? [`初次核定當下版本（共 ${liveActiveItems.length} 項）`]
      : prevView.resolvedChangesForNextApproval.length > 0
        ? prevView.resolvedChangesForNextApproval
        : [`重新確認核定當下版本（共 ${liveActiveItems.length} 項）`];

  const historyEntry: ApprovalHistoryEntry = {
    version,
    approvedAt: now,
    approvedByName: actor.displayName,
    approvedByRole: actor.roleLabel,
    itemCount: liveActiveItems.length,
    resolvedChangesSummary,
  };

  const nextDoc: DailyScheduleDoc = stripUndefinedDeep({
    ...currentDoc,
    date,
    status: 'locked',
    approvedAt: now,
    approval,
    approvalHistory: [historyEntry, ...(currentDoc.approvalHistory || [])].slice(0, 50),
    updatedAt: now,
  });

  if (softCancelledIds.length > 0) {
    await batchSaveDayItems(date, [], softCancelledIds);
  }
  await saveDailyScheduleDoc(nextDoc);
  return nextDoc;
}

export interface DaySummaryBadge {
  date: string;
  status: 'open' | 'locked';
  pendingCount: number;
  totalApprovedCount: number;
}

/**
 * 訂閱多日摘要狀態（供綜整人 7 日滾動工作台與首頁日期列顯示鎖表圖示與待審數量徽章）
 */
export function subscribeDateRangeSummaries(
  dates: string[],
  onUpdate: (summaries: Record<string, DaySummaryBadge>) => void
): () => void {
  let activeCleanup: (() => void) | null = null;
  const dateKey = dates.join(',');

  const attach = () => {
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }

    const targetDates = dateKey.split(',').filter(Boolean);
    const db = getDb();

    if (db) {
      const map: Record<string, DaySummaryBadge> = {};
      for (const d of targetDates) {
        map[d] = { date: d, status: 'open', pendingCount: 0, totalApprovedCount: 0 };
      }
      const unsubs: (() => void)[] = [];

      for (const d of targetDates) {
        unsubs.push(
          onSnapshot(doc(db, 'schedules', d), (snap) => {
            const status = snap.exists()
              ? ((snap.data() as Partial<DailyScheduleDoc>).status || 'open')
              : 'open';
            map[d] = { ...map[d], status };
            onUpdate({ ...map });
          })
        );
        unsubs.push(
          onSnapshot(collection(db, 'schedules', d, 'items'), (snap) => {
            let pendingCount = 0;
            let totalApprovedCount = 0;
            snap.forEach((s) => {
              const it = s.data() as ScheduleItem;
              if (it.reviewStatus === 'pending') pendingCount += 1;
              if (it.reviewStatus === 'approved' && it.isEnabled && !it.cancelledAfterApproval) {
                totalApprovedCount += 1;
              }
            });
            map[d] = { ...map[d], pendingCount, totalApprovedCount };
            onUpdate({ ...map });
          })
        );
      }

      activeCleanup = () => {
        unsubs.forEach((u) => u());
      };
    } else {
      const pushLocal = () => {
        const docsMap = readLocalDocsMap();
        const itemsMap = readLocalItemsMap();
        const out: Record<string, DaySummaryBadge> = {};
        for (const d of targetDates) {
          const list = itemsMap[d] || [];
          out[d] = {
            date: d,
            status: docsMap[d]?.status || 'open',
            pendingCount: list.filter((i) => i.reviewStatus === 'pending').length,
            totalApprovedCount: list.filter(
              (i) => i.reviewStatus === 'approved' && i.isEnabled && !i.cancelledAfterApproval
            ).length,
          };
        }
        onUpdate(out);
      };
      pushLocal();
      localBus.add(pushLocal);
      activeCleanup = () => {
        localBus.delete(pushLocal);
      };
    }
  };

  attach();
  const unsubMode = subscribeFirebaseMode(attach);

  return () => {
    unsubMode();
    if (activeCleanup) activeCleanup();
  };
}

/**
 * 儲存或更新單日工管表主檔（核定狀態、留職編組、戰情中心名單）
 */
export async function saveDailyScheduleDoc(docData: DailyScheduleDoc): Promise<void> {
  const nextDoc: DailyScheduleDoc = stripUndefinedDeep({
    ...docData,
    updatedAt: Date.now(),
  });

  // 同步寫入本地快取確保離線高可用
  const docsMap = readLocalDocsMap();
  docsMap[docData.date] = nextDoc;
  writeLocalDocsMap(docsMap);

  const db = getDb();
  if (db) {
    await setDoc(doc(db, 'schedules', docData.date), nextDoc, { merge: true });
  }
}

/**
 * 新增或更新單筆行程卡片
 */
export async function upsertScheduleItem(item: ScheduleItem): Promise<void> {
  const nextItem: ScheduleItem = stripUndefinedDeep({
    ...item,
    updatedAt: Date.now(),
  });

  const itemsMap = readLocalItemsMap();
  const list = itemsMap[item.date] ? [...itemsMap[item.date]] : [];
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx >= 0) {
    list[idx] = nextItem;
  } else {
    list.push(nextItem);
  }
  itemsMap[item.date] = sortScheduleItems(list);
  writeLocalItemsMap(itemsMap);

  const db = getDb();
  if (db) {
    await setDoc(doc(db, 'schedules', item.date, 'items', item.id), nextItem);
  }
}

/**
 * 批次寫入或覆寫單日行程（用於套用軟積木、繼承前一日、LINE 智慧匯入、一鍵全數核准）
 */
export async function batchSaveDayItems(
  date: string,
  itemsToUpsert: ScheduleItem[],
  itemIdsToDelete: string[] = []
): Promise<void> {
  const now = Date.now();
  const sanitized = itemsToUpsert.map((it) =>
    stripUndefinedDeep({
      ...it,
      date,
      updatedAt: now,
    })
  );

  const itemsMap = readLocalItemsMap();
  const deleteSet = new Set(itemIdsToDelete);
  const existing = (itemsMap[date] || []).filter((x) => !deleteSet.has(x.id));
  const mergedMap = new Map<string, ScheduleItem>();
  for (const ex of existing) mergedMap.set(ex.id, ex);
  for (const up of sanitized) mergedMap.set(up.id, up);
  itemsMap[date] = sortScheduleItems(Array.from(mergedMap.values()));
  writeLocalItemsMap(itemsMap);

  const db = getDb();
  if (db) {
    const batch = writeBatch(db);
    for (const delId of itemIdsToDelete) {
      batch.delete(doc(db, 'schedules', date, 'items', delId));
    }
    for (const up of sanitized) {
      batch.set(doc(db, 'schedules', date, 'items', up.id), up);
    }
    await batch.commit();
  }
}

/**
 * 刪除單筆行程卡片
 */
export async function deleteScheduleItem(date: string, itemId: string): Promise<void> {
  const itemsMap = readLocalItemsMap();
  itemsMap[date] = (itemsMap[date] || []).filter((x) => x.id !== itemId);
  writeLocalItemsMap(itemsMap);

  const db = getDb();
  if (db) {
    await deleteDoc(doc(db, 'schedules', date, 'items', itemId));
  }
}

/**
 * 搜尋歷史已核定行程（支援關鍵字模糊檢索任務名稱、地點、長官、工具、車號）
 */
export async function searchApprovedHistoryItems(keyword: string): Promise<ScheduleItem[]> {
  const qText = keyword.trim().toLowerCase();
  const collected = new Map<string, ScheduleItem>();

  // 1. 先納入本地快取中的所有已核定項目
  const localMap = readLocalItemsMap();
  for (const list of Object.values(localMap)) {
    for (const it of list) {
      if (it.reviewStatus === 'approved') {
        collected.set(`${it.date}::${it.id}`, it);
      }
    }
  }

  // 2. 若已連線 Firestore，透過 collectionGroup('items') 抓取雲端歷史項目
  const db = getDb();
  if (db) {
    try {
      const snap = await getDocs(query(collectionGroup(db, 'items'), limit(250)));
      snap.forEach((docSnap) => {
        const it = docSnap.data() as ScheduleItem;
        if (it.reviewStatus === 'approved') {
          collected.set(`${it.date}::${it.id}`, it);
        }
      });
    } catch (err) {
      console.warn('[Firestore] collectionGroup history search fallback to local:', err);
    }
  }

  const all = Array.from(collected.values()).filter((it) => !it.isRoutineBase);
  const filtered = qText
    ? all.filter((it) => {
        const hay = [
          it.title,
          it.locations.join(' '),
          it.vips.join(' '),
          it.tools.join(' '),
          it.documents.join(' '),
          it.convenor?.rankName || '',
          ...it.vehicleGroups.flatMap((g) => g.vehicles.map((v) => `${v.plate} ${v.purpose}`)),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(qText);
      })
    : all;

  return filtered.sort((a, b) => b.date.localeCompare(a.date) || a.startTime.localeCompare(b.startTime));
}

/**
 * 系統設定（PIN 碼與預設駐地）即時監聽與儲存（預設 PIN 8888）
 */
export function getLocalSettingsConfig(): AppSettingsConfig {
  try {
    const raw = window.localStorage.getItem(LS_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettingsConfig>;
      return {
        pinCode: parsed.pinCode || '8888',
        defaultCamp: parsed.defaultCamp || '',
        updatedAt: parsed.updatedAt || Date.now(),
      };
    }
  } catch {
    // ignore
  }
  return {
    pinCode: '8888',
    defaultCamp: '',
    updatedAt: Date.now(),
  };
}

export function subscribeSettingsConfig(onUpdate: (cfg: AppSettingsConfig) => void): () => void {
  let activeCleanup: (() => void) | null = null;

  const attach = () => {
    if (activeCleanup) activeCleanup();
    const db = getDb();
    if (db) {
      activeCleanup = onSnapshot(
        doc(db, 'settings', 'config'),
        (snap) => {
          if (snap.exists()) {
            const data = snap.data() as Partial<AppSettingsConfig>;
            const next: AppSettingsConfig = {
              pinCode: data.pinCode || '8888',
              defaultCamp: data.defaultCamp || '',
              updatedAt: data.updatedAt || Date.now(),
            };
            window.localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(next));
            onUpdate(next);
          } else {
            onUpdate(getLocalSettingsConfig());
          }
        },
        () => {
          onUpdate(getLocalSettingsConfig());
        }
      );
    } else {
      const pushLocal = () => onUpdate(getLocalSettingsConfig());
      pushLocal();
      localBus.add(pushLocal);
      activeCleanup = () => {
        localBus.delete(pushLocal);
      };
    }
  };

  attach();
  const unsubMode = subscribeFirebaseMode(attach);
  return () => {
    unsubMode();
    if (activeCleanup) activeCleanup();
  };
}

export async function saveSettingsConfig(partial: Partial<AppSettingsConfig>): Promise<void> {
  const current = getLocalSettingsConfig();
  const next: AppSettingsConfig = {
    ...current,
    ...partial,
    updatedAt: Date.now(),
  };
  window.localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(next));
  emitLocalChange();

  const db = getDb();
  if (db) {
    await setDoc(doc(db, 'settings', 'config'), next, { merge: true });
  }
}

/**
 * 情境快選範本（內建 7 組 ＋ 使用者自訂「⭐ 存為新範本」）
 */
function readLocalCustomTemplates(): ScenarioSnippet[] {
  try {
    const raw = window.localStorage.getItem(LS_CUSTOM_TEMPLATES_KEY);
    return raw ? (JSON.parse(raw) as ScenarioSnippet[]) : [];
  } catch {
    return [];
  }
}

export function subscribeScenarioSnippets(
  onUpdate: (snippets: ScenarioSnippet[]) => void
): () => void {
  let activeCleanup: (() => void) | null = null;

  const attach = () => {
    if (activeCleanup) activeCleanup();
    const db = getDb();
    if (db) {
      activeCleanup = onSnapshot(
        collection(db, 'templates'),
        (snap) => {
          const custom: ScenarioSnippet[] = [];
          snap.forEach((s) => {
            const d = s.data() as ScenarioSnippet;
            custom.push({ ...d, isCustom: true });
          });
          custom.sort((a, b) => b.createdAt - a.createdAt);
          onUpdate([...custom, ...DEFAULT_SCENARIO_SNIPPETS]);
        },
        () => {
          onUpdate([...readLocalCustomTemplates(), ...DEFAULT_SCENARIO_SNIPPETS]);
        }
      );
    } else {
      const pushLocal = () => {
        onUpdate([...readLocalCustomTemplates(), ...DEFAULT_SCENARIO_SNIPPETS]);
      };
      pushLocal();
      localBus.add(pushLocal);
      activeCleanup = () => {
        localBus.delete(pushLocal);
      };
    }
  };

  attach();
  const unsubMode = subscribeFirebaseMode(attach);
  return () => {
    unsubMode();
    if (activeCleanup) activeCleanup();
  };
}

export async function saveCustomScenarioSnippet(snippet: ScenarioSnippet): Promise<void> {
  const cleanSnippet: ScenarioSnippet = stripUndefinedDeep({
    ...snippet,
    isCustom: true,
    createdAt: snippet.createdAt || Date.now(),
  });

  const list = readLocalCustomTemplates().filter((s) => s.id !== cleanSnippet.id);
  list.unshift(cleanSnippet);
  window.localStorage.setItem(LS_CUSTOM_TEMPLATES_KEY, JSON.stringify(list));
  emitLocalChange();

  const db = getDb();
  if (db) {
    await setDoc(doc(db, 'templates', cleanSnippet.id), cleanSnippet);
  }
}

export async function deleteCustomScenarioSnippet(snippetId: string): Promise<void> {
  const list = readLocalCustomTemplates().filter((s) => s.id !== snippetId);
  window.localStorage.setItem(LS_CUSTOM_TEMPLATES_KEY, JSON.stringify(list));
  emitLocalChange();

  const db = getDb();
  if (db) {
    await deleteDoc(doc(db, 'templates', snippetId));
  }
}

// 填報人手機端識別碼、上次填報草稿與綜整人解鎖 Session 記憶
export function getOrCreateClientToken(): string {
  let token = window.localStorage.getItem(LS_CLIENT_TOKEN_KEY);
  if (!token) {
    token = `ct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(LS_CLIENT_TOKEN_KEY, token);
  }
  return token;
}

export interface ReporterProfile {
  unit: string;
  name: string;
  phone: string;
}

export function getSavedReporterProfile(): ReporterProfile {
  try {
    const raw = window.localStorage.getItem(LS_REPORTER_PROFILE_KEY);
    if (raw) return JSON.parse(raw) as ReporterProfile;
  } catch {
    // ignore
  }
  return { unit: '', name: '', phone: '' };
}

export function saveReporterProfile(profile: ReporterProfile): void {
  window.localStorage.setItem(LS_REPORTER_PROFILE_KEY, JSON.stringify(profile));
}

export function saveLastSubmittedDraft(item: Partial<ScheduleItem>): void {
  const clone = stripUndefinedDeep(item);
  window.localStorage.setItem(LS_LAST_DRAFT_KEY, JSON.stringify(clone));
}

export function getLastSubmittedDraft(): Partial<ScheduleItem> | null {
  try {
    const raw = window.localStorage.getItem(LS_LAST_DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Partial<ScheduleItem>) : null;
  } catch {
    return null;
  }
}

export function isAdminSessionUnlocked(): boolean {
  return (
    window.sessionStorage.getItem(SS_ADMIN_UNLOCKED_KEY) === '1' ||
    window.localStorage.getItem(SS_ADMIN_UNLOCKED_KEY) === '1'
  );
}

export function setAdminSessionUnlocked(unlocked: boolean, rememberOnDevice = true): void {
  if (unlocked) {
    window.sessionStorage.setItem(SS_ADMIN_UNLOCKED_KEY, '1');
    if (rememberOnDevice) {
      window.localStorage.setItem(SS_ADMIN_UNLOCKED_KEY, '1');
    }
  } else {
    window.sessionStorage.removeItem(SS_ADMIN_UNLOCKED_KEY);
    window.localStorage.removeItem(SS_ADMIN_UNLOCKED_KEY);
  }
}
