import React, { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  History,
  Plus,
  Printer,
  Search,
  Share2,
  Shield,
} from 'lucide-react';
import { UnifiedCard } from '../components/UnifiedCard';
import { buildSavedTemplate, UnifiedEditorModal } from '../components/UnifiedEditor';
import { createDefaultScheduleDoc } from '../data/defaultSeeds';
import { upsertSavedItem } from '../services/personalDictService';
import {
  batchSaveDayItems,
  deleteScheduleItem,
  saveDailyScheduleDoc,
  subscribeDailySchedule,
  subscribeDateRangeSummaries,
  upsertScheduleItem,
  type DaySummaryBadge,
} from '../services/storageService';
import type { DailyScheduleDoc, ScheduleItem } from '../types/schedule';
import { copyText, downloadText, shareText } from '../utils/clipboard';
import { formatDailyScheduleToLine } from '../utils/lineFormatter';
import {
  createBlankUnifiedItem,
  kindOf,
  newItemId,
  sectionOf,
  SECTION_META,
  sortByTime,
  toUnified,
  type DaySection,
} from '../utils/unified';

dayjs.locale('zh-tw');

type KindFilter = 'all' | 'meeting' | 'task';

interface BoardPageProps {
  selectedDate: string;
  onChangeDate: (d: string) => void;
}

