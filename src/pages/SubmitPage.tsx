import React, { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import {
  BookMarked,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  History,
  Lock,
  MessageSquareText,
  RotateCcw,
  Send,
} from 'lucide-react';
import { HistorySearchModal } from '../components/HistorySearchModal';
import {
  createBlankScheduleItem,
  ItemEditorForm,
  ItemEditorModal,
} from '../components/ItemEditorModal';
import { PersonalDictModal } from '../components/PersonalDictModal';
import { ScheduleCard } from '../components/ScheduleCard';
import { createDefaultScheduleDoc, UNIT_LIST } from '../data/defaultSeeds';
import {
  deleteCustomScenarioSnippet,
  deleteScheduleItem,
  getLastSubmittedDraft,
  getOrCreateClientToken,
  getSavedReporterProfile,
  saveLastSubmittedDraft,
  saveReporterProfile,
  subscribeDailySchedule,
  subscribeDateRangeSummaries,
  subscribeScenarioSnippets,
  upsertScheduleItem,
  type DaySummaryBadge,
} from '../services/storageService';
import type {
  DailyScheduleDoc,
  ScenarioSnippet,
  ScheduleItem,
} from '../types/schedule';
import { getItemInterval } from '../utils/conflictEngine';
import { formatDailyScheduleToLine, formatSingleItemToLine } from '../utils/lineFormatter';

dayjs.locale('zh-tw');

export const SubmitPage: React.FC = () => {
  const tomorrowStr = useMemo(() => dayjs().add(1, 'day').format('YYYY-MM-DD'), []);
  const upcomingDates = useMemo(() => {
    const arr: string[] = [];
    for (let i = 0; i <= 6; i += 1) {
      arr.push(dayjs().add(i, 'day').format('YYYY-MM-DD'));
    }
    return arr;
  }, []);

  const [primaryDate, setPrimaryDate] = useState<string>(tomorrowStr);
  const [extraSyncDates, setExtraSyncDates] = useState<string[]>([]);
  const [summaries, setSummaries] = useState<Record<string, DaySummaryBadge>>({});

  const [dailyDoc, setDailyDoc] = useState<DailyScheduleDoc | null>(null);
  const [dayItems, setDayItems] = useState<ScheduleItem[]>([]);
  const [snippets, setSnippets] = useState<ScenarioSnippet[]>([]);

  const clientToken = useMemo(() => getOrCreateClientToken(), []);
  const [reporterUnit, setReporterUnit] = useState(() => getSavedReporterProfile().unit);
  const [reporterName, setReporterName] = useState(() => getSavedReporterProfile().name);
  const [reporterPhone, setReporterPhone] = useState(() => getSavedReporterProfile().phone);

  const [draft, setDraft] = useState<ScheduleItem>(() =>
    createBlankScheduleItem(tomorrowStr, 'submit_page')
  );

  const [dictOpen, setDictOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editingPendingItem, setEditingPendingItem] = useState<ScheduleItem | null>(null);

  const [submitBanner, setSubmitBanner] = useState<{
    message: string;
    copiedText: string;
  } | null>(null);
  const [copiedLockedText, setCopiedLockedText] = useState(false);
  const [showLineRef, setShowLineRef] = useState(true);
  const [lineRefOnlyVariable, setLineRefOnlyVariable] = useState(false);
  const [copiedDayLineRef, setCopiedDayLineRef] = useState(false);

  useEffect(() => {
    return subscribeDateRangeSummaries(upcomingDates, setSummaries);
  }, [upcomingDates]);

  useEffect(() => {
    return subscribeDailySchedule(primaryDate, (docData, list) => {
      setDailyDoc(docData);
      setDayItems(list);
    });
  }, [primaryDate]);

  useEffect(() => {
    return subscribeScenarioSnippets(setSnippets);
  }, []);

  useEffect(() => {
    setDraft((prev) => ({ ...prev, date: primaryDate }));
    setExtraSyncDates((prev) => prev.filter((d) => d !== primaryDate));
  }, [primaryDate]);

  const isLocked = dailyDoc?.status === 'locked';

  const dayLineScheduleText = useMemo(() => {
    const docToUse = dailyDoc || createDefaultScheduleDoc(primaryDate, 'open');
    const itemsToShow = lineRefOnlyVariable
      ? dayItems.filter((it) => !it.isRoutineBase)
      : dayItems;
    return formatDailyScheduleToLine(docToUse, itemsToShow, {
      style: 'detailed',
      includePhone: false,
      compact: false,
      markPending: true,
    });
  }, [dailyDoc, primaryDate, dayItems, lineRefOnlyVariable]);

  // 迷你時段佔用預覽條（顯示當日非固定底板之有效行程）
  const timelineBlocks = useMemo(() => {
    return dayItems
      .filter((it) => it.reviewStatus !== 'rejected' && it.isEnabled && !it.isTBD && !it.isRoutineBase)
      .map((it) => {
        const iv = getItemInterval(it);
        if (!iv) return null;
        // 對應 06:00 (360) ~ 22:00 (1320) 百分比座標
        const leftPct = Math.max(0, Math.min(96, ((iv.start - 360) / 960) * 100));
        const widthPct = Math.max(4, Math.min(100 - leftPct, ((iv.end - iv.start) / 960) * 100));
        return {
          id: it.id,
          title: it.title,
          time: it.endTime ? `${it.startTime}-${it.endTime}` : it.startTime,
          icon: it.categoryIcon,
          status: it.reviewStatus,
          leftPct,
          widthPct,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [dayItems]);

  // 本機填報人送出的待審單（或展示用待審單）
  const myPendingItems = useMemo(() => {
    return dayItems.filter(
      (it) =>
        it.reviewStatus === 'pending' &&
        (it.reporter?.clientToken === clientToken || it.reporter?.clientToken === 'demo-token')
    );
  }, [dayItems, clientToken]);

  const handleLoadLastDraft = () => {
    const last = getLastSubmittedDraft();
    if (!last) return;
    setDraft({
      ...createBlankScheduleItem(primaryDate, 'submit_page'),
      ...last,
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      date: primaryDate,
      reviewStatus: 'pending',
      source: 'submit_page',
    });
  };

  const handleApplyHistory = (histItem: ScheduleItem) => {
    setDraft({
      ...JSON.parse(JSON.stringify(histItem)),
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      date: primaryDate,
      reviewStatus: 'pending',
      source: 'submit_page',
      conflictAck: undefined,
    });
  };

  const handleSubmitScheduleItem = async (finalItem: ScheduleItem) => {
    saveReporterProfile({
      unit: reporterUnit,
      name: reporterName,
      phone: reporterPhone,
    });

    const targetDates = [
      primaryDate,
      ...extraSyncDates.filter((d) => summaries[d]?.status !== 'locked'),
    ];

    const now = Date.now();
    for (const d of targetDates) {
      const payload: ScheduleItem = {
        ...finalItem,
        id:
          d === primaryDate
            ? finalItem.id
            : `item-${now}-${d}-${Math.random().toString(36).slice(2, 6)}`,
        date: d,
        reviewStatus: 'pending',
        source: 'submit_page',
        reporter: {
          unit: reporterUnit,
          name: reporterName.trim() || `${reporterUnit}值星`,
          phone: reporterPhone.trim() || undefined,
          clientToken,
        },
        createdAt: now,
        updatedAt: now,
      };
      await upsertScheduleItem(payload);
    }

    saveLastSubmittedDraft(finalItem);

    const lineText = formatSingleItemToLine(finalItem, {
      style: 'detailed',
      includePhone: Boolean(reporterPhone.trim()),
      compact: false,
    });

    try {
      await navigator.clipboard.writeText(lineText);
    } catch {
      // ignore clipboard error
    }

    setSubmitBanner({
      message:
        targetDates.length > 1
          ? `✅ 已同步送出 ${targetDates.join('、')} 共 ${targetDates.length} 日待審單，並自動複製標準文字至剪貼簿！`
          : `✅ 已送出 ${primaryDate} 待審單至綜整台，並自動複製標準 LINE 文字！`,
      copiedText: lineText,
    });

    setDraft(createBlankScheduleItem(primaryDate, 'submit_page'));
    setExtraSyncDates([]);
  };

  const handleCopyOnlyWhenLocked = async () => {
    const lineText = formatSingleItemToLine(draft, {
      style: 'detailed',
      includePhone: true,
      compact: false,
    });
    const msg = `【鎖表後補登申請｜${primaryDate} ${reporterUnit} ${reporterName}】\n${lineText}`;
    try {
      await navigator.clipboard.writeText(msg);
      setCopiedLockedText(true);
      setTimeout(() => setCopiedLockedText(false), 2400);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-4 pb-24 md:pb-10">
      {/* 頂部：目標日期快選、多日同步勾選與工具列 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">
              📝 明日與未來勤務快選回報
            </h1>
            <p className="text-xs text-slate-500">
              填寫過程即時比對長官、場地、車輛與人員撞期；送出後自動複製 LINE 文字並進入待審收件匣
            </p>
          </div>

          {/* 右上角三大效率工具 */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setDictOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-slate-800"
            >
              <BookMarked className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              ⚙️ 我的常用詞庫
            </button>
            <button
              type="button"
              onClick={handleLoadLastDraft}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              🕘 帶入上次填報
            </button>
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
            >
              <History className="h-4 w-4" aria-hidden="true" />
              🔍 調用歷史參考
            </button>
          </div>
        </div>

        {/* 目標主日期選擇列 */}
        <div className="mt-3.5 space-y-2 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-700">選擇回報目標日期：</span>
            {upcomingDates.map((d) => {
              const isSelected = d === primaryDate;
              const isTmr = d === tomorrowStr;
              const locked = summaries[d]?.status === 'locked';
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setPrimaryDate(d)}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                    isSelected
                      ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                      : locked
                        ? 'border-red-200 bg-red-50/70 text-red-800'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span>{dayjs(d).format('MM/DD(dd)')}</span>
                  {isTmr && <span className="rounded bg-white/20 px-1 text-[10px]">明日</span>}
                  {locked && <Lock className="h-3 w-3" aria-hidden="true" />}
                </button>
              );
            })}
            <input
              type="date"
              aria-label="自選其他回報日期"
              value={primaryDate}
              onChange={(e) => {
                if (e.target.value) setPrimaryDate(e.target.value);
              }}
              className="min-h-[44px] rounded-xl border border-slate-300 px-2.5 font-mono text-xs font-bold"
            />
          </div>

          {/* 多日同步回報勾選 */}
          {!isLocked && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-semibold">多日連續勤務同步送出（選填）：</span>
              {upcomingDates
                .filter((d) => d !== primaryDate && summaries[d]?.status !== 'locked')
                .map((d) => {
                  const checked = extraSyncDates.includes(d);
                  return (
                    <label
                      key={d}
                      className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 font-semibold ${
                        checked
                          ? 'border-emerald-400 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setExtraSyncDates((prev) =>
                            e.target.checked ? [...prev, d] : prev.filter((x) => x !== d)
                          );
                        }}
                        className="h-3.5 w-3.5 accent-emerald-600"
                      />
                      <span>{dayjs(d).format('MM/DD(dd)')}</span>
                    </label>
                  );
                })}
            </div>
          )}
        </div>

        {/* 明日時段佔用迷你預覽條 */}
        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="flex items-center justify-between text-xs font-bold text-slate-700">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              {dayjs(primaryDate).format('MM/DD')} 當日時段佔用迷你預覽條（06:00 ～ 22:00）
            </span>
            <span className="text-slate-500">已排變動勤務 {timelineBlocks.length} 筆</span>
          </div>

          <div className="relative mt-2 h-8 w-full overflow-hidden rounded-lg bg-slate-200/80">
            {[6, 9, 12, 15, 18, 21].map((hr) => (
              <div
                key={hr}
                style={{ left: `${((hr * 60 - 360) / 960) * 100}%` }}
                className=" absolute inset-y-0 border-l border-slate-300/80 pl-1 text-[10px] font-mono text-slate-500"
              >
                {String(hr).padStart(2, '0')}
              </div>
            ))}
            {timelineBlocks.map((blk) => (
              <div
                key={blk.id}
                style={{ left: `${blk.leftPct}%`, width: `${blk.widthPct}%` }}
                title={`${blk.time} ${blk.title}`}
                className={`absolute bottom-1 top-3.5 rounded ${
                  blk.status === 'pending' ? 'bg-amber-500/85' : 'bg-emerald-600/85'
                }`}
              />
            ))}
          </div>

          {timelineBlocks.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {timelineBlocks.map((blk) => (
                <span
                  key={blk.id}
                  className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200"
                >
                  {blk.icon} {blk.time} {blk.title}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* 📱 目標日現有工管表 — LINE 訊息版全文對照（讓習慣看 LINE 訊息的同仁一眼看懂目前排程） */}
        <div className="mt-3 rounded-2xl border-2 border-emerald-200 bg-emerald-50/50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowLineRef((v) => !v)}
              aria-expanded={showLineRef}
              className="inline-flex min-h-[44px] items-center gap-2 text-left text-xs font-extrabold text-emerald-950 sm:text-sm"
            >
              <MessageSquareText className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              <span>
                📱 {dayjs(primaryDate).format('MM/DD(dd)')} 目前工管表（LINE 訊息版全文對照，含待審項目）
              </span>
              {showLineRef ? (
                <ChevronUp className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              )}
            </button>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLineRefOnlyVariable((v) => !v)}
                className={`min-h-[38px] rounded-xl px-2.5 py-1 text-xs font-bold ${
                  lineRefOnlyVariable
                    ? 'bg-emerald-700 text-white'
                    : 'bg-white text-slate-700 ring-1 ring-emerald-200'
                }`}
              >
                {lineRefOnlyVariable ? '顯示完整全表' : '只看變動勤務'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(dayLineScheduleText);
                    setCopiedDayLineRef(true);
                    setTimeout(() => setCopiedDayLineRef(false), 2000);
                  } catch {
                    // ignore
                  }
                }}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-700"
              >
                {copiedDayLineRef ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>已複製</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>複製當日 LINE 版</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {showLineRef && (
            <pre className="mt-2.5 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl border border-emerald-200 bg-white p-3.5 font-sans text-xs leading-relaxed text-slate-900 sm:text-sm">
              {dayLineScheduleText}
            </pre>
          )}
        </div>
      </section>

      {/* 送出成功與剪貼簿通知橫幅 */}
      {submitBanner && (
        <section
          role="status"
          className="space-y-2 rounded-2xl border-2 border-emerald-400 bg-emerald-50 p-4 text-emerald-950 shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="font-extrabold">{submitBanner.message}</div>
            <button
              type="button"
              onClick={() => setSubmitBanner(null)}
              className="min-h-[40px] rounded-lg px-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
            >
              關閉
            </button>
          </div>
          <pre className="whitespace-pre-wrap rounded-xl border border-emerald-200 bg-white p-3 font-sans text-xs text-slate-800">
            {submitBanner.copiedText}
          </pre>
        </section>
      )}

      {/* 填報人單位與聯絡資訊列 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="mb-2 text-xs font-extrabold uppercase tracking-wider text-slate-500">
          回報人身分（自動記憶於您的手機免重填）
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="rep-unit" className="mb-1 block text-xs font-bold text-slate-700">
              回報單位
            </label>
            <select
              id="rep-unit"
              value={reporterUnit}
              onChange={(e) => setReporterUnit(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold"
            >
              {UNIT_LIST.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rep-name" className="mb-1 block text-xs font-bold text-slate-700">
              填報人級職姓名
            </label>
            <input
              id="rep-name"
              type="text"
              value={reporterName}
              onChange={(e) => setReporterName(e.target.value)}
              placeholder="例：中尉楊華仲"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="rep-phone" className="mb-1 block text-xs font-bold text-slate-700">
              聯絡手機（選填，方便綜整人協調）
            </label>
            <input
              id="rep-phone"
              type="tel"
              autoComplete="tel"
              value={reporterPhone}
              onChange={(e) => setReporterPhone(e.target.value)}
              placeholder="0912-345-678"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 font-mono text-sm"
            />
          </div>
        </div>
      </section>

      {/* 鎖表紅底封存攔截橫幅 vs 正常送審模式 */}
      {isLocked && (
        <section
          role="alert"
          className="space-y-3 rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-red-950 shadow-sm"
        >
          <div className="flex items-start gap-2.5">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
            <div>
              <h2 className="text-base font-extrabold">
                🔒 {dayjs(primaryDate).format('MM/DD(dd)')} 工管表已核定封存，後端線上收件已鎖定！
              </h2>
              <p className="mt-0.5 text-xs text-red-800 sm:text-sm">
                為避免核定發布後靜默插單漏看，系統已自動關閉該日資料庫寫入。您仍可使用下方快選器組裝內容，點擊「純複製文字私訊綜整人」申請人工補登！
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCopyOnlyWhenLocked}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-red-700 sm:w-auto"
          >
            {copiedLockedText ? (
              <>
                <Check className="h-5 w-5" aria-hidden="true" />
                <span>已複製補登申請文字！請直接貼給綜整人</span>
              </>
            ) : (
              <>
                <Copy className="h-5 w-5" aria-hidden="true" />
                <span>📋 純複製標準文字私訊綜整人補登</span>
              </>
            )}
          </button>
        </section>
      )}

      {/* 主快選回報表單 */}
      {!isLocked ? (
        <ItemEditorForm
          value={draft}
          onChange={setDraft}
          existingDayItems={dayItems}
          snippets={snippets}
          onDeleteCustomSnippet={deleteCustomScenarioSnippet}
          isAdminMode={false}
          requireConflictAckOnError={true}
          submitLabel="🚀 送出明日行程並自動複製 LINE 文字"
          onSubmit={handleSubmitScheduleItem}
        />
      ) : (
        <div className="opacity-95">
          <ItemEditorForm
            value={draft}
            onChange={setDraft}
            existingDayItems={dayItems}
            snippets={snippets}
            isAdminMode={false}
            requireConflictAckOnError={false}
            submitLabel="📋 封存狀態：點擊複製補登文字（不寫入後端）"
            onSubmit={handleCopyOnlyWhenLocked}
          />
        </div>
      )}

      {/* 我在此日期已送出的待審單（鎖表前可隨時修改或撤回） */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <Send className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <span>📬 該日待審核清單（鎖表前可隨時修改或撤回）</span>
          </div>
          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900">
            {myPendingItems.length} 筆
          </span>
        </div>

        {myPendingItems.length === 0 ? (
          <p className="text-xs text-slate-500 sm:text-sm">
            目前在 {dayjs(primaryDate).format('MM/DD')} 尚無您送出的待審單。
          </p>
        ) : (
          <div className="space-y-3">
            {myPendingItems.map((pItem) => (
              <ScheduleCard
                key={pItem.id}
                item={pItem}
                mode={isLocked ? 'board' : 'reporter'}
                onEdit={isLocked ? undefined : (it) => setEditingPendingItem(it)}
                onDelete={
                  isLocked
                    ? undefined
                    : async (it) => {
                        await deleteScheduleItem(it.date, it.id);
                      }
                }
              />
            ))}
          </div>
        )}
      </section>

      <PersonalDictModal open={dictOpen} onClose={() => setDictOpen(false)} />
      <HistorySearchModal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onSelectHistoryItem={handleApplyHistory}
      />
      <ItemEditorModal
        open={Boolean(editingPendingItem)}
        initialItem={editingPendingItem}
        existingDayItems={dayItems}
        snippets={snippets}
        isAdminMode={false}
        title="✏️ 修改待審行程單"
        submitLabel="儲存修改並更新待審單"
        onClose={() => setEditingPendingItem(null)}
        onSave={async (updated) => {
          await upsertScheduleItem({
            ...updated,
            reviewStatus: 'pending',
          });
        }}
      />
    </div>
  );
};
