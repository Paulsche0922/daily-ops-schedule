import React, { useState } from 'react';
import { Check, Copy, Pencil, Phone, Star, Trash2 } from 'lucide-react';
import type { ScheduleItem } from '../types/schedule';
import { copyText } from '../utils/clipboard';
import { formatLocationsSmart, formatSingleItemToLine } from '../utils/lineFormatter';
import { hhmmToInput, inputToHhmm, isTimeUnconfirmed, KIND_META, remarkOf, toUnified } from '../utils/unified';

interface UnifiedCardProps {
  item: ScheduleItem;
  index: number;
  includePhone: boolean;
  onEdit?: (item: ScheduleItem) => void;
  onDelete?: (item: ScheduleItem) => void;
  onSaveFavorite?: (item: ScheduleItem) => void;
  /** 拖曳把手（放在左側時間欄最上方） */
  handle?: React.ReactNode;
  /** 拖曳後尚未存檔的新時間 */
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
 * 統一格式行程卡：時間軸左欄 + 8 欄位固定順序
 */
export const UnifiedCard: React.FC<UnifiedCardProps> = ({
  item,
  index,
  includePhone,
  onEdit,
  onDelete,
  onSaveFavorite,
  handle,
  pendingTime,
}) => {
  const u = toUnified(item);
  const remark = remarkOf(item);
  const showStart = pendingTime ? pendingTime.startTime : item.startTime;
  const showTbd = pendingTime ? pendingTime.isTBD : item.isTBD;
  const meta = KIND_META[u.kind];
  const [copied, setCopied] = useState(false);
  const locText = formatLocationsSmart(u.locations, item.routeMode === 'route' ? ' ➡️ ' : '、');

  const handleCopy = async () => {
    const ok = await copyText(formatSingleItemToLine(item, { includePhone, compact: false }));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <article
      aria-label={`${u.timeLabel} ${item.title}`}
      className={`flex overflow-hidden rounded-2xl border bg-white shadow-card print:break-inside-avoid print:shadow-none ${
        u.kind === 'meeting' ? 'border-indigo-200' : 'border-slate-200'
      }`}
    >
      {/* 左側時間欄 */}
      <div
        className={`flex w-[4.75rem] shrink-0 flex-col items-center justify-start gap-0.5 px-1 py-3 text-center sm:w-24 ${
          u.kind === 'meeting' ? 'bg-indigo-50' : 'bg-slate-50'
        }`}
      >
        {handle}
        <span className="font-mono text-xs font-bold text-slate-400">#{index}</span>
        {showTbd || !showStart ? (
          <span className="text-sm font-extrabold text-amber-700">
            {!pendingTime && isTimeUnconfirmed(item) ? '待確認' : '待定'}
          </span>
        ) : (
          <>
            <span
              className={`font-mono text-lg font-extrabold leading-tight ${pendingTime ? 'rounded bg-amber-200 px-1 text-amber-950' : 'text-slate-900'}`}
            >
              {showStart}
            </span>
            {!pendingTime && u.endTime && (
              <span className="font-mono text-xs font-bold text-slate-500">至 {u.endTime}</span>
            )}
          </>
        )}
      </div>

      {/* 右側內容 */}
      <div className="min-w-0 flex-1 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ring-1 ${meta.badge}`}>
            {meta.icon} {meta.label}
          </span>
          <h3 className="min-w-0 break-words text-base font-extrabold text-slate-900 sm:text-lg">
            {item.title || '（未填名稱）'}
          </h3>
        </div>

        {pendingTime && (
          <div className="mt-2 space-y-1.5 rounded-xl border-2 border-amber-300 bg-amber-50 p-2.5 print:hidden">
            <p className="text-sm font-extrabold text-amber-950">
              🕘 拖曳後的新時間（原：{pendingTime.originalLabel}）
            </p>
            <div className="flex flex-wrap items-center gap-2">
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

        <dl className="mt-2">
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
                    {v.custodianUnit ? `｜${v.custodianUnit}` : ''}
                    {v.commander ? `｜車長 ${v.commander}` : ''}
                    {v.driver ? `｜駕駛 ${v.driver}` : ''}
                    {v.assemblyPoint || v.destination ? (
                      <span className="block text-slate-600">
                        {[
                          v.assemblyPoint ? `集結上車：${v.assemblyPoint}` : '',
                          v.destination ? `前往：${v.destination}` : '',
                        ]
                          .filter(Boolean)
                          .join(' ➡️ ')}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Row>
          <Row icon="⏳" label="持續時間" muted={!u.durationLabel}>
            {u.durationLabel || '未填'}
          </Row>
        </dl>

        {remark && (
          <div className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-sm text-amber-950">
            <span className="font-bold">📝 備註：</span>
            <span className="whitespace-pre-wrap break-words">{remark}</span>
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
          {onDelete && (
            <button
              type="button"
              onClick={() => onDelete(item)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl px-3 text-sm font-bold text-red-700 hover:bg-red-50"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              刪除
            </button>
          )}
        </div>
      </div>
    </article>
  );
};
