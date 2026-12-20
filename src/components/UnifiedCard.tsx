import { TimeChoices } from './TimeChoices';
import React, { useId, useState } from 'react';
import dayjs from 'dayjs';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Pencil,
  Phone,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import type { ItemChangeRecord, PostApprovalTag, ScheduleItem } from '../types/schedule';
import { copyText } from '../utils/clipboard';
import { formatLocationsSmart, formatSingleItemToLine, stripDuplicateLeadingTime } from '../utils/lineFormatter';
import { roleBadgesOf, stripScheduleEmojis } from '../utils/roleBadge';
import {
  parseTimeInput,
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
  simple?: boolean;
  item: ScheduleItem;
  index?: number;
  includePhone: boolean;
  /** 是否展開完整詳情（受控；未傳時預設折疊） */
  expanded?: boolean;
  onToggleExpand?: () => void;
  onEdit?: (item: ScheduleItem) => void;
  onDelete?: (item: ScheduleItem) => void | Promise<void>;
  onSaveFavorite?: (item: ScheduleItem) => void;
  /** 拖曳把手（放在最左側，折疊時同樣顯示，與右側展開鈕分開避免誤觸） */
  handle?: React.ReactNode;
  /** 多選刪除模式：開啟時左側改為勾選框，點選即可勾選／取消 */
  selectMode?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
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
  /** 核定後異動標籤（NEW -> 【NEW】｜UPDATED -> 【更新】｜CANCELLED -> 【取消】） */
  postApprovalTag?: PostApprovalTag;
  /** 核定後異動具體說明（例：修改時間、地點，或取消原因） */
  postApprovalChangeNote?: string;
  /** 是否在網頁反白高亮此項目（真正修改、跨日移入、或核定後【NEW】／【更新】／【取消】） */
  highlighted?: boolean;
  /** 最近一次真正異動紀錄（顯示異動時間與類型） */
  activeChange?: ItemChangeRecord;
  /** 恢復核定後被刪除標為【取消】的行程 */
  onRestoreCancelled?: (item: ScheduleItem) => void | Promise<void>;
}

const Row: React.FC<{ label: string; children: React.ReactNode; muted?: boolean }> = ({
  label,
  children,
  muted,
}) => (
  <div className="grid grid-cols-[5.5rem_1fr] gap-2 border-t border-slate-100 py-1.5 first:border-t-0">
    <dt className="text-sm font-bold text-slate-500">{label}</dt>
    <dd className={`min-w-0 break-words text-sm ${muted ? 'text-slate-400' : 'font-semibold text-slate-900'}`}>
      {children}
    </dd>
  </div>
);

/**
 * 統一格式行程卡：
 * - 預設折疊詳情，點選標題或右側「展開」可看完整內容與動作（編輯內含「移到其他日期」）
 * - 有異動的項目（修改、跨日移入、核定後【NEW】／【更新】／【取消】）在網頁採深色反白高亮標示並列出異動紀錄
 */
