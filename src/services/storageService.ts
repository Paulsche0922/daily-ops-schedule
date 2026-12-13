import dayjs from 'dayjs';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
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
import { getDb, subscribeFirebaseMode } from '../lib/firebase';
import type {
  AppSettingsConfig,
  DailyScheduleDoc,
  ScenarioSnippet,
  ScheduleItem,
} from '../types/schedule';
import { sortScheduleItems } from '../utils/lineParser';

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
    [today]: createDefaultScheduleDoc(today, 'locked'),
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
              if (it.reviewStatus === 'approved' && it.isEnabled) totalApprovedCount += 1;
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
            totalApprovedCount: list.filter((i) => i.reviewStatus === 'approved' && i.isEnabled).length,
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
