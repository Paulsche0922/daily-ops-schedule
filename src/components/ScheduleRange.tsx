import { useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { Check, ChevronRight, Copy } from 'lucide-react';
import { fetchDailyScheduleDoc, fetchDailyScheduleItems } from '../services/storageService';
import { copyText } from '../utils/clipboard';
import { formatLocationsSmart, formatScheduleRangeToLine, stripDuplicateLeadingTime } from '../utils/lineFormatter';
import { roleBadgesOf, stripScheduleEmojis } from '../utils/roleBadge';
import { computeDayApprovalView } from '../utils/scheduleDiff';
import { remarkOf, toUnified } from '../utils/unified';

type Day = { date: string; view: ReturnType<typeof computeDayApprovalView> };
type Props = { date: string; search?: boolean; onJump: (date: string, id: string) => void };

async function readDay(date: string): Promise<Day> {
  const [doc, items] = await Promise.all([fetchDailyScheduleDoc(date), fetchDailyScheduleItems(date)]);
  return { date, view: computeDayApprovalView(doc, items) };
}

export function ScheduleRange({ date, search, onJump }: Props) {
  const [from, setFrom] = useState(date);
  const [to, setTo] = useState(dayjs(date).add(6, 'day').format('YYYY-MM-DD'));
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<{ key: string; days: Day[]; error?: string }>();
  const [copied, setCopied] = useState(false);
  const key = from + '/' + to;
  const days = result?.key === key ? result.days : [];
  const status = result?.key === key ? result.error : '讀取中…';
  const term = query.trim().toLowerCase();
  const enabled = !search || Boolean(term);
  const count = dayjs(to).diff(dayjs(from), 'day') + 1;
  const valid = Boolean(from && to && count > 0 && count <= 31);

  useEffect(() => {
    let stopped = false;
    if (!enabled || !valid) return;
    async function load() {
      const loaded: Day[] = [];
      for (let i = 0; i < count && !stopped; i += 4) {
        const batch = Array.from({ length: Math.min(4, count - i) }, (_, j) =>
          readDay(dayjs(from).add(i + j, 'day').format('YYYY-MM-DD')));
        loaded.push(...await Promise.all(batch));
      }
      if (!stopped) {
        setResult({ key, days: loaded });
      }
    }
    const timer = window.setTimeout(() => {
      load().catch(() => { if (!stopped) setResult({ key, days: [], error: '讀取失敗，請稍後重試' }); });
    }, search ? 250 : 0);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [from, count, valid, enabled, search, key]);

  const groups = days.map(({ date: day, view }) => ({
    day,
    view,
    rows: view.displayItems.filter((item) => !term ||
      [item.title, ...toUnified(item).locations, remarkOf(item)].some((s) => s?.toLowerCase().includes(term))),
  })).filter((group) => !search || group.rows.length);

  const nonEmptyGroups = groups.filter((g) => g.rows.length > 0);
  const handleCopyRange = async () => {
    const text = formatScheduleRangeToLine(
      nonEmptyGroups.map((g) => ({
        date: g.day,
        items: g.rows,
        itemTags: g.view.itemTags,
        itemChangeNotes: g.view.itemChangeNotes,
      })),
      { includePhone: false, compact: false }
    );
    if (!text) return;
    const ok = await copyText(text);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="ops-range">
      {search && (
        <>
          <input
            type="search"
            aria-label="搜尋關鍵字"
            placeholder="標題、地點或備註"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <details>
            <summary>進階篩選</summary>
            <div className="ops-dates">
              <label className="text-xs font-bold text-slate-600">
                開始日期
                <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="text-xs font-bold text-slate-600">
                結束日期
                <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
            </div>
            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => {
                  setFrom(dayjs().subtract(30, 'day').format('YYYY-MM-DD'));
                  setTo(dayjs().subtract(1, 'day').format('YYYY-MM-DD'));
                }}
              >
                過去 30 天
              </button>
              <button
                type="button"
                onClick={() => {
                  setFrom(date);
                  setTo(dayjs(date).add(6, 'day').format('YYYY-MM-DD'));
                }}
              >
                目前 7 天
              </button>
            </div>
          </details>
          <small className="font-mono text-xs text-slate-500">{from} ～ {to}</small>
        </>
      )}

      {nonEmptyGroups.length > 0 && (
        <div className="ops-range-bar">
          <button
            type="button"
            onClick={() => void handleCopyRange()}
            className="ops-act primary"
          >
            {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            {copied ? '已複製區間 LINE' : '一鍵複製區間 LINE'}
          </button>
        </div>
      )}

      {(!valid || !enabled || status || !groups.length) && (
        <p role="status" className="text-sm font-medium text-slate-500">
          {!valid ? '請選擇 1 至 31 天' : !enabled ? '輸入關鍵字搜尋' : status || '查無行程'}
        </p>
      )}

      {groups.map(({ day, view, rows }) => (
        <section key={day} className="ops-range-card">
          <h2 className="ops-range-head">
            <span>{dayjs(day).format('M 月 D 日（週dd）')}</span>
            <span className="inline-flex items-center gap-2">
              {view.state === 'renew' && <span className="ops-tag updated">RENEW</span>}
              {view.state === 'approved' && <span className="ops-tag new">已核定</span>}
              <span>{rows.length} 筆</span>
            </span>
          </h2>
          {rows.map((item) => {
            const u = toUnified(item);
            const tag = view.itemTags[item.id];
            const timeShort = u.startTime || (u.timeLabel === '時間待定' ? '待定' : u.timeLabel);
            const titleRaw = stripScheduleEmojis(item.title || '').trim();
            const titleText = stripDuplicateLeadingTime(titleRaw, u.startTime, u.endTime) || titleRaw;
            const locText = stripScheduleEmojis(formatLocationsSmart(u.locations, '、')).trim();
            const roleBadges = roleBadgesOf(item);
            return (
              <button key={item.id} type="button" className="ops-range-row" onClick={() => onJump(day, item.id)}>
                <span className="t">{timeShort}</span>
                <span className="min-w-0">
                  <strong className="font-bold">
                    {titleText}
                    {roleBadges.map((b) => (
                      <em key={b.tier} className={`ops-role-badge ${b.cls}`}>
                        {b.label}
                      </em>
                    ))}
                  </strong>
                  <span className={`sub${search ? '' : ' ops-place'}`}>
                    {locText || '未填地點'}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  {tag && (
                    <span className={`ops-tag ${tag === 'CANCELLED' ? 'cancelled' : tag === 'UPDATED' ? 'updated' : 'new'}`}>
                      {tag === 'CANCELLED' ? '取消' : tag === 'UPDATED' ? '更新' : 'NEW'}
                    </span>
                  )}
                  <ChevronRight size={15} aria-hidden="true" />
                </span>
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
}
