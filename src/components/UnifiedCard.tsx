import React, { useId, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Pencil,
  Phone,
  Star,
  Trash2,
} from 'lucide-react';
import type { ScheduleItem } from '../types/schedule';
import { copyText } from '../utils/clipboard';
import { formatLocationsSmart, formatSingleItemToLine } from '../utils/lineFormatter';
import {
  hhmmToInput,
  inputToHhmm,
  isTimeUnconfirmed,
  KIND_META,
  remarkOf,
  SECTION_ORDER,
  toUnified,
  type DaySection,
} from '../utils/unified';

const SECTION_SHORT_LABEL: Record<DaySection, string> = {
  morning: '上午',
  afternoon: '下午',
  evening: '晚上',
  tbd: '待定',
};

interface UnifiedCardProps {
  item: ScheduleItem;
  index: number;
  includePhone: boolean;
  /** 是否展開完整詳情（受控；未傳時預設折疊） */
  expanded?: boolean;
  onToggleExpand?: () => void;
  onEdit?: (item: ScheduleItem) => void;
  onDelete?: (item: ScheduleItem) => void | Promise<void>;
  onSaveFavorite?: (item: ScheduleItem) => void;
  /** 拖曳把手（放在最左側，折疊時同樣顯示，與右側展開鈕分開避免誤觸） */
  handle?: React.ReactNode;
  /** 目前所屬時段與點選移動回呼（手機不必一直拖也能直接移到時段／調整先後） */
  currentSection?: DaySection;
  onMoveToSection?: (sec: DaySection) => void;
  onStepOrder?: (dir: -1 | 1) => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  /** 拖曳或移動後尚未存檔的新時間 */
  pendingTime?: {
    startTime: string;
    isTBD: boolean;
    originalLabel: string;
    onChange: (next: { startTime: string; isTBD: boolean }) => void;
  };
}

const Row: React.FC<{ label: string; icon: string; children: React.ReactNode; muted?: boolean }> = ({
  label,
  icon,
  children,
  muted,
}) => (
  <div className="grid grid-cols-[6.5rem_1fr] gap-2 border-t border-slate-100 py-1.5 first:border-t-0">
    <dt className="text-sm font-bold text-slate-500">
      <span aria-hidden="true">{icon}</span>
      {label}
    </dt>
    <dd className={`min-w-0 break-words text-sm ${muted ? 'text-slate-400' : 'font-semibold text-slate-900'}`}>
      {children}
    </dd>
  </div>
);

/**
 * 統一格式行程卡：
 * - 預設折疊詳情，只顯示左側拖曳把手、時間與標題、右側「展開」按鈕（把手與展開鈕分開在左右兩端避免誤觸）
 * - 點「展開」顯示完整詳情、點選「移到時段」與動作列；列印時自動展開完整內容
 */
