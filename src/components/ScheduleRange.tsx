import { useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { Check, ChevronRight, Copy } from 'lucide-react';
import { fetchDailyScheduleDoc, fetchDailyScheduleItems } from '../services/storageService';
import { copyText } from '../utils/clipboard';
import { computeDayApprovalView } from '../utils/scheduleDiff';
import { formatLocationsSmart, formatScheduleRangeToLine, stripDuplicateLeadingTime } from '../utils/lineFormatter';
import { roleBadgesOf, stripScheduleEmojis } from '../utils/roleBadge';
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
    day, view, rows: view.displayItems.filter(item => !term ||
      [item.title, ...toUnified(item).locations, remarkOf(item)].some(s => s?.toLowerCase().includes(term)))
  })).filter(group => !search || group.rows.length);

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

  return <div className="ops-range">
    {search && <>
      <input type="search" aria-label="搜尋關鍵字" placeholder="標題、地點或備註"
        value={query} onChange={e => setQuery(e.target.value)} />
      <details>
        <summary>進階篩選</summary>
        <div className="ops-dates">
          <label>開始日期<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
          <label>結束日期<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        </div>
        <div className="flex justify-between">
          <button onClick={() => { setFrom(dayjs().subtract(30, 'day').format('YYYY-MM-DD')); setTo(dayjs().subtract(1, 'day').format('YYYY-MM-DD')); }}>過去 30 天</button>
          <button onClick={() => { setFrom(date); setTo(dayjs(date).add(6, 'day').format('YYYY-MM-DD')); }}>目前 7 天</button>
        </div>
      </details>
      <small>{from} ～ {to}</small>
    </>}
    {nonEmptyGroups.length > 0 && (
      <div className="ops-range-bar">
        <button
          type="button"
          onClick={() => void handleCopyRange()}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700"
        >
          {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          {copied ? '已複製 LINE' : '一鍵複製 LINE'}
        </button>
      </div>
    )}
    <p role="status">{!valid ? '請選擇 1 至 31 天' : !enabled ? '輸入關鍵字搜尋' : status || (!groups.length ? '查無行程' : '')}</p>
    {groups.map(({ day, view, rows }) => <section key={day}>
      <h2>{dayjs(day).format('M 月 D 日（週dd）')} · {rows.length} 筆</h2>
      {rows.map(item => {
        const u = toUnified(item);
        const tag = view.itemTags[item.id];
        const roleBadges = roleBadgesOf(item);
        const cleanTitleRaw = stripScheduleEmojis(item.title || '').trim();
        const titleText = stripDuplicateLeadingTime(cleanTitleRaw, u.startTime, u.endTime) || cleanTitleRaw;
        const locText = stripScheduleEmojis(
          formatLocationsSmart(u.locations, item.routeMode === 'route' ? ' → ' : '、')
        ).trim();
        return <button key={item.id} className="ops-entry" data-role-tiers={roleBadges.length ? roleBadges.map((b) => b.tier).join(',') : undefined} onClick={() => onJump(day, item.id)}>
          <strong>{u.timeLabel}</strong>
          <span>
            {titleText}
            {roleBadges.map((badge) => (
              <em key={badge.tier} className={`ops-role-badge ${badge.cls}`}>{badge.label}</em>
            ))}
            <small className={search ? '' : 'ops-place'}>{locText || '未填地點'}</small>
          </span>
          {tag && <b>{tag === 'CANCELLED' ? '取消' : tag === 'UPDATED' ? '更新' : 'NEW'}</b>}
          <ChevronRight size={16} />
        </button>;
      })}
    </section>)}
  </div>;
}
