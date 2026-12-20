import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import { Calendar, CheckSquare, History, Inbox } from 'lucide-react';
import { ModalDialog } from './ModalDialog';
import { batchSaveDayItems, fetchDailyScheduleItems } from '../services/storageService';
import type { ScheduleItem } from '../types/schedule';
import { formatLocationsSmart, stripDuplicateLeadingTime } from '../utils/lineFormatter';
import { roleBadgesOf, stripScheduleEmojis } from '../utils/roleBadge';
import {
  cloneScheduleItemToDate,
  isCopyableScheduleItem as isCopyableItem,
  makeScheduleDupSignature as makeDupSignature,
} from '../utils/scheduleClone';
import { KIND_META, nextSortOrder, sortByTime, toUnified } from '../utils/unified';

dayjs.locale('zh-tw');

interface CopyScheduleModalProps {
  open: boolean;
  onClose: () => void;
  /** 目標預設為工管表目前選取的日期 */
  defaultTargetDate: string;
  /** 工管表目前顯示中的日期（若與 targetDate 相同可直接沿用畫面上已載入的 activeItems） */
  currentBoardDate: string;
  currentBoardActiveItems: ScheduleItem[];
  onCopied: (result: { sourceDate: string; targetDate: string; count: number }) => void;
}

const isValidDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

