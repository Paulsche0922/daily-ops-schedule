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
  MapPin,
  Pencil,
  Phone,
  Repeat,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import type { ItemChangeRecord, PostApprovalTag, ScheduleItem } from '../types/schedule';
import { copyText } from '../utils/clipboard';
import { formatLocationsSmart, formatSingleItemToLine, stripDuplicateLeadingTime } from '../utils/lineFormatter';
import { roleBadgesOf, stripScheduleEmojis } from '../utils/roleBadge';
import {
  computeEndTime,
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
  /** 進場動畫的排序（逐張延遲浮現） */
  enterIndex?: number;
  onEdit?: (item: ScheduleItem) => void;
  onMoveOrExtend?: (item: ScheduleItem) => void;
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
  <>
    <dt>{label}</dt>
    <dd className={muted ? 'ops-muted-val' : undefined}>{children}</dd>
  </>
);

/**
 * Flight-Strip 時刻軌行程條：
 * - 左側固定等寬 tabular-nums 起訖時間欄（待定則以琥珀色精簡顯示）
 * - 核定前保持清爽素面；核定後異動（NEW／更新／取消）採深海軍藍反白與左側語意色軌
 * - 支援多選刪除勾選框、拖曳排序把手、用車暫定標記與展開式明細抽屜
 */
