import React, { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import { CalendarCheck2, Star } from 'lucide-react';
import { UnifiedEditorForm } from '../components/UnifiedEditor';
import { subscribeDailySchedule, upsertScheduleItem } from '../services/storageService';
import type { DailyScheduleDoc, ScheduleItem } from '../types/schedule';
import { copyText } from '../utils/clipboard';
import { formatSingleItemToLine } from '../utils/lineFormatter';
import { stashDraft, takeDraft, type FavReturn } from '../utils/favBridge';
import { createBlankUnifiedItem, nextSortOrder, sortByTime } from '../utils/unified';

dayjs.locale('zh-tw');

interface AddPageProps {
  selectedDate: string;
  onChangeDate: (d: string) => void;
  onGoBoard: (date: string) => void;
  onOpenFavorites: (where: FavReturn) => void;
}

export const AddPage: React.FC<AddPageProps> = ({ selectedDate, onChangeDate, onGoBoard, onOpenFavorites }) => {
  const todayStr = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const tomorrowStr = useMemo(() => dayjs().add(1, 'day').format('YYYY-MM-DD'), []);
  // 從「常用儲存」返回：恢復剛才填到一半的表單；否則預設對齊工管表目前正在看的日期（避免核定該日後切到新增卻存到別天）
  const [restored] = useState(() => takeDraft('add'));
  const initialDate = restored?.item.date || selectedDate || todayStr;
  const [date, setDateState] = useState(initialDate);
  const [draft, setDraft] = useState<ScheduleItem>(() => restored?.item || createBlankUnifiedItem(initialDate));
  const [dailyDoc, setDailyDoc] = useState<DailyScheduleDoc | null>(null);
  const [dayItems, setDayItems] = useState<ScheduleItem[]>([]);
  const [done, setDone] = useState<{ title: string; date: string; text: string; copied: boolean; isPostApprovalNew: boolean } | null>(null);

  const setDate = (nextDate: string) => {
    setDateState(nextDate);
    onChangeDate(nextDate);
  };

  const dates = useMemo(() => {
    const arr: string[] = [];
    for (let i = 0; i <= 6; i += 1) arr.push(dayjs(todayStr).add(i, 'day').format('YYYY-MM-DD'));
    if (date && !arr.includes(date)) {
      arr.push(date);
    }
    return arr;
  }, [todayStr, date]);

  useEffect(
    () =>
      subscribeDailySchedule(date, (d, list) => {
        setDailyDoc(d);
        setDayItems(list);
      }),
    [date]
  );
  useEffect(() => setDraft((prev) => ({ ...prev, date })), [date]);

  const activeCount = sortByTime(
    dayItems.filter((it) => it.isEnabled !== false && it.reviewStatus !== 'rejected' && !it.cancelledAfterApproval)
  ).length;

  return (
    <div className="space-y-3 pb-[calc(11rem+env(safe-area-inset-bottom,0px))] md:pb-24">
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">➕ 新增行程／會議</h1>
            <p className="mt-0.5 text-sm text-slate-600">
              填完儲存後<strong>直接上表</strong>（不設審核，時間填「待定」或「待確認」也能先上表），自動依時間排序並複製 LINE 文字。
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stashDraft('add', { item: { ...draft, date } });
              onOpenFavorites('add');
            }}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border-2 border-amber-400 bg-amber-50 px-3.5 text-sm font-extrabold text-amber-950 hover:bg-amber-100"
          >
            <Star className="h-4 w-4 text-amber-600" aria-hidden="true" />
            從常用行程多選上表
          </button>
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm font-extrabold text-slate-900">日期</legend>
          <div className="flex flex-wrap items-center gap-1.5">
            {dates.map((d) => {
              const sel = d === date;
              return (
                <label
                  key={d}
                  className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-xl border px-3 text-sm font-bold ${
                    sel ? 'border-emerald-700 bg-emerald-600 text-white' : 'border-slate-300 bg-slate-50 text-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="add-date"
                    checked={sel}
                    onChange={() => setDate(d)}
                    className="visually-hidden"
                  />
                  {dayjs(d).format('MM/DD(dd)')}
                  {d === todayStr && <span className="text-xs opacity-80">今日</span>}
                  {d === tomorrowStr && <span className="text-xs opacity-80">明日</span>}
                </label>
              );
            })}
            <label htmlFor="add-date-other" className="visually-hidden">
              其他日期
            </label>
            <input
              id="add-date-other"
              type="date"
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="min-h-[44px] min-w-0 max-w-full rounded-xl border border-slate-400 bg-white px-2.5 font-mono text-base"
            />
          </div>
          <p className="mt-1.5 text-xs text-slate-500">
            {dayjs(date).format('MM/DD')} 目前已有 {activeCount} 項，撞期會在下方即時提醒。
          </p>
          {dailyDoc?.approval && (
            <p className="mt-2 rounded-xl bg-slate-900 px-3 py-2 text-xs font-extrabold text-amber-300">
              📌 {dayjs(date).format('MM/DD（dd）')} 工管表已核定（最後審核人：{dailyDoc.approval.approvedByName}）：免登入新增的行程儲存後會直接上表並標示【NEW】，該日工管表將自動切換為【RENEW】。
            </p>
          )}
        </fieldset>
      </section>

      {done && (
        <section role="status" className="space-y-2 rounded-2xl border-2 border-emerald-400 bg-emerald-50 p-4">
          <p className="font-extrabold text-emerald-950">
            ✅ 「{done.title}」已上表至 {dayjs(done.date).format('MM/DD（dd）')}
            {done.isPostApprovalNew ? '（已標示【NEW】並切換【RENEW】）' : ''}
            {done.copied ? '，LINE 文字已複製，可直接貼上' : ''}
          </p>
          <pre className="whitespace-pre-wrap rounded-xl border border-emerald-200 bg-white p-3 font-sans text-sm text-slate-900">
            {done.text}
          </pre>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onGoBoard(done.date)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white"
            >
              <CalendarCheck2 className="h-4 w-4" aria-hidden="true" />
              看 {dayjs(done.date).format('MM/DD')} 工管表
            </button>
            <button
              type="button"
              onClick={() => setDone(null)}
              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700"
            >
              繼續新增
            </button>
          </div>
        </section>
      )}

      <UnifiedEditorForm
        value={draft}
        onChange={setDraft}
        dayItems={dayItems}
        submitLabel="🚀 儲存上表並複製 LINE"
        onSubmit={async (f) => {
          const now = Date.now();
          const isPostApprovalNew = Boolean(dailyDoc?.approval);
          const payload: ScheduleItem = {
            ...f,
            date,
            source: 'submit_page',
            sortOrder: nextSortOrder(dayItems),
            createdAt: now,
            updatedAt: now,
          };
          await upsertScheduleItem(payload);
          const text = formatSingleItemToLine(payload, {
            includePhone: true,
            compact: false,
            postApprovalTag: isPostApprovalNew ? 'NEW' : undefined,
          });
          const copied = await copyText(text);
          setDone({ title: payload.title, date, text, copied, isPostApprovalNew });
          setDraft(createBlankUnifiedItem(date));
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
    </div>
  );
};