export const UnifiedCard: React.FC<UnifiedCardProps> = ({
  item,
  includePhone,
  simple,
  expanded: controlledExpanded,
  onToggleExpand,
  onEdit,
  onDelete,
  onSaveFavorite,
  handle,
  selectMode = false,
  selected = false,
  onToggleSelect,
  currentSection,
  onMoveToSection,
  onStepOrder,
  canMoveUp,
  canMoveDown,
  pendingTime,
  postApprovalTag,
  postApprovalChangeNote,
  highlighted = false,
  activeChange,
  onRestoreCancelled,
}) => {
  const detailsId = useId();
  const [localExpanded, setLocalExpanded] = useState(false);
  const isExpanded = controlledExpanded ?? localExpanded;
  const toggleExpand = () => {
    if (onToggleExpand) onToggleExpand();
    else setLocalExpanded((v) => !v);
  };

  const isCancelled = postApprovalTag === 'CANCELLED' || Boolean(item.cancelledAfterApproval);
  const effectiveTag: PostApprovalTag | undefined = postApprovalTag || (isCancelled ? 'CANCELLED' : undefined);
  const isInverted = highlighted && !(selectMode && selected);

  const u = toUnified(item);
  const roleBadges = roleBadgesOf(item);
  const remark = stripScheduleEmojis(remarkOf(item)).trim();
  const showStart = pendingTime ? pendingTime.startTime : u.startTime;
  const showTbd = pendingTime ? pendingTime.isTBD : !u.startTime && !u.endTime;
  const meta = KIND_META[u.kind];
  const [copied, setCopied] = useState(false);
  const locText = stripScheduleEmojis(
    formatLocationsSmart(u.locations, item.routeMode === 'route' ? ' → ' : '、')
  ).trim();
  const cleanTitleRaw = stripScheduleEmojis(item.title || '').trim();
  const displayTitle =
    stripDuplicateLeadingTime(cleanTitleRaw, showStart, u.endTime) || cleanTitleRaw || '（未填名稱）';

  const compactTimeText = pendingTime
    ? pendingTime.isTBD || !pendingTime.startTime
      ? u.timeLabel.startsWith('待定')
        ? u.timeLabel
        : '待定'
      : pendingTime.startTime
    : u.timeLabel === '時間待定'
      ? '待定'
      : u.timeLabel;

  const handleCopy = async () => {
    const ok = await copyText(
      formatSingleItemToLine(item, {
        includePhone,
        compact: false,
        postApprovalTag: effectiveTag,
        postApprovalChangeNote,
      })
    );
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const [showAllHistory, setShowAllHistory] = useState(false);

  const historyList: ItemChangeRecord[] =
    item.changeHistory && item.changeHistory.length > 0
      ? item.changeHistory
      : item.lastChange
        ? [item.lastChange]
        : activeChange
          ? [activeChange]
          : [];

  const cardHighlightClass =
    selectMode && selected
      ? 'border-red-500 ring-2 ring-red-200 bg-white'
      : pendingTime
        ? 'border-amber-500 ring-2 ring-amber-200 bg-white'
        : isInverted && effectiveTag === 'CANCELLED'
          ? 'border-rose-500 ring-2 ring-rose-400/80 bg-slate-900'
          : isInverted && effectiveTag === 'NEW'
            ? 'border-emerald-400 ring-2 ring-emerald-400/80 bg-slate-900'
            : isInverted && effectiveTag === 'UPDATED'
              ? 'border-amber-400 ring-2 ring-amber-400/80 bg-slate-900'
              : u.kind === 'meeting'
                ? 'border-indigo-200 bg-white'
                : 'border-slate-200 bg-white';

  const headerBgClass =
    selectMode && selected
      ? 'bg-red-50/80 text-slate-900'
      : isInverted
        ? 'bg-slate-900 text-white print:bg-white print:text-slate-900'
        : u.kind === 'meeting'
          ? 'bg-indigo-50/60 text-slate-900'
          : 'bg-slate-50/70 text-slate-900';

  return (
    <article
      id={'schedule-' + item.id}
      data-highlighted={highlighted ? 'true' : undefined}
      data-inverted={isInverted ? 'true' : undefined}
      data-post-approval-tag={effectiveTag || undefined}
      data-role-tiers={roleBadges.length ? roleBadges.map((b) => b.tier).join(',') : undefined}
      aria-label={`${
        effectiveTag === 'NEW'
          ? '【NEW】'
          : effectiveTag === 'UPDATED'
            ? '【更新】'
            : effectiveTag === 'CANCELLED'
              ? '【取消】'
              : ''
      }${compactTimeText} ${displayTitle}${
        roleBadges.length ? ` ${roleBadges.map((b) => b.label).join('、')}` : ''
      }`}
      className={`overflow-hidden rounded-2xl border shadow-card transition print:break-inside-avoid print:bg-white print:shadow-none ${cardHighlightClass}`}
    >
      {simple && <button type="button" className="ops-entry print:hidden" aria-expanded={isExpanded} aria-controls={detailsId} onClick={toggleExpand}>
        <strong>{compactTimeText}</strong>
        <span>
          {displayTitle}
          {roleBadges.map((badge) => (
            <em
              key={badge.tier}
              className={`ops-role-badge ${isInverted ? badge.invertedCls : badge.cls}`}
            >
              {badge.label}
            </em>
          ))}
          <small className="ops-place">{locText || '未填地點'}</small>
        </span>
        {effectiveTag && <b>{effectiveTag === 'NEW' ? 'NEW' : effectiveTag === 'UPDATED' ? '更新' : '取消'}</b>}
        {isExpanded ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}
      </button>}
      <div className={simple ? 'hidden print:block' : undefined}>
      {/* 精簡標頭列：主頁預設不顯示「已修改」高亮與長篇修改歷程，點右側「展開」再查看詳情與修改歷程 */}
      <div className={`flex items-center gap-2 px-2.5 py-2.5 sm:gap-3 sm:px-3.5 ${headerBgClass}`}>
        {/* 最左側：已取消項目不提供多選刪除或拖曳；多選模式顯示 44x44 勾選框，一般模式顯示拖曳把手 */}
        {isCancelled ? null : selectMode ? (
          <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-white ring-1 ring-slate-300 hover:bg-red-50 print:hidden">
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect?.()}
              aria-label={`勾選刪除「${displayTitle}」`}
              className="h-5 w-5 cursor-pointer accent-red-600"
            />
          </label>
        ) : (
          handle && <div className="shrink-0">{handle}</div>
        )}

        {/* 中央：時間與標題（一般模式下點選標題區即可展開查看／編輯；多選模式下點選快速勾選） */}
        <div
          onClick={
            selectMode && !isCancelled
              ? () => onToggleSelect?.()
              : toggleExpand
          }
          className="min-w-0 flex-1 cursor-pointer select-none"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {highlighted && effectiveTag === 'NEW' && (
              <span className="rounded-md bg-emerald-400 px-2 py-0.5 text-xs font-extrabold text-slate-950 shadow-sm">
                【NEW】
              </span>
            )}
            {highlighted && effectiveTag === 'UPDATED' && (
              <span className="rounded-md bg-amber-400 px-2 py-0.5 text-xs font-extrabold text-slate-950 shadow-sm">
                【更新】
              </span>
            )}
            {highlighted && effectiveTag === 'CANCELLED' && (
              <span className="rounded-md bg-rose-500 px-2 py-0.5 text-xs font-extrabold text-white shadow-sm">
                【取消】
              </span>
            )}
            <span
              className={`font-mono text-sm font-extrabold sm:text-base ${
                pendingTime
                  ? 'rounded-md bg-amber-200 px-1.5 py-0.5 text-amber-950'
                  : isInverted
                    ? isCancelled
                      ? 'text-rose-200 line-through decoration-rose-400'
                      : 'text-amber-300 print:text-slate-900'
                    : showTbd
                      ? 'text-amber-700'
                      : 'text-slate-900'
              }`}
            >
              {compactTimeText}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ring-1 ${
                isInverted
                  ? 'bg-slate-800 text-slate-100 ring-slate-600 print:bg-slate-100 print:text-slate-900'
                  : meta.badge
              }`}
            >
              {meta.label}
            </span>
          </div>
          <h3
            className={`mt-0.5 min-w-0 break-words text-base font-extrabold leading-snug sm:text-lg ${
              isInverted ? 'text-white print:text-slate-900' : 'text-slate-900'
            } ${isCancelled ? 'line-through decoration-rose-400 decoration-2 opacity-90' : ''}`}
          >
            {displayTitle}
            {roleBadges.map((badge) => (
              <em
                key={badge.tier}
                className={`ops-role-badge ${
                  isInverted
                    ? `${badge.invertedCls} print:bg-white print:text-slate-900 print:ring-slate-400`
                    : badge.cls
                }`}
              >
                {badge.label}
              </em>
            ))}
          </h3>
        </div>

        {/* 最右側：獨立展開／收合按鈕 */}
        <button
          type="button"
          onClick={toggleExpand}
          aria-expanded={isExpanded}
          aria-controls={detailsId}
          className={`inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border px-3 text-sm font-extrabold transition print:hidden ${
            isInverted
              ? isExpanded
                ? 'border-white bg-white text-slate-950 hover:bg-slate-100'
                : 'border-slate-500 bg-slate-800 text-white hover:bg-slate-700'
              : isExpanded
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

      </div>
      {/* 拖曳／移動後的新時間編輯提示（折疊時也顯示，方便立刻確認或微調新時間） */}
      {pendingTime && (
        <div className="border-t border-amber-300 bg-amber-50 px-3 py-2.5 print:hidden">
          <p className="text-sm font-extrabold text-amber-950">
            移動後的新時間（原：{pendingTime.originalLabel}）
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <label htmlFor={`pt-${item.id}`} className="visually-hidden">
              新的開始時間
            </label>
            <input
              id={`pt-${item.id}`}
              type="text" inputMode="numeric" placeholder="0830 或 08:30"
              value={pendingTime.isTBD ? '' : pendingTime.startTime}
              onChange={e => {
                const raw = e.target.value;
                const parsed = parseTimeInput(raw);
                pendingTime.onChange({ startTime: parsed.status === 'valid' ? parsed.hhmm : raw, isTBD: !raw.trim() });
              }}
              className="min-h-[44px] min-w-0 max-w-full rounded-lg border border-amber-400 bg-white px-2 font-mono text-base font-bold disabled:bg-slate-100"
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
            <button type="button" className="min-h-11" onClick={() => pendingTime.onChange({ startTime: '', isTBD: true })}>清除</button>
            <TimeChoices label="移動後開始" value={pendingTime.isTBD ? '' : pendingTime.startTime}
              onChange={startTime => pendingTime.onChange({ startTime, isTBD: false })} />
          </div>
        </div>
      )}

      {/* 展開後的完整內容區（反白卡片內維持白底深字方便閱讀；列印時自動展開） */}
      <div
        id={detailsId}
        className={
          isExpanded
            ? 'border-t border-slate-200 bg-white px-3 pb-3 pt-2 text-slate-900 sm:px-4 sm:pb-4'
            : 'hidden print:block print:border-t print:border-slate-100 print:bg-white print:px-3 print:pb-3 print:pt-2 print:text-slate-900'
        }
      >
        {isCancelled && (
          <div className="mb-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-extrabold text-rose-950">
            此項目於核定後取消
            {postApprovalChangeNote || item.cancelledAfterApproval?.reason
              ? `：${postApprovalChangeNote || item.cancelledAfterApproval?.reason}`
              : ''}
            （重新核定後將歸檔移除；若為誤刪可點下方「恢復此行程」）。
          </div>
        )}

        {!isCancelled && effectiveTag === 'UPDATED' && postApprovalChangeNote && (
          <div className="mb-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-extrabold text-amber-950">
            核定後更新：{postApprovalChangeNote}
          </div>
        )}

        <dl>
          <Row label="時間">
            <span className="font-mono">{u.timeLabel}</span>
          </Row>
          <Row label="地點" muted={!locText}>
            {locText || '未填'}
          </Row>
          <Row label="主持長官" muted={!u.host}>
            {stripScheduleEmojis(u.host).trim() || '無'}
          </Row>
          <Row label="承辦人" muted={!u.convenorName}>
            {u.convenorName ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span>
                  {u.convenorUnit && !u.convenorName.includes(u.convenorUnit)
                    ? `${stripScheduleEmojis(u.convenorUnit).trim()} `
                    : ''}
                  {stripScheduleEmojis(u.convenorName).trim()}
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
              '未填'
            )}
          </Row>
          <Row label="與會人員" muted={u.attendees.length === 0}>
            {u.attendees.length ? u.attendees.map((x) => stripScheduleEmojis(x).trim()).filter(Boolean).join('、') : '無'}
          </Row>
          <Row label="攜帶物品" muted={u.carryItems.length === 0}>
            {u.carryItems.length ? u.carryItems.map((x) => stripScheduleEmojis(x).trim()).filter(Boolean).join('、') : '無'}
          </Row>
          <Row label="派車" muted={!u.needVehicle}>
            {!u.needVehicle ? (
              '不需要'
            ) : u.vehicleStatus === 'plate_tbd' ? (
              '需要（車號待補）'
            ) : u.vehicleStatus === 'pending' || u.vehicles.length === 0 ? (
              '需要（車輛資料暫定）'
            ) : (
              <ul className="space-y-0.5">
                {u.vehicles.map((v) => (
                  <li key={v.id}>
                    <span className="font-mono">{v.plate}</span>
                    {v.vehicleType ? `（${stripScheduleEmojis(v.vehicleType).trim()}）` : ''}
                    {v.custodianUnit ? `｜${stripScheduleEmojis(v.custodianUnit).trim()}` : ''}
                    {v.commander ? `｜車長 ${stripScheduleEmojis(v.commander).trim()}` : ''}
                    {v.driver ? `｜駕駛 ${stripScheduleEmojis(v.driver).trim()}` : ''}
                    {v.assemblyPoint || v.destination ? (
                      <span className="block text-slate-600">
                        {v.assemblyPoint ? `集合點：${stripScheduleEmojis(v.assemblyPoint).trim()}` : ''}
                        {v.assemblyPoint && v.destination ? ' → ' : ''}
                        {v.destination
                          ? `${v.assemblyPoint ? '' : '前往：'}${stripScheduleEmojis(v.destination).trim()}`
                          : ''}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Row>
          {historyList.length > 0 && (
            <Row label="修改歷程">
              <div className="print:hidden">
                <button
                  type="button"
                  onClick={() => setShowAllHistory((v) => !v)}
                  aria-expanded={showAllHistory}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-extrabold text-slate-700 transition hover:bg-slate-100"
                >
                  <span>
                    {showAllHistory ? '收合' : '展開'}修改歷程（{historyList.length} 筆）
                  </span>
                  {showAllHistory ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
                {showAllHistory && (
                  <ul className="mt-1.5 max-h-48 space-y-1 overflow-y-auto overscroll-contain rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs font-semibold text-slate-700">
                    {historyList.map((rec) => (
                      <li key={rec.id} className="break-words">
                        <span className="font-mono font-bold text-slate-900">
                          {dayjs(rec.at).format('MM/DD HH:mm')}
                        </span>
                        {' — '}
                        <span>{rec.label}</span>
                        {rec.detail ? <span className="text-slate-500">（{rec.detail}）</span> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Row>
          )}
        </dl>

        {remark && (
          <div className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-sm text-amber-950">
            <span className="font-bold">備註：</span>
            <span className="whitespace-pre-wrap break-words">{remark}</span>
          </div>
        )}

        {/* 手機／快捷點選「移到時段」與上下微調（已取消項目不顯示） */}
        {!isCancelled && onMoveToSection && currentSection && (
          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-slate-600">移到時段</span>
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
            aria-label={`一鍵複製「${displayTitle}」LINE 文字`}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-slate-900 px-3 text-sm font-bold text-white hover:bg-slate-800"
          >
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? '已複製 LINE' : '複製 LINE'}
          </button>
          {isCancelled ? (
            onRestoreCancelled && (
              <button
                type="button"
                onClick={() => void onRestoreCancelled(item)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border-2 border-emerald-600 bg-emerald-50 px-3.5 text-sm font-extrabold text-emerald-950 hover:bg-emerald-100"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                恢復此行程（取消刪除）
              </button>
            )
          ) : (
            <>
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
                  onClick={() => void onDelete(item)}
                  aria-label={`刪除「${item.title}」`}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl px-3 text-sm font-bold text-red-700 hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  刪除
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </article>
  );
};