export const UnifiedCard: React.FC<UnifiedCardProps> = ({
  item,
  includePhone,
  expanded: controlledExpanded,
  onToggleExpand,
  enterIndex,
  onEdit,
  onMoveOrExtend,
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
  const remark = remarkOf(item);
  const showStart = pendingTime ? pendingTime.startTime : u.startTime;
  const showTbd = pendingTime ? pendingTime.isTBD : !u.startTime && !u.endTime;
  const meta = KIND_META[u.kind];
  const [copied, setCopied] = useState(false);
  const locText = stripScheduleEmojis(formatLocationsSmart(u.locations, item.routeMode === 'route' ? ' → ' : '、')).trim();
  const cleanTitleRaw = stripScheduleEmojis(item.title || '').trim();
  const displayTitle =
    stripDuplicateLeadingTime(cleanTitleRaw, showStart, u.endTime) || cleanTitleRaw || '（未填名稱）';
  const roleBadges = roleBadgesOf(item);

  const compactTimeText = pendingTime
    ? pendingTime.isTBD || !pendingTime.startTime
      ? u.timeLabel.startsWith('待定')
        ? u.timeLabel
        : '待定'
      : pendingTime.startTime
    : u.timeLabel === '時間待定'
      ? '待定'
      : u.timeLabel;

  const isVehiclePending = u.needVehicle && (u.vehicleStatus === 'pending' || u.vehicles.length === 0);
  const firstPlate = u.vehicles.find((v) => v.plate?.trim())?.plate?.trim() || '';
  const vipList = (item.vips || []).filter(Boolean);
  // 明細「長官」列只列主持人以外的長官，避免同一人在主持、長官重複出現
  const normName = (s: string) => s.replace(/\s+/g, '');
  const extraVips = vipList.filter(
    (v, i) => normName(v) !== normName(u.host || '') && vipList.findIndex((w) => normName(w) === normName(v)) === i
  );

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

  // Time rail display: stacked 4-digit start / end, or compact 待定 label
  const startLabel = showTbd ? (compactTimeText.startsWith('待定') ? compactTimeText : '待定') : showStart || compactTimeText;
  const shownEnd = pendingTime ? computeEndTime(pendingTime.startTime, u.durationMinutes) : u.endTime;
  const endLabel = !showTbd && shownEnd && shownEnd !== showStart ? shownEnd : '';

  const tagText =
    effectiveTag === 'NEW' ? 'NEW' : effectiveTag === 'UPDATED' ? '更新' : effectiveTag === 'CANCELLED' ? '取消' : '';

  return (
    <article
      id={'schedule-' + item.id}
      data-highlighted={highlighted ? 'true' : undefined}
      data-inverted={isInverted ? 'true' : undefined}
      data-post-approval-tag={effectiveTag || undefined}
      data-selected={selectMode && selected ? 'true' : undefined}
      data-pending-time={pendingTime ? 'true' : undefined}
      aria-label={`${tagText ? `【${tagText}】` : ''}${compactTimeText} ${displayTitle}`}
      className="ops-strip print:break-inside-avoid"
      style={enterIndex != null ? ({ '--enter-i': Math.min(enterIndex, 12) } as React.CSSProperties) : undefined}
    >
      {/* Print-only crisp header */}
      <div className="hidden border-b border-slate-200 px-3 py-1.5 text-slate-900 print:flex print:items-baseline print:gap-2">
        <span className="font-mono text-sm font-bold">{compactTimeText}</span>
        <span className="text-sm font-bold">
          {displayTitle}
          {roleBadges.map((b) => (
            <em key={b.tier} className={`ops-role-badge ${b.cls}`}>
              {b.label}
            </em>
          ))}
        </span>
        {tagText && <span className="text-xs font-extrabold">【{tagText}】</span>}
      </div>

      <div className="ops-strip-row print:hidden">
        {/* Left side slot: Multi-select checkbox OR Drag reorder handle */}
        {!isCancelled && selectMode ? (
          <div className="ops-strip-side">
            <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-300 bg-white/90 hover:bg-rose-50">
              <input
                type="checkbox"
                checked={selected}
                onChange={() => onToggleSelect?.()}
                aria-label={`勾選刪除「${displayTitle}」`}
                className="h-5 w-5 cursor-pointer accent-rose-600"
              />
            </label>
          </div>
        ) : !isCancelled && handle ? (
          <div className="ops-strip-side">{handle}</div>
        ) : null}

        {/* Primary Flight-Strip row */}
        <button
          type="button"
          className="ops-entry"
          aria-expanded={isExpanded}
          aria-controls={detailsId}
          onClick={selectMode && !isCancelled ? () => onToggleSelect?.() : toggleExpand}
        >
          <span className={`ops-time${showTbd ? ' is-tbd' : ''}`}>
            <span className="ops-time-s">{startLabel}</span>
            {endLabel && <span className="ops-time-e">{endLabel}</span>}
          </span>

          <span className="ops-core">
            <span className="ops-title-row">
              <span className="ops-title">{displayTitle}</span>
              {roleBadges.map((b) => (
                <em key={b.tier} className={`ops-role-badge ${isInverted ? b.invertedCls : b.cls}`}>
                  {b.label}
                </em>
              ))}
              {highlighted && effectiveTag === 'NEW' && <span className="ops-tag new">NEW</span>}
              {highlighted && effectiveTag === 'UPDATED' && <span className="ops-tag updated">更新</span>}
              {highlighted && effectiveTag === 'CANCELLED' && <span className="ops-tag cancelled">取消</span>}
              {u.kind === 'meeting' && <span className="ops-tag meeting">{meta.label}</span>}
              {!isExpanded && vipList.length > 0 && <span className="ops-tag vip">{vipList[0]}</span>}
              {isVehiclePending && <span className="ops-tag pending-veh">用車暫定</span>}
            </span>

            <span className="ops-sub">
              {locText && (
                <span className="ops-place">
                  <MapPin size={12} strokeWidth={2.2} aria-hidden="true" />
                  {locText}
                </span>
              )}
              {firstPlate && !isVehiclePending && <span className="ops-sub-extra mono">{firstPlate}</span>}
              {u.convenorName && <span className="ops-sub-extra">{u.convenorName}</span>}
            </span>
          </span>

          <span className={`ops-chev${isExpanded ? ' is-open' : ''}`} aria-hidden="true">
            <ChevronDown size={16} strokeWidth={2.2} />
          </span>
        </button>
      </div>

      {/* 拖曳／移動後的新時間編輯提示（折疊時也顯示，方便立刻確認或微調新時間） */}
      {pendingTime && (
        <div className="border-t border-amber-300 bg-amber-50 px-3 py-2.5 text-amber-950 print:hidden">
          <p className="text-xs font-extrabold">
            移動後的新時間（原：{pendingTime.originalLabel}）
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <label htmlFor={`pt-${item.id}`} className="visually-hidden">
              新的開始時間
            </label>
            <input
              id={`pt-${item.id}`}
              type="text"
              inputMode="numeric"
              placeholder="0830 或 08:30"
              value={pendingTime.isTBD ? '' : pendingTime.startTime}
              onChange={(e) => {
                const raw = e.target.value;
                const parsed = parseTimeInput(raw);
                pendingTime.onChange({ startTime: parsed.status === 'valid' ? parsed.hhmm : raw, isTBD: !raw.trim() });
              }}
              className="min-h-[44px] min-w-0 max-w-full rounded-lg border border-amber-400 bg-white px-2.5 font-mono text-base font-bold text-slate-900 disabled:bg-slate-100"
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
            <button
              type="button"
              className="min-h-[44px] rounded-lg border border-amber-300 bg-white px-2.5 text-xs font-bold text-amber-950"
              onClick={() => pendingTime.onChange({ startTime: '', isTBD: true })}
            >
              清除
            </button>
            <TimeChoices
              label="移動後開始"
              value={pendingTime.isTBD ? '' : pendingTime.startTime}
              onChange={(startTime) => pendingTime.onChange({ startTime, isTBD: false })}
            />
          </div>
        </div>
      )}

      {/* 展開後的完整明細抽屜（列印時自動展開） */}
      <div id={detailsId} className={isExpanded ? 'ops-detail is-open' : 'ops-detail'}>
        {isCancelled && (
          <div className="ops-diff-note">
            此項目於核定後取消
            {postApprovalChangeNote || item.cancelledAfterApproval?.reason
              ? `：${postApprovalChangeNote || item.cancelledAfterApproval?.reason}`
              : ''}
            （重新核定後將歸檔移除；若為誤刪可點下方「恢復此行程」）。
          </div>
        )}

        {!isCancelled && effectiveTag === 'UPDATED' && postApprovalChangeNote && (
          <div className="ops-diff-note">核定後更新：{postApprovalChangeNote}</div>
        )}

        {!isCancelled && effectiveTag === 'NEW' && (
          <div className="ops-diff-note">核定後新增項目</div>
        )}

        <dl className="ops-kv">
          <Row label="時間">
            <span className="font-mono">{u.timeLabel}</span>
          </Row>
          <Row label="地點" muted={!locText}>
            {locText || '未填'}
          </Row>
          {u.host && <Row label="主持">{u.host}</Row>}
          {extraVips.length > 0 && <Row label="長官">{extraVips.join('、')}</Row>}
          <Row label="承辦" muted={!u.convenorName}>
            {u.convenorName ? (
              <span className="inline-flex flex-wrap items-center gap-2">
                <span>
                  {u.convenorUnit && !u.convenorName.includes(u.convenorUnit) ? `${u.convenorUnit} ` : ''}
                  {u.convenorName}
                </span>
                {u.convenorPhone && (
                  <a
                    href={`tel:${u.convenorPhone.replace(/[^\d+]/g, '')}`}
                    className="ops-tel print:hidden"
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
          {u.attendees.length > 0 && <Row label="對象">{u.attendees.join('、')}</Row>}
          {u.carryItems.length > 0 && <Row label="攜帶">{u.carryItems.join('、')}</Row>}
          <Row label="派車" muted={!u.needVehicle}>
            {!u.needVehicle ? (
              '不需要'
            ) : u.vehicleStatus === 'pending' || u.vehicles.length === 0 ? (
              <span className="ops-tag pending-veh">需要（車輛資料暫定）</span>
            ) : (
              <ul className="space-y-0.5">
                {u.vehicles.map((v) => (
                  <li key={v.id}>
                    <span className="font-mono font-bold">{v.plate}</span>
                    {v.vehicleType ? `（${v.vehicleType}）` : ''}
                    {v.custodianUnit ? `｜${v.custodianUnit}` : ''}
                    {v.commander ? `｜車長 ${v.commander}` : ''}
                    {v.driver ? `｜駕駛 ${v.driver}` : ''}
                    {v.assemblyPoint || v.destination ? (
                      <span className="block opacity-80">
                        {v.assemblyPoint ? `集合點：${v.assemblyPoint}` : ''}
                        {v.assemblyPoint && v.destination ? ' → ' : ''}
                        {v.destination ? v.destination : ''}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Row>
          {historyList.length > 0 && (
            <Row label="歷程">
              <div className="print:hidden">
                <button
                  type="button"
                  onClick={() => setShowAllHistory((v) => !v)}
                  aria-expanded={showAllHistory}
                  className="ops-act"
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
                  <ul className="ops-history-list space-y-1">
                    {historyList.map((rec) => (
                      <li key={rec.id} className="break-words">
                        <span className="font-mono font-bold">{dayjs(rec.at).format('MM/DD HH:mm')}</span>
                        {' — '}
                        <span>{rec.label}</span>
                        {rec.detail ? <span className="opacity-75">（{rec.detail}）</span> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Row>
          )}
        </dl>

        {remark && (
          <div className="ops-remark">
            <strong>備註：</strong>
            {remark}
          </div>
        )}

        {/* 手機／快捷點選「移到時段」與上下微調（已取消項目不顯示） */}
        {!isCancelled && onMoveToSection && currentSection && (
          <div className="ops-section-mover print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold opacity-80">移到時段</span>
              {onStepOrder && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!canMoveUp}
                    onClick={() => onStepOrder(-1)}
                    aria-label={`把「${item.title}」往上移一格`}
                    className="ops-act disabled:opacity-40"
                  >
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    上移
                  </button>
                  <button
                    type="button"
                    disabled={!canMoveDown}
                    onClick={() => onStepOrder(1)}
                    aria-label={`把「${item.title}」往下移一格`}
                    className="ops-act disabled:opacity-40"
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
                    className={`ops-act justify-center ${isCurrent ? 'primary' : ''}`}
                  >
                    {SECTION_SHORT_LABEL[sec]}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 動作列 */}
        <div className="flex flex-wrap gap-1.5 pt-1 print:hidden">
          <button
            type="button"
            onClick={handleCopy}
            aria-label={`一鍵複製「${displayTitle}」LINE 文字`}
            className="ops-act primary"
          >
            {copied ? <Check className="h-4 w-4 ops-pop" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? '已複製 LINE' : '複製 LINE'}
          </button>
          {isCancelled ? (
            onRestoreCancelled && (
              <button
                type="button"
                onClick={() => void onRestoreCancelled(item)}
                className="ops-act primary"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                恢復此行程（取消刪除）
              </button>
            )
          ) : (
            <>
              {onEdit && (
                <button type="button" onClick={() => onEdit(item)} className="ops-act">
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  編輯
                </button>
              )}
              {onMoveOrExtend && (
                <button type="button" onClick={() => onMoveOrExtend(item)} className="ops-act">
                  <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                  延續／移轉
                </button>
              )}
              {onSaveFavorite && (
                <button type="button" onClick={() => onSaveFavorite(item)} className="ops-act">
                  <Star className="h-3.5 w-3.5" aria-hidden="true" />
                  存常用
                </button>
              )}
              {onDelete && (
                <button
                  type="button"
                  onClick={() => void onDelete(item)}
                  aria-label={`刪除「${item.title}」`}
                  className="ops-act danger"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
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