export const UnifiedCard: React.FC<UnifiedCardProps> = ({
  item,
  index,
  includePhone,
  expanded: controlledExpanded,
  onToggleExpand,
  onEdit,
  onDelete,
  onSaveFavorite,
  handle,
  currentSection,
  onMoveToSection,
  onStepOrder,
  canMoveUp,
  canMoveDown,
  pendingTime,
}) => {
  const detailsId = useId();
  const [localExpanded, setLocalExpanded] = useState(false);
  const isExpanded = controlledExpanded ?? localExpanded;
  const toggleExpand = () => {
    if (onToggleExpand) onToggleExpand();
    else setLocalExpanded((v) => !v);
  };

  const u = toUnified(item);
  const remark = remarkOf(item);
  const showStart = pendingTime ? pendingTime.startTime : item.startTime;
  const showTbd = pendingTime ? pendingTime.isTBD : item.isTBD;
  const meta = KIND_META[u.kind];
  const [copied, setCopied] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const locText = formatLocationsSmart(u.locations, item.routeMode === 'route' ? ' ➡️ ' : '、');

  const compactTimeText =
    showTbd || !showStart
      ? !pendingTime && isTimeUnconfirmed(item)
        ? '待確認'
        : '待定'
      : !pendingTime && u.endTime
        ? `${showStart}-${u.endTime}`
        : showStart;

  const handleCopy = async () => {
    const ok = await copyText(formatSingleItemToLine(item, { includePhone, compact: false }));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <article
      aria-label={`${compactTimeText} ${item.title}`}
      className={`overflow-hidden rounded-2xl border bg-white shadow-card print:break-inside-avoid print:shadow-none ${
        pendingTime
          ? 'border-amber-400'
          : u.kind === 'meeting'
            ? 'border-indigo-200'
            : 'border-slate-200'
      }`}
    >
      {/* 精簡標頭列：左拖曳把手｜中時間與標題｜右展開按鈕（預設折疊只看這列） */}
      <div
        className={`flex items-center gap-2 px-2.5 py-2.5 sm:gap-3 sm:px-3.5 ${
          u.kind === 'meeting' ? 'bg-indigo-50/60' : 'bg-slate-50/70'
        }`}
      >
        {/* 最左側：拖曳把手（折疊時清楚可見） */}
        {handle && <div className="shrink-0">{handle}</div>}

        {/* 中央：時間與標題 */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs font-bold text-slate-400">#{index}</span>
            <span
              className={`font-mono text-sm font-extrabold sm:text-base ${
                pendingTime
                  ? 'rounded-md bg-amber-200 px-1.5 py-0.5 text-amber-950'
                  : showTbd || !showStart
                    ? 'text-amber-700'
                    : 'text-slate-900'
              }`}
            >
              {compactTimeText}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ring-1 ${meta.badge}`}
            >
              {meta.icon} {meta.label}
            </span>
          </div>
          <h3 className="mt-0.5 min-w-0 break-words text-base font-extrabold leading-snug text-slate-900 sm:text-lg">
            {item.title || '（未填名稱）'}
          </h3>
        </div>

        {/* 最右側：獨立展開／收合按鈕（與最左側拖曳把手拉開距離，避免誤觸） */}
        <button
          type="button"
          onClick={toggleExpand}
          aria-expanded={isExpanded}
          aria-controls={detailsId}
          className={`inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border px-3 text-sm font-extrabold transition print:hidden ${
            isExpanded
              ? 'border-slate-800 bg-slate-800 text-white hover:bg-slate-700'
              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
          }`}
        >
          <span>{isExpanded ? '收合' : '展開'}</span>
          {isExpanded ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* 拖曳／移動後的新時間編輯提示（折疊時也顯示，方便立刻確認或微調新時間） */}
      {pendingTime && (
        <div className="border-t border-amber-300 bg-amber-50 px-3 py-2.5 print:hidden">
          <p className="text-sm font-extrabold text-amber-950">
            🕘 移動後的新時間（原：{pendingTime.originalLabel}）
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <label htmlFor={`pt-${item.id}`} className="visually-hidden">
              新的開始時間
            </label>
            <input
              id={`pt-${item.id}`}
              type="time"
              step={300}
              disabled={pendingTime.isTBD}
              value={hhmmToInput(pendingTime.startTime)}
              onChange={(e) => pendingTime.onChange({ startTime: inputToHhmm(e.target.value), isTBD: false })}
              className="min-h-[44px] rounded-lg border border-amber-400 bg-white px-2 font-mono text-base font-bold disabled:bg-slate-100"
            />
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 text-sm font-bold text-amber-950">
              <input
                type="checkbox"
                checked={pendingTime.isTBD}
                onChange={(e) =>
                  pendingTime.onChange({ startTime: pendingTime.startTime || item.startTime, isTBD: e.target.checked })
                }
                className="h-5 w-5 accent-amber-600"
              />
              時間待定
            </label>
          </div>
        </div>
      )}

      {/* 展開後的完整內容區（列印時自動展開） */}
      <div
        id={detailsId}
        className={isExpanded ? 'border-t border-slate-100 px-3 pb-3 pt-2 sm:px-4 sm:pb-4' : 'hidden print:block print:border-t print:border-slate-100 print:px-3 print:pb-3 print:pt-2'}
      >
        <dl>
          <Row icon="🕘" label="時間">
            <span className="font-mono">{u.timeLabel}</span>
          </Row>
          <Row icon="📍" label="地點" muted={!locText}>
            {locText || '待確認'}
          </Row>
          <Row icon="🎖" label="主持長官" muted={!u.host}>
            {u.host || '無'}
          </Row>
          <Row icon="👤" label="承辦人" muted={!u.convenorName}>
            {u.convenorName ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span>
                  {u.convenorUnit && !u.convenorName.includes(u.convenorUnit) ? `${u.convenorUnit} ` : ''}
                  {u.convenorName}
                </span>
                {u.convenorPhone && (
                  <a
                    href={`tel:${u.convenorPhone.replace(/[^\d+]/g, '')}`}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-emerald-600 px-2 font-mono text-xs font-bold text-white print:hidden"
                  >
                    <Phone className="h-3 w-3" aria-hidden="true" />
                    {u.convenorPhone}
                  </a>
                )}
              </span>
            ) : (
              '待確認'
            )}
          </Row>
          <Row icon="👥" label="與會人員" muted={u.attendees.length === 0}>
            {u.attendees.length ? u.attendees.join('、') : '無'}
          </Row>
          <Row icon="🎒" label="攜帶物品" muted={u.carryItems.length === 0}>
            {u.carryItems.length ? u.carryItems.join('、') : '無'}
          </Row>
          <Row icon="🚗" label="派車" muted={!u.needVehicle}>
            {!u.needVehicle ? (
              '不需要'
            ) : u.vehicles.length === 0 ? (
              '需要（車號待補）'
            ) : (
              <ul className="space-y-0.5">
                {u.vehicles.map((v) => (
                  <li key={v.id}>
                    <span className="font-mono">
                      {v.icon}
                      {v.plate}
                    </span>
                    {v.vehicleType ? `（${v.vehicleType}）` : ''}
                    {v.custodianUnit ? `｜${v.custodianUnit}` : ''}
                    {v.commander ? `｜車長 ${v.commander}` : ''}
                    {v.driver ? `｜駕駛 ${v.driver}` : ''}
                    {v.assemblyPoint || v.destination ? (
                      <span className="block text-slate-600">
                        {v.assemblyPoint ? `🚩集合點：${v.assemblyPoint}` : ''}
                        {v.assemblyPoint && v.destination ? ' ' : ''}
                        {v.destination ? `➡️ ${v.destination}` : ''}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Row>
        </dl>

        {remark && (
          <div className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-sm text-amber-950">
            <span className="font-bold">📝 備註：</span>
            <span className="whitespace-pre-wrap break-words">{remark}</span>
          </div>
        )}

        {/* 手機／快捷點選「移到時段」與上下微調（不必一直拖） */}
        {onMoveToSection && currentSection && (
          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-slate-600">↕️ 移到時段</span>
              {onStepOrder && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!canMoveUp}
                    onClick={() => onStepOrder(-1)}
                    aria-label={`把「${item.title}」往上移一格`}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  >
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    上移
                  </button>
                  <button
                    type="button"
                    disabled={!canMoveDown}
                    onClick={() => onStepOrder(1)}
                    aria-label={`把「${item.title}」往下移一格`}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  >
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                    下移
                  </button>
                </div>
              )}
            </div>
            <div className="mt-2 grid grid-cols-4 gap-1.5" role="group" aria-label={`把「${item.title}」移到指定時段`}>
              {SECTION_ORDER.map((sec) => {
                const isCurrent = sec === currentSection;
                return (
                  <button
                    key={sec}
                    type="button"
                    disabled={isCurrent}
                    aria-current={isCurrent ? 'true' : undefined}
                    onClick={() => onMoveToSection(sec)}
                    className={`min-h-[44px] rounded-xl px-2 text-sm font-extrabold transition ${
                      isCurrent
                        ? 'bg-slate-800 text-white'
                        : 'border border-slate-300 bg-white text-slate-800 hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-900'
                    }`}
                  >
                    {SECTION_SHORT_LABEL[sec]}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 動作 */}
        <div className="mt-2.5 flex flex-wrap gap-1.5 print:hidden">
          <button
            type="button"
            onClick={handleCopy}
            aria-label={`複製「${item.title}」LINE 文字`}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-slate-900 px-3 text-sm font-bold text-white hover:bg-slate-800"
          >
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? '已複製' : '複製'}
          </button>
          {onEdit && (
            <button
              type="button"
              onClick={() => onEdit(item)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800 hover:bg-slate-50"
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              編輯
            </button>
          )}
          {onSaveFavorite && (
            <button
              type="button"
              onClick={() => onSaveFavorite(item)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 text-sm font-bold text-amber-900 hover:bg-amber-100"
            >
              <Star className="h-4 w-4" aria-hidden="true" />
              存常用
            </button>
          )}
          {onDelete &&
            (confirmingDelete ? (
              <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-red-300 bg-red-50 p-1">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={async () => {
                    setDeleting(true);
                    try {
                      await onDelete(item);
                    } finally {
                      setDeleting(false);
                      setConfirmingDelete(false);
                    }
                  }}
                  aria-label={`確認刪除「${item.title}」`}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-red-600 px-3 text-sm font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  {deleting ? '刪除中…' : '確認刪除'}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmingDelete(false)}
                  className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-bold text-slate-700 hover:bg-slate-100"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                aria-label={`刪除「${item.title}」`}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl px-3 text-sm font-bold text-red-700 hover:bg-red-50"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                刪除
              </button>
            ))}
        </div>
      </div>
    </article>
  );
};
