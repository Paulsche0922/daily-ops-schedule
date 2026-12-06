import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Search } from 'lucide-react';
import { searchApprovedHistoryItems } from '../services/storageService';
import type { ScheduleItem } from '../types/schedule';
import { ModalDialog } from './ModalDialog';

interface HistorySearchModalProps {
  open: boolean;
  onClose: () => void;
  onSelectHistoryItem: (item: ScheduleItem) => void;
}

export const HistorySearchModal: React.FC<HistorySearchModalProps> = ({
  open,
  onClose,
  onSelectHistoryItem,
}) => {
  const [keyword, setKeyword] = useState('');
  const [results, setResults] = useState<ScheduleItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    searchApprovedHistoryItems(keyword).then((list) => {
      if (!cancelled) {
        setResults(list);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, keyword]);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="🔍 調用歷史已核定行程參考"
      subtitle="搜尋過去已核定的勤務名稱、地點、工具、派車或長官，一鍵帶入當前表單免重打"
      maxWidthClass="w-full max-w-3xl"
    >
      <div className="space-y-4">
        <search>
          <div className="relative">
            <label htmlFor="history-search-input" className="visually-hidden">
              搜尋歷史行程關鍵字
            </label>
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="history-search-input"
              type="search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="輸入關鍵字：如 繳彈、愛民打掃、採買、101會議室、割草機..."
              className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-slate-50 pl-10 pr-4 text-base text-slate-900 focus:bg-white"
            />
          </div>
        </search>

        {loading ? (
          <div className="py-8 text-center text-sm text-slate-500">檢索歷史核定資料庫中...</div>
        ) : results.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 py-10 text-center text-sm text-slate-500">
            查無符合「{keyword}」的歷史變動勤務紀錄
          </div>
        ) : (
          <div className="space-y-2.5">
            {results.slice(0, 30).map((item) => (
              <div
                key={`${item.date}-${item.id}`}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:flex-row sm:items-center"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 font-mono font-semibold text-slate-700">
                      <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                      {item.date}
                    </span>
                    <span className="font-mono font-bold text-slate-800">
                      {item.categoryIcon} {item.startTime}
                      {item.endTime ? `-${item.endTime}` : ''}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 sm:text-base">{item.title}</div>
                  <div className="flex flex-wrap gap-1.5 text-xs text-slate-600">
                    {item.locations.length > 0 && (
                      <span>📍 {item.locations.join(' ➡️ ')}</span>
                    )}
                    {item.tools.length > 0 && <span>🛠️ {item.tools.join('、')}</span>}
                    {item.vehicleGroups.some((g) => g.vehicles.length > 0) && (
                      <span>
                        🚗{' '}
                        {item.vehicleGroups
                          .flatMap((g) => g.vehicles.map((v) => v.plate))
                          .join('、')}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onSelectHistoryItem(item);
                    onClose();
                  }}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 sm:text-sm"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  套用此行程
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </ModalDialog>
  );
};