export const BoardPage: React.FC<BoardPageProps> = ({ selectedDate, onChangeDate }) => {
  const todayStr = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const [dailyDoc, setDailyDoc] = useState<DailyScheduleDoc | null>(null);
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [summaries, setSummaries] = useState<Record<string, DaySummaryBadge>>({});
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [includePhone, setIncludePhone] = useState(false);
  const [exportMsg, setExportMsg] = useState('');
  const [editing, setEditing] = useState<ScheduleItem | null>(null);
  const [editorTitle, setEditorTitle] = useState('');
  const [rosterOpen, setRosterOpen] = useState(false);
  const [rosterDraft, setRosterDraft] = useState<DailyScheduleDoc | null>(null);
  const [showLinePreview, setShowLinePreview] = useState(false);

  const stripDates = useMemo(() => {
    const arr: string[] = [];
    for (let i = -3; i <= 7; i += 1) arr.push(dayjs(todayStr).add(i, 'day').format('YYYY-MM-DD'));
    return arr;
  }, [todayStr]);

  useEffect(
    () =>
      subscribeDailySchedule(selectedDate, (d, list) => {
        setDailyDoc(d);
        setItems(list);
      }),
    [selectedDate]
  );

  useEffect(() => subscribeDateRangeSummaries(stripDates, setSummaries), [stripDates]);

  /** 不設審核：所有未被退回且啟用的項目都直接上表，並依時間自動排序 */
  const activeItems = useMemo(
    () => sortByTime(items.filter((it) => it.isEnabled && it.reviewStatus !== 'rejected')),
    [items]
  );

  const meetingCount = activeItems.filter((it) => kindOf(it) === 'meeting').length;

  const visibleItems = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return activeItems.filter((it) => {
      if (kindFilter !== 'all' && kindOf(it) !== kindFilter) return false;
      if (!kw) return true;
      const u = toUnified(it);
      const hay = [
        it.title,
        u.timeLabel,
        u.locations.join(' '),
        u.host,
        u.convenorName,
        u.attendees.join(' '),
        u.carryItems.join(' '),
        ...u.vehicles.map((v) => `${v.plate} ${v.commander} ${v.driver}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(kw);
    });
  }, [activeItems, kindFilter, keyword]);

  // 依時間分段並計算全日流水號
  const sections = useMemo(() => {
    const indexMap = new Map(activeItems.map((it, i) => [it.id, i + 1]));
    return (['morning', 'afternoon', 'evening', 'tbd'] as DaySection[])
      .map((sec) => ({
        sec,
        list: visibleItems.filter((it) => sectionOf(it) === sec),
      }))
      .filter((s) => s.list.length > 0)
      .map((s) => ({ ...s, indexMap }));
  }, [visibleItems, activeItems]);

  const docForExport = dailyDoc || createDefaultScheduleDoc(selectedDate, 'open');
  const exportItems = kindFilter === 'all' && !keyword.trim() ? activeItems : visibleItems;
  const fullText = useMemo(
    () => formatDailyScheduleToLine(docForExport, exportItems, { includePhone, compact: false }),
    [docForExport, exportItems, includePhone]
  );

  const flash = (msg: string) => {
    setExportMsg(msg);
    window.setTimeout(() => setExportMsg(''), 2600);
  };

  const handleCopyAll = async () => {
    flash((await copyText(fullText)) ? `✅ 已複製 ${exportItems.length} 項工管表，可直接貼到 LINE` : '❌ 複製失敗，請長按下方預覽文字手動複製');
  };
  const handleShare = async () => {
    const r = await shareText(`${dayjs(selectedDate).format('MM/DD')} 工管表`, fullText);
    if (r === 'copied') flash('此裝置不支援分享，已改為複製到剪貼簿');
  };
  const handleDownload = () => {
    downloadText(`工管表_${selectedDate}.txt`, fullText);
    flash('📄 已下載文字檔');
  };

  const openNew = () => {
    setEditorTitle(`➕ 新增 ${dayjs(selectedDate).format('MM/DD(dd)')} 行程／會議`);
    setEditing(createBlankUnifiedItem(selectedDate));
  };

  const handleDelete = async (it: ScheduleItem) => {
    if (!window.confirm(`確定刪除「${it.title}」？`)) return;
    await deleteScheduleItem(it.date, it.id);
    flash(`🗑 已刪除「${it.title}」`);
  };

  const handleSaveFavorite = (it: ScheduleItem) => {
    upsertSavedItem(buildSavedTemplate(it));
    flash(`⭐ 已存成常用行程「${it.title}」`);
  };

  const handleCopyPrevDay = async () => {
    const prev = dayjs(selectedDate).subtract(1, 'day').format('YYYY-MM-DD');
    const prevItems = await new Promise<ScheduleItem[]>((resolve) => {
      let unsub: (() => void) | null = null;
      let done = false;
      unsub = subscribeDailySchedule(prev, (_d, list) => {
        if (done) return;
        done = true;
        window.setTimeout(() => {
          unsub?.();
          resolve(list);
        }, 0);
      });
    });
    const src = prevItems.filter((it) => it.isEnabled && it.reviewStatus !== 'rejected');
    const existingKeys = new Set(activeItems.map((it) => `${it.startTime}|${it.title}`));
    const toAdd = src
      .filter((it) => !existingKeys.has(`${it.startTime}|${it.title}`))
      .map((it) => ({
        ...JSON.parse(JSON.stringify(it)),
        id: newItemId(),
        date: selectedDate,
        reviewStatus: 'approved' as const,
        source: 'inherited' as const,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }));
    if (toAdd.length === 0) {
      flash('前一天沒有可複製的新行程');
      return;
    }
    if (!window.confirm(`要把前一天（${dayjs(prev).format('MM/DD')}）的 ${toAdd.length} 項行程複製到本日嗎？`)) return;
    await batchSaveDayItems(selectedDate, toAdd);
    flash(`📥 已複製 ${toAdd.length} 項行程`);
  };

  const filterBtns: { id: KindFilter; label: string }[] = [
    { id: 'all', label: `全部 ${activeItems.length}` },
    { id: 'meeting', label: `📌 會議 ${meetingCount}` },
    { id: 'task', label: `📋 行程 ${activeItems.length - meetingCount}` },
  ];

  return (
    <div className="space-y-3 pb-28 md:pb-10">
      {/* 日期列 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-card print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">
            {dayjs(selectedDate).format('YYYY/MM/DD（dd）')} 工管表
          </h1>
          <div className="flex items-center gap-2 print:hidden">
            {selectedDate !== todayStr && (
              <button
                type="button"
                onClick={() => onChangeDate(todayStr)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-slate-50 px-3 text-sm font-bold text-slate-700"
              >
                回今日
              </button>
            )}
            <div className="relative flex items-center">
              <label htmlFor="board-date" className="visually-hidden">
                選擇日期
              </label>
              <Calendar className="pointer-events-none absolute left-3 h-4 w-4 text-slate-500" aria-hidden="true" />
              <input
                id="board-date"
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && onChangeDate(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-400 bg-white pl-9 pr-2 font-mono text-base font-bold"
              />
            </div>
          </div>
        </div>
        <div
          role="region"
          aria-label="快速切換日期"
          tabIndex={0}
          className="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto overscroll-x-contain pb-1 print:hidden"
        >
          {stripDates.map((d) => {
            const sel = d === selectedDate;
            const isToday = d === todayStr;
            return (
              <button
                key={d}
                type="button"
                onClick={() => onChangeDate(d)}
                aria-current={sel ? 'date' : undefined}
                className={`flex min-h-[56px] min-w-[64px] shrink-0 flex-col items-center justify-center rounded-xl border px-2 text-xs transition ${
                  sel
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : isToday
                      ? 'border-emerald-400 bg-emerald-50 text-emerald-950'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="opacity-80">{isToday ? '今日' : dayjs(d).format('dd')}</span>
                <span className="font-mono text-sm font-extrabold">{dayjs(d).format('MM/DD')}</span>
                <span className="text-[11px]">{summaries[d]?.totalApprovedCount ?? 0}+</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 一鍵輸出 */}
      <section
        aria-label="一鍵輸出"
        className="space-y-2.5 rounded-2xl bg-slate-900 p-3.5 text-white shadow-elevated print:hidden"
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <button
            type="button"
            onClick={handleCopyAll}
            className="col-span-2 inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-base font-extrabold text-slate-950 hover:bg-emerald-400 sm:col-span-1"
          >
            <Copy className="h-5 w-5" aria-hidden="true" />
            一鍵複製 LINE
          </button>
          <button
            type="button"
            onClick={handleShare}
            className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-slate-700 px-3 text-sm font-bold hover:bg-slate-600"
          >
            <Share2 className="h-4 w-4" aria-hidden="true" />
            分享
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-slate-700 px-3 text-sm font-bold hover:bg-slate-600"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            列印/PDF
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="col-span-2 inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-slate-700 px-3 text-sm font-bold hover:bg-slate-600 sm:col-span-1"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            下載文字檔
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 font-semibold">
            <input
              type="checkbox"
              checked={includePhone}
              onChange={(e) => setIncludePhone(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            輸出包含電話
          </label>
          <button
            type="button"
            onClick={() => setShowLinePreview((v) => !v)}
            aria-expanded={showLinePreview}
            className="inline-flex min-h-[40px] items-center gap-1 font-bold text-emerald-300"
          >
            {showLinePreview ? '收合' : '看'} LINE 全文
            {showLinePreview ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
        <p role="status" className="min-h-[1.25rem] text-sm font-bold text-emerald-300">
          {exportMsg}
        </p>
        {showLinePreview && (
          <pre className="max-h-96 overflow-y-auto overscroll-contain whitespace-pre-wrap rounded-xl bg-white p-3.5 font-sans text-sm leading-relaxed text-slate-900">
            {fullText}
          </pre>
        )}
      </section>

      {/* 篩選 */}
      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-card print:hidden">
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="類型篩選">
          {filterBtns.map((b) => (
            <button
              key={b.id}
              type="button"
              aria-pressed={kindFilter === b.id}
              onClick={() => setKindFilter(b.id)}
              className={`min-h-[44px] rounded-xl px-2 text-sm font-bold ${
                kindFilter === b.id ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
        <search>
          <div className="relative">
            <label htmlFor="board-search" className="visually-hidden">
              搜尋
            </label>
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="board-search"
              type="search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜尋人名、車號、地點…"
              autoCorrect="off"
              spellCheck={false}
              className="min-h-[44px] w-full rounded-xl border border-slate-400 bg-slate-50 pl-10 pr-3 text-base focus:bg-white"
            />
          </div>
        </search>
      </section>

      {/* 依時間自動排序、分段排版 */}
      <section aria-label="當日行程（依時間排序）" className="space-y-4">
        {sections.length === 0 ? (
          <div className="space-y-3 rounded-2xl border border-dashed border-slate-300 bg-white py-10 text-center">
            <p className="text-base font-bold text-slate-600">這一天還沒有行程</p>
            <div className="flex flex-wrap justify-center gap-2 print:hidden">
              <button
                type="button"
                onClick={openNew}
                className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                新增行程／會議
              </button>
              <button
                type="button"
                onClick={handleCopyPrevDay}
                className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700"
              >
                <History className="h-4 w-4" aria-hidden="true" />
                複製前一天
              </button>
            </div>
          </div>
        ) : (
          sections.map(({ sec, list, indexMap }) => (
            <div key={sec} className="space-y-2">
              <h2 className="sticky top-[3.6rem] z-10 flex items-center gap-2 bg-slate-50/95 py-1.5 text-sm font-extrabold text-slate-700 backdrop-blur print:static">
                <span className="rounded-lg bg-slate-800 px-2.5 py-0.5 text-white">{SECTION_META[sec].label}</span>
                <span className="text-slate-500">{list.length} 項</span>
              </h2>
              {list.map((it) => (
                <UnifiedCard
                  key={it.id}
                  item={it}
                  index={indexMap.get(it.id) ?? 0}
                  includePhone={includePhone}
                  onEdit={(x) => {
                    setEditorTitle('✏️ 編輯行程');
                    setEditing(x);
                  }}
                  onDelete={handleDelete}
                  onSaveFavorite={handleSaveFavorite}
                />
              ))}
            </div>
          ))
        )}
      </section>

      {sections.length > 0 && (
        <div className="flex justify-center print:hidden">
          <button
            type="button"
            onClick={handleCopyPrevDay}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-bold text-slate-600 hover:bg-slate-100"
          >
            <History className="h-4 w-4" aria-hidden="true" />
            把前一天的行程複製過來
          </button>
        </div>
      )}

      {/* 留職編組 */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-card">
        <button
          type="button"
          onClick={() => {
            setRosterOpen((v) => !v);
            setRosterDraft(null);
          }}
          aria-expanded={rosterOpen}
          className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-extrabold text-slate-900"
        >
          <span className="inline-flex items-center gap-2">
            <Shield className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            留職編組／戰情中心
          </span>
          {rosterOpen ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
        </button>
        {rosterOpen && dailyDoc && (
          <div className="space-y-2 border-t border-slate-100 p-4 text-sm">
            {rosterDraft ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await saveDailyScheduleDoc(rosterDraft);
                  setRosterDraft(null);
                  flash('✅ 留職編組已更新');
                }}
                className="grid grid-cols-1 gap-2 sm:grid-cols-2"
              >
                {(
                  [
                    ['dutyRoster', 'unitCommander', '留守主官'],
                    ['dutyRoster', 'dutyOfficer', '值日官'],
                    ['commandPostRoster', 'commander', '戰情中心留守主官'],
                    ['commandPostRoster', 'seniorOfficer', '戰情中心高勤官'],
                    ['commandPostRoster', 'controller', '指管長'],
                  ] as const
                ).map(([group, key, label]) => (
                  <div key={`${group}-${key}`}>
                    <label htmlFor={`roster-${key}`} className="mb-1 block text-xs font-bold text-slate-600">
                      {label}
                    </label>
                    <input
                      id={`roster-${key}`}
                      type="text"
                      value={(rosterDraft[group] as Record<string, string>)[key] || ''}
                      onChange={(e) =>
                        setRosterDraft({
                          ...rosterDraft,
                          [group]: { ...rosterDraft[group], [key]: e.target.value },
                        })
                      }
                      className="min-h-[44px] w-full rounded-xl border border-slate-400 px-3 text-base"
                    />
                  </div>
                ))}
                <div className="flex gap-2 sm:col-span-2">
                  <button type="submit" className="min-h-[44px] rounded-xl bg-emerald-600 px-4 font-bold text-white">
                    儲存
                  </button>
                  <button
                    type="button"
                    onClick={() => setRosterDraft(null)}
                    className="min-h-[44px] rounded-xl border border-slate-300 px-4 font-bold text-slate-700"
                  >
                    取消
                  </button>
                </div>
              </form>
            ) : (
              <>
                <p>
                  留守主官：<strong>{dailyDoc.dutyRoster.unitCommander || '未填'}</strong>｜值日官：
                  <strong>{dailyDoc.dutyRoster.dutyOfficer || '未填'}</strong>
                </p>
                <p>
                  戰情中心：<strong>{dailyDoc.commandPostRoster.commander || '未填'}</strong>｜高勤官：
                  <strong>{dailyDoc.commandPostRoster.seniorOfficer || '未填'}</strong>｜指管長：
                  <strong>{dailyDoc.commandPostRoster.controller || '未填'}</strong>
                </p>
                <button
                  type="button"
                  onClick={() => setRosterDraft(JSON.parse(JSON.stringify(dailyDoc)))}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-4 font-bold text-slate-700 print:hidden"
                >
                  修改
                </button>
              </>
            )}
          </div>
        )}
      </section>

      {/* 浮動新增鈕 */}
      <button
        type="button"
        onClick={openNew}
        className="fixed bottom-[5.25rem] right-4 z-20 inline-flex min-h-[56px] items-center gap-2 rounded-full bg-emerald-600 px-5 text-base font-extrabold text-white shadow-elevated hover:bg-emerald-700 md:bottom-6 print:hidden"
      >
        <Plus className="h-5 w-5" aria-hidden="true" />
        新增
      </button>

      <UnifiedEditorModal
        open={Boolean(editing)}
        initialItem={editing}
        dayItems={items}
        title={editorTitle}
        submitLabel="💾 儲存（直接上表）"
        onClose={() => setEditing(null)}
        onSave={async (f) => {
          await upsertScheduleItem(f);
          flash(`✅ 已儲存「${f.title}」，已自動依時間排入工管表`);
        }}
      />

      {/* 列印專用頁尾 */}
      <div className="hidden print:block print:pt-2 print:text-xs print:text-slate-600">
        列印時間：{dayjs().format('YYYY/MM/DD HH:mm')}｜共 {exportItems.length} 項
      </div>
    </div>
  );
};