const CopyScheduleModalInner: React.FC<CopyScheduleModalProps> = ({
  open,
  onClose,
  defaultTargetDate,
  currentBoardDate,
  currentBoardActiveItems,
  onCopied,
}) => {
  const uid = useId();
  const formId = `${uid}-copy-form`;
  const initialTarget = isValidDate(defaultTargetDate) ? defaultTargetDate : dayjs().format('YYYY-MM-DD');
  const [targetDate, setTargetDate] = useState(initialTarget);
  const [sourceDate, setSourceDate] = useState(() =>
    dayjs(initialTarget).subtract(1, 'day').format('YYYY-MM-DD')
  );
  const [sourceManuallyPicked, setSourceManuallyPicked] = useState(false);
  const [loadedSourceItems, setLoadedSourceItems] = useState<ScheduleItem[]>([]);
  const [targetItems, setTargetItems] = useState<ScheduleItem[]>(currentBoardActiveItems);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [loadingSource, setLoadingSource] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const fetchSeqRef = useRef(0);
  // 同步互斥鎖：防止手機連點或快速雙擊造成重複寫入
  const inFlightRef = useRef(false);
  const latestBoardItemsRef = useRef(currentBoardActiveItems);

  useEffect(() => {
    latestBoardItemsRef.current = currentBoardActiveItems;
  }, [currentBoardActiveItems]);

  const sameDateError = sourceDate === targetDate;
  const sourceItems = useMemo(() => (sameDateError ? [] : loadedSourceItems), [sameDateError, loadedSourceItems]);

  // 讀取來源日期與目標日期行程（單次 getDocs，避免 subscribeDailySchedule 雙監聽競態）
  useEffect(() => {
    if (!open || sameDateError) return;
    if (!isValidDate(sourceDate) || !isValidDate(targetDate)) return;

    const seq = ++fetchSeqRef.current;
    let active = true;

    void Promise.resolve().then(() => {
      if (!active || seq !== fetchSeqRef.current) return;
      return Promise.all([
        fetchDailyScheduleItems(sourceDate),
        targetDate === currentBoardDate
          ? Promise.resolve(latestBoardItemsRef.current)
          : fetchDailyScheduleItems(targetDate),
      ])
        .then(([rawSrc, rawTgt]) => {
          if (!active || seq !== fetchSeqRef.current) return;
          const cleanSrc = sortByTime(rawSrc.filter(isCopyableItem));
          const cleanTgt = sortByTime(rawTgt.filter(isCopyableItem));
          const tgtSigs = new Set(cleanTgt.map(makeDupSignature));

          setLoadedSourceItems(cleanSrc);
          setTargetItems(cleanTgt);
          setSelectedIds(
            new Set(cleanSrc.filter((it) => !tgtSigs.has(makeDupSignature(it))).map((it) => it.id))
          );
        })
        .catch(() => {
          if (!active || seq !== fetchSeqRef.current) return;
          setErrorMsg('❌ 讀取來源日期行程失敗，請檢查網路後重試。');
        })
        .finally(() => {
          if (active && seq === fetchSeqRef.current) {
            setLoadingSource(false);
          }
        });
    });

    return () => {
      active = false;
    };
  }, [open, sameDateError, sourceDate, targetDate, currentBoardDate]);

  const targetDupSignatures = useMemo(() => new Set(targetItems.map(makeDupSignature)), [targetItems]);

  const nonDupIds = useMemo(
    () => sourceItems.filter((it) => !targetDupSignatures.has(makeDupSignature(it))).map((it) => it.id),
    [sourceItems, targetDupSignatures]
  );

  const dupCount = sourceItems.length - nonDupIds.length;
  const selectedItems = useMemo(
    () => sourceItems.filter((it) => selectedIds.has(it.id)),
    [sourceItems, selectedIds]
  );

  // 同步原生全選 checkbox 的 indeterminate 狀態（含 loadingSource 結束掛載 fieldset 時）
  useEffect(() => {
    const el = selectAllRef.current;
    if (!el) return;
    const total = sourceItems.length;
    const count = selectedItems.length;
    el.indeterminate = count > 0 && count < total;
  }, [loadingSource, selectedItems.length, sourceItems.length]);

  const quickSourceOptions = useMemo(() => {
    const base = isValidDate(targetDate) ? dayjs(targetDate) : dayjs();
    return [1, 2, 3, 7, 14, 30].map(offset => ({
      offset,
      label: offset === 1 ? '前一日' : offset + ' 天前',
      date: base.subtract(offset, 'day').format('YYYY-MM-DD'),
    }));
  }, [targetDate]);

  // 換日時立即撤掉上一批勾選，避免在新來源讀取完成前送出舊資料。
  const resetPreview = () => {
    setLoadedSourceItems([]);
    setSelectedIds(new Set());
    setErrorMsg('');
    setLoadingSource(true);
  };

  const handleSourceChange = (nextSource: string) => {
    if (!isValidDate(nextSource) || submitting) return;
    setSourceManuallyPicked(true);
    if (nextSource === sourceDate) return;
    resetPreview();
    setSourceDate(nextSource);
  };

  const handleTargetChange = (nextTarget: string) => {
    if (!isValidDate(nextTarget) || submitting || nextTarget === targetDate) return;
    resetPreview();
    setTargetDate(nextTarget);
    if (!sourceManuallyPicked) {
      setSourceDate(dayjs(nextTarget).subtract(1, 'day').format('YYYY-MM-DD'));
    }
  };

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedItems.length === sourceItems.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(sourceItems.map((it) => it.id)));
    }
  };

  const selectOnlyNonDuplicates = () => {
    setSelectedIds(new Set(nonDupIds));
  };

  const handleConfirmCopy = async () => {
    if (inFlightRef.current || submitting || loadingSource) return;
    if (!isValidDate(sourceDate) || !isValidDate(targetDate) || sourceDate === targetDate) return;
    if (selectedItems.length === 0) return;

    inFlightRef.current = true;
    setSubmitting(true);
    setErrorMsg('');

    try {
      const latestTargetRaw = await fetchDailyScheduleItems(targetDate);
      const baseSort = nextSortOrder(latestTargetRaw);
      const now = Date.now();
      const cloned = selectedItems.map((src, idx) =>
        cloneScheduleItemToDate(src, targetDate, baseSort + idx * 10, now + idx)
      );

      // 只新增（append）到目標日，不傳入任何 itemIdsToDelete，不覆蓋既有行程、不動主檔鎖定狀態、不改來源日
      await batchSaveDayItems(targetDate, cloned);

      onCopied({
        sourceDate,
        targetDate,
        count: cloned.length,
      });
      onClose();
    } catch {
      inFlightRef.current = false;
      setSubmitting(false);
      setErrorMsg('❌ 複製失敗，請檢查網路連線後再試一次。');
    }
  };

  const canSubmit = !submitting && !loadingSource && !sameDateError && selectedItems.length > 0;

  return (
    <ModalDialog
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      allowLightDismiss={!submitting}
      title="從其他日期複製"
      subtitle="只新增勾選的行程，保留兩日原有內容，不帶核定狀態。"
      maxWidthClass="w-full max-w-2xl"
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[48px] rounded-xl border border-slate-300 shrink-0 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="submit"
            form={formId}
            disabled={!canSubmit}
            className="flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center rounded-xl bg-emerald-700 px-1 py-1 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
          >
            <span>{submitting ? '複製新增中…' : `確認複製 ${selectedItems.length} 筆`}</span>
            <span className="text-xs font-semibold tabular-nums">{sourceDate} → {targetDate}</span>
          </button>
        </div>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          void handleConfirmCopy();
        }}
        className="space-y-3.5"
      >
        {/* 來源日期與目標日期選擇器 */}
        <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-2 sm:p-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label htmlFor={`${uid}-source-date`} className="mb-1 block text-sm font-extrabold text-slate-900">
                來源日期（可選更早日期）
              </label>
              <div className="relative flex items-center">
                <Calendar
                  className="pointer-events-none absolute left-3 h-4 w-4 text-slate-500"
                  aria-hidden="true"
                />
                <input
                  id={`${uid}-source-date`}
                  name="sourceDate"
                  type="date"
                  disabled={submitting}
                  value={sourceDate}
                  onChange={(e) => handleSourceChange(e.target.value)}
                  className="min-h-[48px] w-full rounded-xl border border-slate-400 bg-white pl-9 pr-3 font-mono text-base font-bold text-slate-900"
                />
              </div>
            </div>

            <div>
              <label htmlFor={`${uid}-target-date`} className="mb-1 block text-sm font-extrabold text-slate-900">
                目標日期{!loadingSource && !sameDateError && !errorMsg && `（已有 ${targetItems.length} 筆）`}
              </label>
              <div className="relative flex items-center">
                <Calendar
                  className="pointer-events-none absolute left-3 h-4 w-4 text-emerald-700"
                  aria-hidden="true"
                />
                <input
                  id={`${uid}-target-date`}
                  name="targetDate"
                  type="date"
                  disabled={submitting}
                  value={targetDate}
                  onChange={(e) => handleTargetChange(e.target.value)}
                  className="min-h-[48px] w-full rounded-xl border border-emerald-500 bg-white pl-9 pr-3 font-mono text-base font-bold text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* 相對於目標日的快捷來源日期 */}
          <div className="space-y-1">
            <span className="block text-xs font-bold text-slate-600">從目標日往前選</span>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6" role="group" aria-label="快速切換來源日期">
              {quickSourceOptions.map((opt) => {
                const active = sourceDate === opt.date;
                return (
                  <button
                    key={opt.offset}
                    type="button"
                    disabled={submitting}
                    aria-pressed={active}
                    onClick={() => handleSourceChange(opt.date)}
                    className={`min-h-[44px] rounded-xl border px-1 py-1.5 text-xs font-extrabold transition ${
                      active
                        ? 'border-indigo-700 bg-indigo-700 text-white'
                        : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <span className="block">{opt.label}</span>
                    <span className="font-mono text-[13px]">{dayjs(opt.date).format('MM/DD')}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {errorMsg && (
          <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm font-bold text-rose-800">
            {errorMsg}
          </p>
        )}

        {/* 預覽與勾選區 */}
        {sameDateError ? (
          <div
            role="alert"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-center text-sm font-bold text-amber-950"
          >
            ⚠️ 來源日期與目標日期相同（{dayjs(sourceDate).format('YYYY/MM/DD')}），請選擇其他來源日期。
          </div>
        ) : loadingSource ? (
          <div
            role="status"
            className="rounded-2xl border border-slate-200 bg-white px-4 py-8 text-center text-sm font-bold text-slate-600"
          >
            <History className="mx-auto mb-2 h-6 w-6 animate-spin text-indigo-600" aria-hidden="true" />
            正在讀取 {dayjs(sourceDate).format('YYYY/MM/DD（dd）')} 的行程…
          </div>
        ) : sourceItems.length === 0 ? (
          <div
            role="status"
            className="space-y-1.5 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center"
          >
            <Inbox className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
            <p className="text-base font-extrabold text-slate-800">
              {dayjs(sourceDate).format('YYYY/MM/DD')} 沒有可複製的行程
            </p>
            <p className="text-xs font-semibold text-slate-600">
              請改選其他來源日期。
            </p>
          </div>
        ) : (
          <fieldset className="space-y-2.5">
            <legend className="text-sm font-extrabold text-slate-900">
              勾選要複製的行程（共 {sourceItems.length} 筆）
            </legend>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5">
              <label
                htmlFor={`${uid}-select-all`}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm font-extrabold text-slate-900"
              >
                <input
                  ref={selectAllRef}
                  id={`${uid}-select-all`}
                  name="selectAllSourceItems"
                  type="checkbox"
                  checked={sourceItems.length > 0 && selectedItems.length === sourceItems.length}
                  onChange={toggleSelectAll}
                  className="h-5 w-5 cursor-pointer accent-emerald-600"
                />
                <span>
                  全選／取消全選（已勾選 <strong className="text-emerald-700">{selectedItems.length}</strong>／
                  {sourceItems.length} 筆）
                </span>
              </label>

              {dupCount > 0 && nonDupIds.length > 0 && (
                <button
                  type="button"
                  onClick={selectOnlyNonDuplicates}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-emerald-400 bg-white px-2.5 text-xs font-extrabold text-emerald-900 hover:bg-emerald-50"
                >
                  <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  只選未重複（{nonDupIds.length} 筆）
                </button>
              )}
            </div>

            {dupCount > 0 && (
              <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950">
                💡 有 {dupCount} 筆行程在目標日（{dayjs(targetDate).format('MM/DD')}）已有相同時段與名稱，已預設取消勾選避免重複；若仍要新增可手動勾選。
              </p>
            )}

            <ul className="max-h-80 space-y-2 overflow-y-auto pr-0.5">
              {sourceItems.map((it) => {
                const u = toUnified(it);
                const meta = KIND_META[u.kind];
                const checked = selectedIds.has(it.id);
                const isDup = targetDupSignatures.has(makeDupSignature(it));
                const cleanTitleRaw = stripScheduleEmojis(it.title || '').trim();
                const cleanTitle =
                  stripDuplicateLeadingTime(cleanTitleRaw, it.startTime, u.endTime) || cleanTitleRaw || '（未填名稱）';
                const locText = stripScheduleEmojis(
                  formatLocationsSmart(u.locations, it.routeMode === 'route' ? ' → ' : '、')
                ).trim();
                const badges = roleBadgesOf(it);
                const checkId = `${uid}-item-${it.id}`;

                return (
                  <li key={it.id}>
                    <label
                      htmlFor={checkId}
                      className={`flex min-h-[52px] cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition ${
                        checked
                          ? 'border-emerald-400 bg-emerald-50/60 ring-1 ring-emerald-200'
                          : 'border-slate-200 bg-white opacity-80 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        id={checkId}
                        name="selectedSourceItem"
                        value={it.id}
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleItem(it.id)}
                        className="mt-1 h-5 w-5 shrink-0 cursor-pointer accent-emerald-600"
                      />
                      <div className="min-w-0 flex-1 text-sm">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-xs font-extrabold text-white">
                            {u.timeLabel}
                          </span>
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ring-1 ${meta.badge}`}>
                            {meta.label}
                          </span>
                          <strong className="break-words text-slate-950">
                            {cleanTitle}
                            {badges.map((b) => (
                              <em key={b.tier} className={`ops-role-badge ${b.cls}`}>
                                {b.label}
                              </em>
                            ))}
                          </strong>
                          {isDup && (
                            <span className="rounded-md bg-amber-200 px-1.5 py-0.5 text-[11px] font-extrabold text-amber-950">
                              目標日已有同名同時段
                            </span>
                          )}
                        </div>

                        {(locText || u.host || u.convenorName) && (
                          <p className="mt-1 text-xs text-slate-600">
                            {[
                              locText ? `地點：${locText}` : '',
                              u.host ? `主持：${stripScheduleEmojis(u.host).trim()}` : '',
                              u.convenorName ? `承辦：${stripScheduleEmojis(u.convenorName).trim()}` : '',
                            ]
                              .filter(Boolean)
                              .join('｜')}
                          </p>
                        )}

                        {(u.attendees.length > 0 || u.carryItems.length > 0 || u.needVehicle) && (
                          <p className="mt-0.5 text-xs text-slate-500">
                            {[
                              u.attendees.length > 0
                                ? `與會：${u.attendees.map((x) => stripScheduleEmojis(x).trim()).filter(Boolean).join('、')}`
                                : '',
                              u.carryItems.length > 0
                                ? `物品：${u.carryItems.map((x) => stripScheduleEmojis(x).trim()).filter(Boolean).join('、')}`
                                : '',
                              u.needVehicle
                                ? u.vehicleStatus === 'plate_tbd'
                                  ? '派車：需要（車號待補）'
                                  : u.vehicleStatus === 'pending' || u.vehicles.length === 0
                                    ? '派車：需要（車輛資料暫定）'
                                    : `派車 ${u.vehicles.length} 台`
                                : '',
                            ]
                              .filter(Boolean)
                              .join('｜')}
                          </p>
                        )}
                      </div>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}
      </form>
    </ModalDialog>
  );
};

export const CopyScheduleModal: React.FC<CopyScheduleModalProps> = (props) => {
  const [sessionKey, setSessionKey] = useState(0);
  const [prevOpen, setPrevOpen] = useState(props.open);
  if (props.open !== prevOpen) {
    setPrevOpen(props.open);
    if (props.open) {
      setSessionKey((k) => k + 1);
    }
  }
  return <CopyScheduleModalInner key={sessionKey} {...props} />;
};

