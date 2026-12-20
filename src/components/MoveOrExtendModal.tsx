import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { ArrowRight, CalendarRange, Repeat } from 'lucide-react';
import type { ScheduleItem } from '../types/schedule';
import { stripDuplicateLeadingTime } from '../utils/lineFormatter';
import { KIND_META, toUnified } from '../utils/unified';
import { ModalDialog } from './ModalDialog';

export type CrossDayMode = 'extend' | 'move';

interface MoveOrExtendModalProps {
  open: boolean;
  item: ScheduleItem | null;
  sourceDayApproved: boolean;
  initialMode?: CrossDayMode;
  onClose: () => void;
  onMove: (item: ScheduleItem, targetDate: string) => Promise<void>;
  onExtend: (
    item: ScheduleItem,
    targetDates: string[],
    skipDuplicates: boolean
  ) => Promise<{ addedDates: string[]; skippedDates: string[] }>;
}

const DURATION_PRESETS = [
  { days: 1, label: '1 天' },
  { days: 2, label: '2 天' },
  { days: 3, label: '3 天' },
  { days: 5, label: '5 天' },
  { days: 7, label: '7 天' },
];

export const MoveOrExtendModal: React.FC<MoveOrExtendModalProps> = ({
  open,
  item,
  sourceDayApproved,
  initialMode = 'extend',
  onClose,
  onMove,
  onExtend,
}) => {
  const idPrefix = useId();
  const [mode, setMode] = useState<CrossDayMode>(initialMode);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [moveConfirmedStep, setMoveConfirmedStep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!open || !item?.date) return;
    const nextDay = dayjs(item.date).add(1, 'day').format('YYYY-MM-DD');
    setMode(initialMode);
    setStartDate(nextDay);
    setEndDate(nextDay);
    setSkipDuplicates(true);
    setMoveConfirmedStep(false);
    setBusy(false);
    setError('');
    inFlightRef.current = false;
  }, [open, item, initialMode]);

  const u = useMemo(() => (item ? toUnified(item) : null), [item]);
  const cleanTitle = useMemo(() => {
    if (!item || !u) return '';
    return (stripDuplicateLeadingTime(item.title || '', u.startTime, u.endTime) || item.title || '（未填名稱）').trim();
  }, [item, u]);

  const quickStartDates = useMemo(() => {
    if (!item?.date || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return [];
    const base = dayjs(item.date);
    return [
      { label: '隔日', sub: '+1', date: base.add(1, 'day').format('YYYY-MM-DD') },
      { label: '後天', sub: '+2', date: base.add(2, 'day').format('YYYY-MM-DD') },
      { label: '3 天後', sub: '+3', date: base.add(3, 'day').format('YYYY-MM-DD') },
      { label: '下週同日', sub: '+7', date: base.add(7, 'day').format('YYYY-MM-DD') },
    ];
  }, [item]);

  const extendDates = useMemo(() => {
    if (!startDate || !endDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return [];
    }
    const s = dayjs(startDate);
    const e = dayjs(endDate);
    const diff = e.diff(s, 'day');
    if (diff < 0 || diff >= 31) return [];
    const out: string[] = [];
    for (let i = 0; i <= diff; i += 1) {
      const d = s.add(i, 'day').format('YYYY-MM-DD');
      if (d !== item?.date) out.push(d);
    }
    return out;
  }, [startDate, endDate, item?.date]);

  const rangeError = useMemo(() => {
    if (!item?.date || !startDate) return '';
    if (mode === 'move') {
      if (startDate === item.date) return '目標日期不能與原日期相同。';
      return '';
    }
    if (!endDate) return '請選擇結束日期。';
    const diff = dayjs(endDate).diff(dayjs(startDate), 'day');
    if (diff < 0) return '結束日期不能早於開始日期。';
    if (diff >= 31) return '單次最多延續 31 天，請縮短區間後再分批延續。';
    if (extendDates.length === 0) return '請至少包含一個不同於原日期的日期。';
    return '';
  }, [mode, item?.date, startDate, endDate, extendDates.length]);

  const activeDuration = useMemo(() => {
    if (!startDate || !endDate) return 0;
    const diff = dayjs(endDate).diff(dayjs(startDate), 'day');
    return diff >= 0 ? diff + 1 : 0;
  }, [startDate, endDate]);

  const applyDuration = (days: number) => {
    if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return;
    setEndDate(dayjs(startDate).add(days - 1, 'day').format('YYYY-MM-DD'));
    setError('');
  };

  const handleStartDateChange = (nextStart: string) => {
    setStartDate(nextStart);
    setMoveConfirmedStep(false);
    setError('');
    if (!nextStart || !/^\d{4}-\d{2}-\d{2}$/.test(nextStart)) return;
    if (mode === 'extend') {
      const keepSpan = activeDuration >= 1 && activeDuration <= 31 ? activeDuration - 1 : 0;
      setEndDate(dayjs(nextStart).add(keepSpan, 'day').format('YYYY-MM-DD'));
    } else {
      setEndDate(nextStart);
    }
  };

  const handleSubmitMove = async () => {
    if (!item || !startDate || rangeError || inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    setError('');
    try {
      await onMove(item, startDate);
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '移轉失敗，原日期與目標日期皆未變動。');
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleSubmitExtend = async () => {
    if (!item || extendDates.length === 0 || rangeError || inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    setError('');
    try {
      await onExtend(item, extendDates, skipDuplicates);
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '延續失敗，請檢查網路後重試。');
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open={open && Boolean(item)}
      onClose={() => {
        if (!busy) onClose();
      }}
      allowLightDismiss={!busy}
      title="跨日延續／移轉"
      subtitle={item && u ? `${dayjs(item.date).format('YYYY/MM/DD（dd）')}｜${u.timeLabel} ${cleanTitle}` : undefined}
      maxWidthClass="w-full max-w-lg"
    >
      {item && u && (
        <div className="space-y-4 text-slate-900">
          {/* Two-mode segmented switch */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1" role="tablist" aria-label="選擇跨日方式">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'extend'}
              onClick={() => {
                setMode('extend');
                setMoveConfirmedStep(false);
                setError('');
                if (startDate && (!endDate || dayjs(endDate).isBefore(dayjs(startDate)))) {
                  setEndDate(startDate);
                }
              }}
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-extrabold transition ${
                mode === 'extend'
                  ? 'bg-[#0b7a63] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Repeat className="h-4 w-4" aria-hidden="true" />
              延續（保留原日）
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'move'}
              onClick={() => {
                setMode('move');
                setMoveConfirmedStep(false);
                setError('');
              }}
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-extrabold transition ${
                mode === 'move'
                  ? 'bg-indigo-700 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarRange className="h-4 w-4" aria-hidden="true" />
              移轉（取消原日）
            </button>
          </div>

          {/* Item preview summary */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded bg-[#0e2233] px-1.5 py-0.5 font-mono font-bold text-[#79f2d0]">
                {u.timeLabel}
              </span>
              <span className="font-bold text-slate-500">{KIND_META[u.kind].label}</span>
              <strong className="text-sm text-slate-900">{cleanTitle}</strong>
            </div>
            <p className="mt-1.5 font-semibold leading-relaxed text-slate-600">
              {mode === 'extend'
                ? `保留 ${dayjs(item.date).format('MM/DD（dd）')} 原行程不動，複製延續到下方選取的隔日或連續多日（不帶核定狀態）。`
                : sourceDayApproved
                  ? `原日 ${dayjs(item.date).format('MM/DD（dd）')} 已核定：移轉後原日會反白保留【取消】標示，目標日新增一筆並保留原時間。`
                  : `將從 ${dayjs(item.date).format('MM/DD（dd）')} 移除並改排到目標日期，完整保留原時間與內容。`}
            </p>
          </div>

          {/* Start / target date picker + quick presets */}
          <div className="space-y-2">
            <label htmlFor={`${idPrefix}-start`} className="block text-xs font-extrabold text-slate-800">
              {mode === 'extend' ? '延續起始日期' : '移往目標日期'}
            </label>
            <input
              id={`${idPrefix}-start`}
              type="date"
              value={startDate}
              onChange={(e) => handleStartDateChange(e.target.value)}
              className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-base font-bold text-slate-900"
            />
            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="快捷日期">
              {quickStartDates.map((q) => {
                const active = startDate === q.date;
                return (
                  <button
                    key={q.date}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleStartDateChange(q.date)}
                    className={`min-h-[42px] rounded-xl border px-1.5 text-xs font-bold transition ${
                      active
                        ? mode === 'extend'
                          ? 'border-[#0b7a63] bg-[#0b7a63] text-white'
                          : 'border-indigo-700 bg-indigo-700 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="block">{q.label}</span>
                    <span className="block font-mono text-[11px] opacity-85">{dayjs(q.date).format('MM/DD')}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Extend mode: duration presets + end date + dedupe toggle */}
          {mode === 'extend' && (
            <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
              <div className="space-y-1.5">
                <span className="block text-xs font-extrabold text-emerald-950">連續延續天數</span>
                <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="連續延續天數">
                  {DURATION_PRESETS.map((p) => {
                    const active = activeDuration === p.days;
                    return (
                      <button
                        key={p.days}
                        type="button"
                        aria-pressed={active}
                        onClick={() => applyDuration(p.days)}
                        className={`min-h-[40px] rounded-lg border text-xs font-extrabold transition ${
                          active
                            ? 'border-[#0b7a63] bg-[#0b7a63] text-white'
                            : 'border-emerald-200 bg-white text-emerald-950 hover:bg-emerald-100'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label htmlFor={`${idPrefix}-end`} className="mb-1 block text-xs font-extrabold text-emerald-950">
                  延續結束日期（可自訂，單次最多 31 天）
                </label>
                <input
                  id={`${idPrefix}-end`}
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(e) => {
                    setEndDate(e.target.value);
                    setError('');
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-emerald-300 bg-white px-3 font-mono text-base font-bold text-slate-900"
                />
              </div>

              {extendDates.length > 0 && (
                <div className="rounded-lg bg-white px-3 py-2 text-xs font-bold text-slate-800 ring-1 ring-emerald-200">
                  預計延續至：{' '}
                  <span className="whitespace-nowrap font-mono text-[#065a49]">
                    {dayjs(extendDates[0]).format('MM/DD（dd）')}
                    {extendDates.length > 1
                      ? `～${dayjs(extendDates[extendDates.length - 1]).format('MM/DD（dd）')}`
                      : ''}
                  </span>{' '}
                  <span className="whitespace-nowrap text-slate-500">（共 {extendDates.length} 天）</span>
                </div>
              )}

              <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-xs font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="h-4 w-4 accent-[#0b7a63]"
                />
                目標日已存在相同時間與標題的行程時自動略過
              </label>
            </div>
          )}

          {/* Move mode: step 2 confirm preview */}
          {mode === 'move' && moveConfirmedStep && !rangeError && (
            <div className="rounded-xl border-2 border-indigo-400 bg-indigo-50/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="block font-bold text-slate-600">原日期（{sourceDayApproved ? '保留【取消】' : '移除'}）</span>
                  <strong className="font-mono text-base font-extrabold text-slate-950">
                    {dayjs(item.date).format('YYYY/MM/DD（dd）')}
                  </strong>
                </div>
                <ArrowRight className="h-5 w-5 text-indigo-700" aria-hidden="true" />
                <div>
                  <span className="block font-bold text-emerald-700">目標日期（新增）</span>
                  <strong className="font-mono text-base font-extrabold text-emerald-900">
                    {dayjs(startDate).format('YYYY/MM/DD（dd）')}
                  </strong>
                </div>
              </div>
            </div>
          )}

          {(rangeError || error) && (
            <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-900">
              {error || rangeError}
            </p>
          )}

          {/* Footer actions */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              取消
            </button>

            {mode === 'extend' ? (
              <button
                type="button"
                disabled={busy || Boolean(rangeError) || extendDates.length === 0}
                onClick={() => void handleSubmitExtend()}
                className="min-h-[44px] rounded-xl bg-[#0b7a63] px-4 text-sm font-extrabold text-white shadow-sm hover:bg-[#086350] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy
                  ? '延續處理中…'
                  : extendDates.length > 1
                    ? `確認延續 ${extendDates.length} 天（保留原日）`
                    : `確認延續到 ${startDate ? dayjs(startDate).format('MM/DD') : ''}（保留原日）`}
              </button>
            ) : !moveConfirmedStep ? (
              <button
                type="button"
                disabled={busy || Boolean(rangeError)}
                onClick={() => setMoveConfirmedStep(true)}
                className="min-h-[44px] rounded-xl bg-indigo-700 px-4 text-sm font-extrabold text-white shadow-sm hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                下一步：確認移轉
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || Boolean(rangeError)}
                onClick={() => void handleSubmitMove()}
                className="min-h-[44px] rounded-xl bg-indigo-700 px-4 text-sm font-extrabold text-white shadow-sm hover:bg-indigo-800 disabled:opacity-50"
              >
                {busy ? '移轉中…' : `確認移轉至 ${dayjs(startDate).format('MM/DD')}（取消原日）`}
              </button>
            )}
          </div>
        </div>
      )}
    </ModalDialog>
  );
};
