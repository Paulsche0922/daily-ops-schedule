import React, { useId, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';

dayjs.locale('zh-tw');

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface DatePickerFieldProps {
  value: string;
  onChange: (nextDate: string) => void;
  label?: string;
  defaultDate?: string;
  helperText?: React.ReactNode;
}

export const DatePickerField: React.FC<DatePickerFieldProps> = ({
  value,
  onChange,
  label = '行程日期',
  defaultDate,
  helperText,
}) => {
  const uid = useId();
  const todayStr = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const safeValue = ISO_DATE_RE.test(value) ? value : todayStr;
  const [open, setOpen] = useState(false);
  const [viewMonthStr, setViewMonthStr] = useState(() => dayjs(safeValue).format('YYYY-MM-01'));

  const viewMonth = useMemo(() => dayjs(viewMonthStr), [viewMonthStr]);
  const selectedDay = useMemo(() => dayjs(safeValue), [safeValue]);

  const calendarCells = useMemo(() => {
    const startOfMonth = viewMonth.startOf('month');
    const leadingBlanks = startOfMonth.day();
    const totalDays = startOfMonth.daysInMonth();
    const cells: (string | null)[] = [];
    for (let i = 0; i < leadingBlanks; i += 1) cells.push(null);
    for (let d = 1; d <= totalDays; d += 1) {
      cells.push(startOfMonth.date(d).format('YYYY-MM-DD'));
    }
    return cells;
  }, [viewMonth]);

  const toggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) setViewMonthStr(dayjs(safeValue).format('YYYY-MM-01'));
      return next;
    });
  };

  const selectDate = (iso: string) => {
    onChange(iso);
    setViewMonthStr(dayjs(iso).format('YYYY-MM-01'));
    setOpen(false);
  };

  const isChangedFromDefault = Boolean(defaultDate && ISO_DATE_RE.test(defaultDate) && safeValue !== defaultDate);

  return (
    <section
      aria-labelledby={`${uid}-label`}
      className="space-y-2 rounded-2xl border-2 border-emerald-600/35 bg-white p-3.5 shadow-card sm:p-4"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span id={`${uid}-label`} className="text-sm font-extrabold text-slate-900">
          {label}
        </span>
        <div className="flex items-center gap-1.5">
          {safeValue === todayStr && (
            <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-extrabold text-white">
              今天
            </span>
          )}
          {isChangedFromDefault && (
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-extrabold text-emerald-900">
              已改期
            </span>
          )}
        </div>
      </div>

      <button
        id={`${uid}-trigger`}
        type="button"
        aria-labelledby={`${uid}-label ${uid}-value`}
        aria-expanded={open}
        aria-controls={`${uid}-calendar`}
        onClick={toggleOpen}
        className={`flex min-h-[52px] w-full items-center justify-between gap-2 rounded-xl border-2 px-3 py-2 text-left transition ${
          open
            ? 'border-emerald-600 bg-emerald-50/70 text-slate-950'
            : 'border-slate-300 bg-slate-50 text-slate-950 hover:border-emerald-500 hover:bg-emerald-50/40'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Calendar className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
          <span id={`${uid}-value`} className="whitespace-nowrap font-mono text-[15px] font-extrabold text-slate-950 sm:text-base">
            {selectedDay.format('YYYY/MM/DD（週dd）')}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-extrabold text-emerald-800">
          <span>{open ? '收合' : '選日期'}</span>
          {open ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </span>
      </button>

      {open && (
        <div
          id={`${uid}-calendar`}
          role="region"
          aria-label="選擇行程日期月曆"
          className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              aria-label="上個月"
              onClick={() => setViewMonthStr(viewMonth.subtract(1, 'month').format('YYYY-MM-01'))}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-800 hover:bg-slate-100"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="text-base font-extrabold text-slate-900" aria-live="polite">
              {viewMonth.format('YYYY 年 M 月')}
            </span>
            <button
              type="button"
              aria-label="下個月"
              onClick={() => setViewMonthStr(viewMonth.add(1, 'month').format('YYYY-MM-01'))}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-800 hover:bg-slate-100"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-xs font-extrabold" aria-hidden="true">
            {WEEKDAYS.map((w, idx) => (
              <div
                key={w}
                className={`py-1 ${
                  idx === 0 ? 'text-rose-600' : idx === 6 ? 'text-sky-700' : 'text-slate-500'
                }`}
              >
                {w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((iso, idx) => {
              if (!iso) {
                return <div key={`blank-${idx}`} aria-hidden="true" />;
              }
              const dObj = dayjs(iso);
              const isSelected = iso === safeValue;
              const isToday = iso === todayStr;
              return (
                <button
                  key={iso}
                  type="button"
                  data-date={iso}
                  aria-label={dObj.format('YYYY 年 M 月 D 日（週dd）')}
                  aria-pressed={isSelected}
                  aria-current={isToday ? 'date' : undefined}
                  onClick={() => selectDate(iso)}
                  className={`flex min-h-[44px] min-w-0 items-center justify-center rounded-xl px-0 font-mono text-sm transition ${
                    isSelected
                      ? 'bg-emerald-600 font-extrabold text-white shadow-sm'
                      : isToday
                        ? 'border border-emerald-500 bg-emerald-50 font-extrabold text-emerald-900 hover:bg-emerald-100'
                        : 'bg-white font-semibold text-slate-800 hover:bg-emerald-50 hover:text-emerald-900'
                  }`}
                >
                  {dObj.date()}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => selectDate(todayStr)}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-extrabold text-slate-800 hover:bg-slate-100"
              >
                今天
              </button>
              {isChangedFromDefault && defaultDate && defaultDate !== todayStr && (
                <button
                  type="button"
                  onClick={() => selectDate(defaultDate)}
                  className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  回原日表（{dayjs(defaultDate).format('MM/DD')}）
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="min-h-[40px] rounded-lg px-3 text-xs font-bold text-slate-600 hover:bg-slate-200/70"
            >
              關閉
            </button>
          </div>
        </div>
      )}

      {helperText}
    </section>
  );
};
