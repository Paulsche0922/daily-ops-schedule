import React, { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import {
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  FileSpreadsheet,
  Filter,
  KeyRound,
  Layers,
  Lock,
  LogOut,
  Megaphone,
  Plus,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { ConflictBanner } from '../components/ConflictBanner';
import {
  createBlankScheduleItem,
  ItemEditorModal,
} from '../components/ItemEditorModal';
import { LineImportModal } from '../components/LineImportModal';
import { ModalDialog } from '../components/ModalDialog';
import { ScheduleCard } from '../components/ScheduleCard';
import {
  buildSaturdayDutyItems,
  buildSundaySecurityOverlayItems,
  buildWeekdayDetailAddonItems,
  buildWeekdaySkeletonItems,
  createDefaultScheduleDoc,
  createEmptyManpower,
  DUTY_ROSTER_PRESETS,
} from '../data/defaultSeeds';
import {
  batchSaveDayItems,
  deleteScheduleItem,
  isAdminSessionUnlocked,
  saveCustomScenarioSnippet,
  saveDailyScheduleDoc,
  saveSettingsConfig,
  setAdminSessionUnlocked,
  subscribeDailySchedule,
  subscribeDateRangeSummaries,
  subscribeScenarioSnippets,
  subscribeSettingsConfig,
  upsertScheduleItem,
  type DaySummaryBadge,
} from '../services/storageService';
import type {
  AppSettingsConfig,
  ConflictIssue,
  DailyScheduleDoc,
  ScenarioSnippet,
  ScheduleItem,
} from '../types/schedule';
import {
  checkCandidateConflicts,
  scanFullDayConflicts,
} from '../utils/conflictEngine';
import {
  buildAmendmentBulletin,
  formatDailyScheduleToLine,
} from '../utils/lineFormatter';

dayjs.locale('zh-tw');

function getMondayOfDate(dateStr: string): string {
  const d = dayjs(dateStr);
  const dow = d.day(); // 0=Sun, 1=Mon...6=Sat
  const offsetToMonday = dow === 0 ? -6 : 1 - dow;
  return d.add(offsetToMonday, 'day').format('YYYY-MM-DD');
}

export const AdminConsole: React.FC = () => {
  const defaultTarget = useMemo(() => dayjs().add(1, 'day').format('YYYY-MM-DD'), []);
  const [unlocked, setUnlocked] = useState<boolean>(() => isAdminSessionUnlocked());
  const [settingsCfg, setSettingsCfg] = useState<AppSettingsConfig>({
    pinCode: '8888',
    defaultCamp: '南埔營區',
    updatedAt: 0,
  });
  const [pinInput, setPinInput] = useState('');
  const [showPinText, setShowPinText] = useState(false);
  const [pinError, setPinError] = useState('');

  const [weekMonday, setWeekMonday] = useState<string>(() => getMondayOfDate(defaultTarget));
  const [activeDate, setActiveDate] = useState<string>(defaultTarget);

  const weekDates = useMemo(() => {
    const arr: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      arr.push(dayjs(weekMonday).add(i, 'day').format('YYYY-MM-DD'));
    }
    return arr;
  }, [weekMonday]);

  const [summaries, setSummaries] = useState<Record<string, DaySummaryBadge>>({});
  const [dailyDoc, setDailyDoc] = useState<DailyScheduleDoc>(() =>
    createDefaultScheduleDoc(defaultTarget, 'open')
  );
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [prevDayItems, setPrevDayItems] = useState<ScheduleItem[]>([]);
  const [snippets, setSnippets] = useState<ScenarioSnippet[]>([]);

  const [onlyVariableItems, setOnlyVariableItems] = useState(false);
  const [editingItem, setEditingItem] = useState<ScheduleItem | null>(null);
  const [creatingNewItem, setCreatingNewItem] = useState<ScheduleItem | null>(null);
  const [lineImportOpen, setLineImportOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [pinSettingOpen, setPinSettingOpen] = useState(false);
  const [newPinValue, setNewPinValue] = useState('');

  const [exportStyle, setExportStyle] = useState<'detailed' | 'classic'>('detailed');
  const [includePhone, setIncludePhone] = useState(false);
  const [compactLines, setCompactLines] = useState(false);

  const [amendmentText, setAmendmentText] = useState('');
  const [copiedAmendment, setCopiedAmendment] = useState(false);
  const [copiedFull, setCopiedFull] = useState(false);
  const [toastMsg, setToastMsg] = useState('');

  useEffect(() => {
    return subscribeSettingsConfig(setSettingsCfg);
  }, []);

  useEffect(() => {
    return subscribeDateRangeSummaries(weekDates, setSummaries);
  }, [weekDates]);

  useEffect(() => {
    return subscribeDailySchedule(activeDate, (docData, list) => {
      setDailyDoc(docData);
      setItems(list);
    });
  }, [activeDate]);

  // 預訂閱前一日行程供「📋 繼承前一日全表微調」即時使用
  useEffect(() => {
    const prevDate = dayjs(activeDate).subtract(1, 'day').format('YYYY-MM-DD');
    return subscribeDailySchedule(prevDate, (_doc, list) => {
      setPrevDayItems(list);
    });
  }, [activeDate]);

  useEffect(() => {
    return subscribeScenarioSnippets(setSnippets);
  }, []);

  const flash = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? '' : prev)), 2800);
  };

  const handleUnlockSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pinInput.trim() === settingsCfg.pinCode) {
      setAdminSessionUnlocked(true, true);
      setUnlocked(true);
      setPinInput('');
      setPinError('');
    } else {
      setPinError('PIN 碼不正確，預設驗證碼為 8888');
    }
  };

  const pendingItems = useMemo(
    () => items.filter((it) => it.reviewStatus === 'pending'),
    [items]
  );

  const timelineItems = useMemo(() => {
    return items.filter((it) => {
      if (it.reviewStatus !== 'approved') return false;
      if (onlyVariableItems && it.isRoutineBase) return false;
      return true;
    });
  }, [items, onlyVariableItems]);

  const fullDayIssues = useMemo(() => scanFullDayConflicts(items), [items]);

  const itemConflictsMap = useMemo(() => {
    const map = new Map<string, ConflictIssue[]>();
    for (const iss of fullDayIssues) {
      if (iss.targetItemId) {
        map.set(iss.targetItemId, [...(map.get(iss.targetItemId) || []), iss]);
      }
      if (iss.conflictingItemId) {
        map.set(iss.conflictingItemId, [...(map.get(iss.conflictingItemId) || []), iss]);
      }
    }
    return map;
  }, [fullDayIssues]);

  const handleToggleLockStatus = async () => {
    const nextStatus = dailyDoc.status === 'locked' ? 'open' : 'locked';
    await saveDailyScheduleDoc({
      ...dailyDoc,
      status: nextStatus,
      approvedAt: nextStatus === 'locked' ? Date.now() : dailyDoc.approvedAt,
    });
    flash(
      nextStatus === 'locked'
        ? `🔒 已核定封存 ${activeDate} 工管表！回報端已切換為鎖表保護模式。`
        : `🟢 已重新開放 ${activeDate} 線上收件！`
    );
  };

  // 快速建表工具列動作
  const handleInheritPreviousDay = async () => {
    const sourceList = prevDayItems.filter((it) => it.reviewStatus === 'approved' && it.isEnabled);
    if (sourceList.length === 0) {
      flash('⚠️ 前一日尚無已核定行程可供繼承，建議先套用平日或週六骨架');
      return;
    }
    const now = Date.now();
    const cloned: ScheduleItem[] = sourceList.map((src, idx) => ({
      ...JSON.parse(JSON.stringify(src)),
      id: `inh-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      date: activeDate,
      source: 'inherited',
      reviewStatus: 'approved',
      createdAt: now,
      updatedAt: now,
    }));
    await batchSaveDayItems(activeDate, cloned);
    flash(`📋 已繼承前一日共 ${cloned.length} 筆行程至 ${activeDate}！`);
  };

  const handleApplyWeekdaySkeleton = async () => {
    const routineIdsToRemove = items
      .filter((it) => it.isRoutineBase && it.reviewStatus === 'approved')
      .map((it) => it.id);
    const skeleton = buildWeekdaySkeletonItems(activeDate);
    await batchSaveDayItems(activeDate, skeleton, routineIdsToRemove);
    flash('💼 已載入平日 6 項精簡骨架（已保留既有變動勤務與待審單）！');
  };

  const handleAddWeekdayDetailPack = async () => {
    const details = buildWeekdayDetailAddonItems(activeDate);
    await batchSaveDayItems(activeDate, details);
    flash('➕ 已補入平日早晚清點、戰情交接、連朝會與主官運用等 6 項例行細節！');
  };

  const handleApplySaturdayDuty = async () => {
    const routineIdsToRemove = items
      .filter((it) => it.isRoutineBase && it.reviewStatus === 'approved')
      .map((it) => it.id);
    const satItems = buildSaturdayDutyItems(activeDate);
    await batchSaveDayItems(activeDate, satItems, routineIdsToRemove);
    flash('🏖️ 已套用週六假日留守 19 項積木包（含五查與夜哨四班快填格）！');
  };

  const handleOverlaySundaySecurity = async () => {
    const satGuardIds = items
      .filter((it) => /夜哨勤前/.test(it.title))
      .map((it) => it.id);
    const sunItems = buildSundaySecurityOverlayItems(activeDate);
    await batchSaveDayItems(activeDate, sunItems, satGuardIds);
    flash(
      `🚌 已疊加週日收假安檢 3 項勤務${
        satGuardIds.length ? '（並自動移除週六夜哨勤前卡）' : ''
      }！`
    );
  };

  // 待審收件匣批次核准無衝突單
  const handleApproveAllNonConflicting = async () => {
    const approvedPeers = items.filter((it) => it.reviewStatus === 'approved' && it.isEnabled);
    const safeToApprove: ScheduleItem[] = [];
    const runningPeers = [...approvedPeers];

    for (const p of pendingItems) {
      const issues = checkCandidateConflicts(p, runningPeers);
      const hasHardConflict = issues.some((i) => i.severity === 'error');
      if (!hasHardConflict) {
        const nextApproved: ScheduleItem = { ...p, reviewStatus: 'approved' };
        safeToApprove.push(nextApproved);
        runningPeers.push(nextApproved);
      }
    }

    if (safeToApprove.length === 0) {
      flash('⚠️ 待審單皆存在重疊撞期，請逐筆微調協調後核准');
      return;
    }

    await batchSaveDayItems(activeDate, safeToApprove);
    flash(`✅ 已一鍵核准 ${safeToApprove.length} 筆無衝突待審單！`);
  };

  // 跨中午營外勤務一鍵補建 1050 便當運送子行程
  const handleQuickAddLunchBox = async (targetItemId?: string) => {
    const parent = items.find((i) => i.id === targetItemId);
    const dest =
      parent?.locations[parent.locations.length - 1] || '營外勤務駐地';
    const now = Date.now();
    const lunchItem: ScheduleItem = {
      id: `lunch-${now}`,
      date: activeDate,
      reviewStatus: 'approved',
      isEnabled: true,
      isRoutineBase: false,
      source: 'admin',
      categoryIcon: '🍚',
      startTime: '1050',
      endTime: '1130',
      isTBD: false,
      sortOrder: 0,
      title: `營外勤務午餐便當運送（支援：${parent?.title || dest}）`,
      routeMode: 'route',
      locations: ['南埔營區－D餐廳（正門集合區）', dest],
      preTimes: [],
      vips: [],
      manpower: createEmptyManpower('伙房打飯公差2員隨車'),
      guardShifts: [],
      vehicleGroups: [
        {
          id: `vg-lunch-${now}`,
          groupTitle: '',
          displayStyle: 'inline',
          vehicles: [
            {
              id: `ve-lunch-${now}`,
              icon: '🚗',
              plate: '軍3-24142',
              purpose: '便當運送車',
              custodianUnit: '營部連',
              operatingUnit: '營部連',
              commander: '',
              driver: '',
            },
          ],
        },
      ],
      documents: [],
      tools: ['保溫餐桶及茶水桶(營部連)'],
      uniforms: [],
      extraNotes: [{ icon: '🧊', text: '1040前於南埔營區D餐廳正門完成便當清點裝車出發' }],
      attachmentImages: [],
      createdAt: now,
      updatedAt: now,
    };

    await upsertScheduleItem(lunchItem);
    flash(`🍱 已自動補建「1050 往 ${dest} 便當運送」子行程！`);
  };

  // 同 startTime 卡片上下微調順序
  const handleMoveSameTimeOrder = async (item: ScheduleItem, direction: 'up' | 'down') => {
    const siblings = timelineItems.filter(
      (x) => x.isTBD === item.isTBD && x.startTime === item.startTime
    );
    const idx = siblings.findIndex((x) => x.id === item.id);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return;

    const normalized = siblings.map((s, i) => ({ ...s, sortOrder: (i + 1) * 10 }));
    const tempOrder = normalized[idx].sortOrder;
    normalized[idx].sortOrder = normalized[swapIdx].sortOrder;
    normalized[swapIdx].sortOrder = tempOrder;

    await batchSaveDayItems(activeDate, [normalized[idx], normalized[swapIdx]]);
  };

  // 修改已核定鎖表卡片時自動觸發異動快報
  const handleSaveEditedCard = async (updated: ScheduleItem) => {
    const before = items.find((i) => i.id === updated.id);
    const finalCard: ScheduleItem = {
      ...updated,
      reviewStatus: 'approved',
    };
    await upsertScheduleItem(finalCard);

    if (dailyDoc.status === 'locked' && before && before.reviewStatus === 'approved') {
      const bulletin = buildAmendmentBulletin(before, finalCard);
      setAmendmentText(bulletin);
    }
  };

  const handleToggleCardEnabled = async (item: ScheduleItem) => {
    const next: ScheduleItem = { ...item, isEnabled: !item.isEnabled };
    await upsertScheduleItem(next);
    if (dailyDoc.status === 'locked') {
      setAmendmentText(buildAmendmentBulletin(item, next));
    }
  };

  const fullFormattedText = useMemo(
    () =>
      formatDailyScheduleToLine(
        dailyDoc,
        items.filter((it) => it.reviewStatus === 'approved' && it.isEnabled),
        {
          style: exportStyle,
          includePhone,
          compact: compactLines,
        }
      ),
    [dailyDoc, items, exportStyle, includePhone, compactLines]
  );

  const handleCopyFull = async () => {
    try {
      await navigator.clipboard.writeText(fullFormattedText);
      setCopiedFull(true);
      setTimeout(() => setCopiedFull(false), 2400);
    } catch {
      // ignore
    }
  };

  const scrollToTimeBand = (minTime: string, maxTime: string) => {
    const target = timelineItems.find(
      (it) => !it.isTBD && it.startTime >= minTime && it.startTime < maxTime
    );
    if (target) {
      document.getElementById(`admin-card-${target.id}`)?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  // PIN 碼驗證畫面
  if (!unlocked) {
    return (
      <div className="mx-auto max-w-md py-10">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-elevated">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-emerald-400">
              <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-slate-900">綜整人 7 日滾動工作台</h1>
              <p className="text-xs text-slate-500">請輸入綜整人驗證 PIN 碼解鎖審核與核定鎖表權限</p>
            </div>
          </div>

          <form onSubmit={handleUnlockSubmit} className="mt-5 space-y-4">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="admin-pin-input" className="text-xs font-bold text-slate-700">
                  驗證 PIN 碼（預設 8888）
                </label>
                <button
                  type="button"
                  aria-pressed={showPinText}
                  onClick={() => setShowPinText((s) => !s)}
                  className="min-h-[36px] px-2 text-xs font-semibold text-emerald-700 hover:underline"
                >
                  {showPinText ? '隱藏密碼' : '顯示密碼'}
                </button>
              </div>
              <input
                id="admin-pin-input"
                type={showPinText ? 'text' : 'password'}
                inputMode="numeric"
                autoComplete="current-password"
                value={pinInput}
                onChange={(e) => {
                  setPinError('');
                  setPinInput(e.target.value);
                }}
                placeholder="輸入 8888"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 px-4 text-center font-mono text-xl font-extrabold tracking-widest"
              />
            </div>

            {pinError && (
              <p role="alert" className="text-xs font-bold text-red-600">
                ⚠️ {pinError}
              </p>
            )}

            <button
              type="submit"
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-slate-800"
            >
              <KeyRound className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              解鎖進入綜整工作台
            </button>
          </form>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-36 md:pb-28">
      {/* 頂部：週一至週日 7 日滾動工作台頁籤 ＋ 核定鎖表大開關 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">
              🛡️ 綜整人 7 日滾動工作台
            </h1>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                aria-label="切換至上一週"
                onClick={() => {
                  const prevMon = dayjs(weekMonday).subtract(7, 'day').format('YYYY-MM-DD');
                  setWeekMonday(prevMon);
                  setActiveDate(prevMon);
                }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setWeekMonday(getMondayOfDate(defaultTarget));
                  setActiveDate(defaultTarget);
                }}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                定位明日
              </button>
              <button
                type="button"
                aria-label="切換至下一週"
                onClick={() => {
                  const nextMon = dayjs(weekMonday).add(7, 'day').format('YYYY-MM-DD');
                  setWeekMonday(nextMon);
                  setActiveDate(nextMon);
                }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* 右側管理設定按鈕 */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setNewPinValue(settingsCfg.pinCode);
                setPinSettingOpen(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              修改 PIN 碼
            </button>
            <button
              type="button"
              onClick={() => {
                setAdminSessionUnlocked(false);
                setUnlocked(false);
              }}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-600 hover:bg-red-50 hover:text-red-700"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              鎖定離開
            </button>
          </div>
        </div>

        {/* 週一 ～ 週日 7 格滾動頁籤 */}
        <div className="mt-3 grid grid-cols-7 gap-1 sm:gap-2">
          {weekDates.map((dStr) => {
            const active = dStr === activeDate;
            const sum = summaries[dStr];
            const pCount = sum?.pendingCount || 0;
            const locked = sum?.status === 'locked';
            return (
              <button
                key={dStr}
                type="button"
                onClick={() => {
                  setActiveDate(dStr);
                  setAmendmentText('');
                }}
                className={`relative flex min-h-[60px] flex-col items-center justify-center rounded-xl border px-1 py-1.5 text-center transition ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                    : locked
                      ? 'border-emerald-300 bg-emerald-50/60 text-emerald-950'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="text-[11px] font-bold">{dayjs(dStr).format('dd')}</span>
                <span className="font-mono text-xs font-extrabold sm:text-sm">
                  {dayjs(dStr).format('MM/DD')}
                </span>
                <span className="mt-0.5 text-[10px] opacity-85">
                  {locked ? '🔒核定' : '🟢開放'}
                </span>
                {pCount > 0 && (
                  <span className="absolute -right-1 -top-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-extrabold text-white">
                    {pCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* 開放收件 ／ 核定發布並歸檔 狀態大開關 */}
        <div className="mt-3 flex flex-col justify-between gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-center">
          <div>
            <div className="text-sm font-extrabold text-slate-900">
              正在編輯：{dayjs(activeDate).format('YYYY年MM月DD日 dddd')}
            </div>
            <div className="text-xs text-slate-600">
              {dailyDoc.status === 'locked'
                ? '目前狀態：🔒 已核定封存歸檔（回報端禁止插單；修改卡片自動產生異動快報）'
                : '目前狀態：🟢 開放各連線上填報中（可隨時審核並切換鎖表）'}
            </div>
          </div>

          <button
            type="button"
            onClick={handleToggleLockStatus}
            className={`inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-extrabold shadow-sm transition ${
              dailyDoc.status === 'locked'
                ? 'border border-amber-300 bg-amber-100 text-amber-950 hover:bg-amber-200'
                : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
          >
            {dailyDoc.status === 'locked' ? (
              <>
                <Unlock className="h-4 w-4" aria-hidden="true" />
                <span>解除封存（重新開放收件）</span>
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" aria-hidden="true" />
                <span>🔒 核定發布並封存歸檔</span>
              </>
            )}
          </button>
        </div>
      </section>

      {toastMsg && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-extrabold text-emerald-900 sm:text-sm"
        >
          {toastMsg}
        </div>
      )}

      {/* 核定後異動快報即時面板 */}
      {amendmentText && (
        <section
          role="status"
          className="space-y-2 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 text-amber-950 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-extrabold">
              <Megaphone className="h-5 w-5 text-amber-600" aria-hidden="true" />
              <span>📢 已自動產生「核定後異動通報」，可一鍵貼至 LINE 群組公告：</span>
            </div>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(amendmentText);
                setCopiedAmendment(true);
                setTimeout(() => setCopiedAmendment(false), 2200);
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-amber-700"
            >
              {copiedAmendment ? (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span>已複製異動快報！</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>複製異動通報文字</span>
                </>
              )}
            </button>
          </div>
          <p className="rounded-xl bg-white p-3 text-xs font-semibold text-slate-800 ring-1 ring-amber-200 sm:text-sm">
            {amendmentText}
          </p>
        </section>
      )}

      {/* 快速建表軟積木與 LINE 解析工具列 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-600">
            <Layers className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            快速建表軟積木包（載入後 100% 為獨立卡片可自由增刪微調）
          </span>
          <button
            type="button"
            onClick={() =>
              setCreatingNewItem(createBlankScheduleItem(activeDate, 'admin'))
            }
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-slate-800"
          >
            <Plus className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            新增單筆行程卡
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleInheritPreviousDay}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
          >
            📋 繼承前一日全表微調
          </button>
          <button
            type="button"
            onClick={handleApplyWeekdaySkeleton}
            className="min-h-[44px] rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
          >
            💼 套用平日 6 項精簡骨架
          </button>
          <button
            type="button"
            onClick={handleAddWeekdayDetailPack}
            className="min-h-[44px] rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100"
          >
            ➕ 補入平日例行細節包
          </button>
          <button
            type="button"
            onClick={handleApplySaturdayDuty}
            className="min-h-[44px] rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100"
          >
            🏖️ 套用週六假日留守
          </button>
          <button
            type="button"
            onClick={handleOverlaySundaySecurity}
            className="min-h-[44px] rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-950 hover:bg-blue-100"
          >
            🚌 疊加週日收假安檢
          </button>
          <button
            type="button"
            onClick={() => setLineImportOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-indigo-700"
          >
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
            📥 貼上 LINE 超長純文字智慧解析
          </button>
        </div>
      </section>

      {/* ⏳ 待審收件匣 */}
      <section className="space-y-3 rounded-2xl border-2 border-amber-300 bg-amber-50/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-extrabold text-amber-950">
              ⏳ 待審收件匣（各連回報待核定）
            </h2>
            <span className="rounded-full bg-amber-500 px-2.5 py-0.5 text-xs font-extrabold text-white">
              {pendingItems.length} 筆
            </span>
          </div>

          {pendingItems.length > 0 && (
            <button
              type="button"
              onClick={handleApproveAllNonConflicting}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-700"
            >
              <CheckCheck className="h-4 w-4" aria-hidden="true" />
              ✅ 一鍵全數核准無衝突單
            </button>
          )}
        </div>

        {pendingItems.length === 0 ? (
          <p className="text-xs font-medium text-amber-900/75 sm:text-sm">
            目前無待審核單據，各連新送出的回報將毫秒級自動跳出於此。
          </p>
        ) : (
          <div className="space-y-3">
            {pendingItems.map((pItem) => (
              <ScheduleCard
                key={pItem.id}
                item={pItem}
                conflicts={itemConflictsMap.get(pItem.id) || []}
                mode="admin"
                onApprove={async (it) => {
                  await upsertScheduleItem({ ...it, reviewStatus: 'approved' });
                  flash(`✅ 已核准排入「${it.title}」`);
                }}
                onReject={async (it) => {
                  await upsertScheduleItem({ ...it, reviewStatus: 'rejected' });
                  flash(`已剔除「${it.title}」`);
                }}
                onEdit={(it) => setEditingItem(it)}
                onDelete={async (it) => {
                  await deleteScheduleItem(it.date, it.id);
                }}
              />
            ))}
          </div>
        )}
      </section>

      {/* 全日即時防撞與防呆抓漏總表 */}
      <ConflictBanner
        issues={fullDayIssues}
        onQuickAddLunchBox={handleQuickAddLunchBox}
      />

      {/* ⚡ 時間軸管理與過濾跳轉列 */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-card">
          <button
            type="button"
            aria-pressed={onlyVariableItems}
            onClick={() => setOnlyVariableItems((v) => !v)}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
              onlyVariableItems
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'border border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
            }`}
          >
            <Filter className="h-4 w-4" aria-hidden="true" />
            <span>🔍 只看變動與隨機項目</span>
          </button>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-400">快速跳轉：</span>
            <button
              type="button"
              onClick={() => scrollToTimeBand('0500', '0800')}
              className="min-h-[40px] rounded-lg bg-slate-100 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-200"
            >
              晨間
            </button>
            <button
              type="button"
              onClick={() => scrollToTimeBand('0800', '1200')}
              className="min-h-[40px] rounded-lg bg-slate-100 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-200"
            >
              上午
            </button>
            <button
              type="button"
              onClick={() => scrollToTimeBand('1200', '1800')}
              className="min-h-[40px] rounded-lg bg-slate-100 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-200"
            >
              下午
            </button>
            <button
              type="button"
              onClick={() => scrollToTimeBand('1800', '2400')}
              className="min-h-[40px] rounded-lg bg-slate-100 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-200"
            >
              夜間
            </button>
            <button
              type="button"
              onClick={() =>
                document.getElementById('admin-duty-roster')?.scrollIntoView({ behavior: 'smooth' })
              }
              className="min-h-[40px] rounded-lg bg-amber-100 px-2.5 text-xs font-bold text-amber-900 hover:bg-amber-200"
            >
              🌟 留職名單
            </button>
          </div>
        </div>

        {/* 正式時間軸卡片列表 */}
        {timelineItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-12 text-center text-sm text-slate-500">
            當前時間軸尚無項目，請點選上方「套用平日骨架」、「週六留守」或「貼上 LINE 長文解析」快速建表。
          </div>
        ) : (
          timelineItems.map((item) => {
            const sameStartPeers = timelineItems.filter(
              (x) => x.isTBD === item.isTBD && x.startTime === item.startTime
            );
            const posInPeers = sameStartPeers.findIndex((x) => x.id === item.id);

            return (
              <div key={item.id} id={`admin-card-${item.id}`}>
                <ScheduleCard
                  item={item}
                  conflicts={itemConflictsMap.get(item.id) || []}
                  includePhoneInCopy={includePhone}
                  mode="admin"
                  canMoveUp={sameStartPeers.length > 1 && posInPeers > 0}
                  canMoveDown={
                    sameStartPeers.length > 1 && posInPeers < sameStartPeers.length - 1
                  }
                  onMoveOrder={(dir) => handleMoveSameTimeOrder(item, dir)}
                  onToggleEnabled={handleToggleCardEnabled}
                  onEdit={(it) => setEditingItem(it)}
                  onDelete={async (it) => {
                    await deleteScheduleItem(it.date, it.id);
                    flash(`已刪除「${it.title}」`);
                  }}
                  onSaveAsSnippet={async (it) => {
                    await saveCustomScenarioSnippet({
                      id: `custom-${Date.now()}`,
                      name: it.title.slice(0, 14),
                      description: `${it.startTime} ${it.locations.join('、')}`,
                      icon: it.categoryIcon,
                      isCustom: true,
                      createdAt: Date.now(),
                      template: {
                        categoryIcon: it.categoryIcon,
                        startTime: it.startTime,
                        endTime: it.endTime,
                        title: it.title,
                        routeMode: it.routeMode,
                        locations: it.locations,
                        preTimes: it.preTimes,
                        vips: it.vips,
                        manpower: it.manpower,
                        vehicleGroups: it.vehicleGroups,
                        documents: it.documents,
                        tools: it.tools,
                        uniforms: it.uniforms,
                        extraNotes: it.extraNotes,
                      },
                    });
                    flash(`⭐ 已將「${it.title}」存為新快選範本！`);
                  }}
                />
              </div>
            );
          })
        )}
      </section>

      {/* 底部：🌟 留職編組 ＆ 防衛部戰情中心快選面板 */}
      <section
        id="admin-duty-roster"
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-card"
      >
        <h2 className="text-base font-extrabold text-slate-900">
          🌟 文末留職編組 ＆ 防衛部戰情中心輪值設定
        </h2>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* 本營留職編組 */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="text-sm font-extrabold text-slate-800">本營留職編組</div>
            <div>
              <label htmlFor="roster-unit-cmd" className="mb-1 block text-xs font-bold text-slate-700">
                留守主官
              </label>
              <div className="mb-1.5 flex flex-wrap gap-1">
                {DUTY_ROSTER_PRESETS.unitCommanders.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() =>
                      saveDailyScheduleDoc({
                        ...dailyDoc,
                        dutyRoster: { ...dailyDoc.dutyRoster, unitCommander: name },
                      })
                    }
                    className={`min-h-[38px] rounded-lg px-2.5 text-xs font-bold ${
                      dailyDoc.dutyRoster.unitCommander === name
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-700 ring-1 ring-slate-200'
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <input
                id="roster-unit-cmd"
                type="text"
                value={dailyDoc.dutyRoster.unitCommander}
                onChange={(e) =>
                  setDailyDoc({
                    ...dailyDoc,
                    dutyRoster: { ...dailyDoc.dutyRoster, unitCommander: e.target.value },
                  })
                }
                onBlur={() => saveDailyScheduleDoc(dailyDoc)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold"
              />
            </div>

            <div>
              <label htmlFor="roster-duty-off" className="mb-1 block text-xs font-bold text-slate-700">
                值日官
              </label>
              <div className="mb-1.5 flex flex-wrap gap-1">
                {DUTY_ROSTER_PRESETS.dutyOfficers.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() =>
                      saveDailyScheduleDoc({
                        ...dailyDoc,
                        dutyRoster: { ...dailyDoc.dutyRoster, dutyOfficer: name },
                      })
                    }
                    className={`min-h-[38px] rounded-lg px-2.5 text-xs font-bold ${
                      dailyDoc.dutyRoster.dutyOfficer === name
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-700 ring-1 ring-slate-200'
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <input
                id="roster-duty-off"
                type="text"
                value={dailyDoc.dutyRoster.dutyOfficer}
                onChange={(e) =>
                  setDailyDoc({
                    ...dailyDoc,
                    dutyRoster: { ...dailyDoc.dutyRoster, dutyOfficer: e.target.value },
                  })
                }
                onBlur={() => saveDailyScheduleDoc(dailyDoc)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold"
              />
            </div>
          </div>

          {/* 防衛部戰情中心 */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="text-sm font-extrabold text-slate-800">防衛部戰情中心</div>
            <div>
              <label htmlFor="cp-commander" className="mb-1 block text-xs font-bold text-slate-700">
                戰情留守主官
              </label>
              <div className="mb-1.5 flex flex-wrap gap-1">
                {DUTY_ROSTER_PRESETS.cpCommanders.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() =>
                      saveDailyScheduleDoc({
                        ...dailyDoc,
                        commandPostRoster: { ...dailyDoc.commandPostRoster, commander: name },
                      })
                    }
                    className={`min-h-[38px] rounded-lg px-2.5 text-xs font-bold ${
                      dailyDoc.commandPostRoster.commander === name
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-700 ring-1 ring-slate-200'
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <input
                id="cp-commander"
                type="text"
                value={dailyDoc.commandPostRoster.commander}
                onChange={(e) =>
                  setDailyDoc({
                    ...dailyDoc,
                    commandPostRoster: {
                      ...dailyDoc.commandPostRoster,
                      commander: e.target.value,
                    },
                  })
                }
                onBlur={() => saveDailyScheduleDoc(dailyDoc)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold"
              />
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label htmlFor="cp-senior" className="mb-1 block text-xs font-bold text-slate-700">
                  戰情中心高勤官
                </label>
                <select
                  aria-label="快選高勤官"
                  value=""
                  onChange={(e) => {
                    if (!e.target.value) return;
                    saveDailyScheduleDoc({
                      ...dailyDoc,
                      commandPostRoster: {
                        ...dailyDoc.commandPostRoster,
                        seniorOfficer: e.target.value,
                      },
                    });
                  }}
                  className="mb-1 min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2 text-xs"
                >
                  <option value="">常用職稱快選...</option>
                  {DUTY_ROSTER_PRESETS.cpSeniorOfficers.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                <input
                  id="cp-senior"
                  type="text"
                  value={dailyDoc.commandPostRoster.seniorOfficer}
                  onChange={(e) =>
                    setDailyDoc({
                      ...dailyDoc,
                      commandPostRoster: {
                        ...dailyDoc.commandPostRoster,
                        seniorOfficer: e.target.value,
                      },
                    })
                  }
                  onBlur={() => saveDailyScheduleDoc(dailyDoc)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold"
                />
              </div>

              <div>
                <label htmlFor="cp-ctrl" className="mb-1 block text-xs font-bold text-slate-700">
                  指管長
                </label>
                <select
                  aria-label="快選指管長"
                  value=""
                  onChange={(e) => {
                    if (!e.target.value) return;
                    saveDailyScheduleDoc({
                      ...dailyDoc,
                      commandPostRoster: {
                        ...dailyDoc.commandPostRoster,
                        controller: e.target.value,
                      },
                    });
                  }}
                  className="mb-1 min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2 text-xs"
                >
                  <option value="">常用職稱快選...</option>
                  {DUTY_ROSTER_PRESETS.cpControllers.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                <input
                  id="cp-ctrl"
                  type="text"
                  value={dailyDoc.commandPostRoster.controller}
                  onChange={(e) =>
                    setDailyDoc({
                      ...dailyDoc,
                      commandPostRoster: {
                        ...dailyDoc.commandPostRoster,
                        controller: e.target.value,
                      },
                    })
                  }
                  onBlur={() => saveDailyScheduleDoc(dailyDoc)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 常駐浮動匯出列 */}
      <div className="fixed inset-x-0 bottom-[60px] z-20 px-3 md:bottom-4">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-700 bg-slate-900/95 px-4 py-2.5 text-white shadow-elevated backdrop-blur">
          <div className="flex items-center gap-2 text-xs">
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 font-semibold">
              <input
                type="checkbox"
                checked={includePhone}
                onChange={(e) => setIncludePhone(e.target.checked)}
                className="h-4 w-4 accent-emerald-500"
              />
              <span>📞 含電話</span>
            </label>
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-xs font-bold text-slate-100 hover:bg-slate-700"
            >
              <Eye className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              📄 全文預覽
            </button>
          </div>

          <div className="flex items-center gap-2">
            {amendmentText && (
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(amendmentText);
                  setCopiedAmendment(true);
                  setTimeout(() => setCopiedAmendment(false), 2000);
                }}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-amber-500 px-3 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
              >
                <Megaphone className="h-4 w-4" aria-hidden="true" />
                <span>{copiedAmendment ? '已複製快報' : '📢 異動快報'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleCopyFull}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-extrabold text-slate-950 shadow-sm hover:bg-emerald-400 sm:text-sm"
            >
              {copiedFull ? (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span>已複製完整工管表！</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>📋 一鍵複製完整工管表</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* 彈窗：新增／編輯行程 */}
      <ItemEditorModal
        open={Boolean(editingItem)}
        initialItem={editingItem}
        existingDayItems={items}
        snippets={snippets}
        isAdminMode={true}
        title="✏️ 綜整微調／核准行程卡"
        submitLabel="儲存並核准排入"
        onClose={() => setEditingItem(null)}
        onSave={handleSaveEditedCard}
      />

      <ItemEditorModal
        open={Boolean(creatingNewItem)}
        initialItem={creatingNewItem}
        existingDayItems={items}
        snippets={snippets}
        isAdminMode={true}
        title="➕ 新增單筆工管表勤務"
        submitLabel="新增排入工管表"
        onClose={() => setCreatingNewItem(null)}
        onSave={async (newItem) => {
          await upsertScheduleItem({ ...newItem, reviewStatus: 'approved' });
          flash(`➕ 已新增「${newItem.title}」`);
        }}
      />

      {/* 彈窗：LINE 長文智慧解析 */}
      <LineImportModal
        open={lineImportOpen}
        targetDate={activeDate}
        onClose={() => setLineImportOpen(false)}
        onConfirmImport={async (payload) => {
          const existingIdsToClear =
            payload.mode === 'replace' ? items.map((i) => i.id) : [];
          await batchSaveDayItems(payload.targetDate, payload.items, existingIdsToClear);

          const nextDoc: DailyScheduleDoc = {
            ...dailyDoc,
            date: payload.targetDate,
            status: payload.status || dailyDoc.status,
            dutyRoster: {
              unitCommander:
                payload.dutyRoster?.unitCommander || dailyDoc.dutyRoster.unitCommander,
              dutyOfficer:
                payload.dutyRoster?.dutyOfficer || dailyDoc.dutyRoster.dutyOfficer,
            },
            commandPostRoster: {
              commander:
                payload.commandPostRoster?.commander || dailyDoc.commandPostRoster.commander,
              seniorOfficer:
                payload.commandPostRoster?.seniorOfficer ||
                dailyDoc.commandPostRoster.seniorOfficer,
              controller:
                payload.commandPostRoster?.controller ||
                dailyDoc.commandPostRoster.controller,
            },
            updatedAt: Date.now(),
          };
          await saveDailyScheduleDoc(nextDoc);
          if (payload.targetDate !== activeDate) {
            setWeekMonday(getMondayOfDate(payload.targetDate));
            setActiveDate(payload.targetDate);
          }
          flash(`📥 已成功匯入 ${payload.items.length} 筆 LINE 解析行程！`);
        }}
      />

      {/* 彈窗：LINE 全文預覽與排版切換 */}
      <ModalDialog
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title="📄 LINE 純文字工管表全文預覽"
        subtitle="未填寫的選填欄位自動隱藏不留空行，可直接切換電話顯示與排版風格"
        maxWidthClass="w-full max-w-3xl"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 font-semibold">
                <input
                  type="checkbox"
                  checked={includePhone}
                  onChange={(e) => setIncludePhone(e.target.checked)}
                  className="h-4 w-4 accent-emerald-600"
                />
                <span>📞 顯示聯絡電話</span>
              </label>
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 font-semibold">
                <input
                  type="checkbox"
                  checked={compactLines}
                  onChange={(e) => setCompactLines(e.target.checked)}
                  className="h-4 w-4 accent-emerald-600"
                />
                <span>緊湊無空行模式</span>
              </label>
              <select
                aria-label="選擇輸出排版風格"
                value={exportStyle}
                onChange={(e) => setExportStyle(e.target.value as 'detailed' | 'classic')}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold"
              >
                <option value="detailed">標準詳細版（雙軌派車／分列）</option>
                <option value="classic">傳統精簡版（原始符號縮排）</option>
              </select>
            </div>

            <button
              type="button"
              onClick={handleCopyFull}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-sm font-extrabold text-white hover:bg-emerald-700"
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              <span>{copiedFull ? '已複製全文！' : '一鍵複製全文'}</span>
            </button>
          </div>
        }
      >
        <pre className="whitespace-pre-wrap rounded-2xl border border-slate-200 bg-slate-50 p-4 font-sans text-sm leading-relaxed text-slate-900">
          {fullFormattedText}
        </pre>
      </ModalDialog>

      {/* 彈窗：修改綜整人 PIN 碼 */}
      <ModalDialog
        open={pinSettingOpen}
        onClose={() => setPinSettingOpen(false)}
        title="🔐 修改綜整人驗證 PIN 碼"
        subtitle="修改後將同步至雲端 Firestore settings/config（預設為 8888）"
        maxWidthClass="w-full max-w-md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (newPinValue.trim().length < 4) return;
            await saveSettingsConfig({ pinCode: newPinValue.trim() });
            setPinSettingOpen(false);
            flash('✅ 已更新綜整人 PIN 碼並同步至設定檔！');
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="new-pin-input" className="mb-1 block text-xs font-bold text-slate-700">
              新 PIN 碼（至少 4 碼）
            </label>
            <input
              id="new-pin-input"
              type="text"
              inputMode="numeric"
              minLength={4}
              required
              value={newPinValue}
              onChange={(e) => setNewPinValue(e.target.value)}
              className="min-h-[48px] w-full rounded-xl border border-slate-300 px-4 font-mono text-lg font-bold"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPinSettingOpen(false)}
              className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-bold text-slate-700"
            >
              取消
            </button>
            <button
              type="submit"
              className="min-h-[44px] rounded-xl bg-emerald-600 px-5 text-xs font-bold text-white hover:bg-emerald-700"
            >
              儲存新 PIN 碼
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
};
