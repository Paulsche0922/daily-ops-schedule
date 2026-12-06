import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  MapPin,
  Phone,
  ShieldAlert,
  Star,
  Trash2,
  Truck,
  Users,
  Wrench,
  XCircle,
} from 'lucide-react';
import { CATEGORY_OPTIONS } from '../data/defaultSeeds';
import type { ConflictIssue, ScheduleItem } from '../types/schedule';
import {
  formatLocationsSmart,
  formatSingleItemToLine,
  getSmartLocationLabels,
} from '../utils/lineFormatter';
import { ImageLightbox } from './ImageLightbox';

interface ScheduleCardProps {
  item: ScheduleItem;
  conflicts?: ConflictIssue[];
  includePhoneInCopy?: boolean;
  mode?: 'board' | 'reporter' | 'admin';
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveOrder?: (direction: 'up' | 'down') => void;
  onToggleEnabled?: (item: ScheduleItem) => void;
  onEdit?: (item: ScheduleItem) => void;
  onDelete?: (item: ScheduleItem) => void;
  onApprove?: (item: ScheduleItem) => void;
  onReject?: (item: ScheduleItem) => void;
  onSaveAsSnippet?: (item: ScheduleItem) => void;
}

const PhoneDialLink: React.FC<{ phone?: string; label?: string }> = ({ phone, label }) => {
  if (!phone) return null;
  const cleanTel = phone.replace(/[^\d+]/g, '');
  return (
    <a
      href={`tel:${cleanTel}`}
      aria-label={`撥打電話給 ${label || phone}`}
      className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 font-mono text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700"
    >
      <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{phone}</span>
    </a>
  );
};

export const ScheduleCard: React.FC<ScheduleCardProps> = ({
  item,
  conflicts = [],
  includePhoneInCopy = false,
  mode = 'board',
  canMoveUp = false,
  canMoveDown = false,
  onMoveOrder,
  onToggleEnabled,
  onEdit,
  onDelete,
  onApprove,
  onReject,
  onSaveAsSnippet,
}) => {
  const [copied, setCopied] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);

  const catMeta =
    CATEGORY_OPTIONS.find((c) => c.icon === item.categoryIcon) || CATEGORY_OPTIONS[2];

  const timeLabel = item.isTBD
    ? '時間待定'
    : item.endTime
      ? `${item.startTime}-${item.endTime}`
      : item.startTime;

  const errorIssues = conflicts.filter((c) => c.severity === 'error');
  const warnIssues = conflicts.filter((c) => c.severity !== 'error');

  const handleCopySingle = async () => {
    try {
      const text = formatSingleItemToLine(item, {
        style: 'detailed',
        includePhone: includePhoneInCopy,
        compact: false,
      });
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const renderManpowerSummary = () => {
    const { manpower } = item;
    const crewNote = manpower.includeVehicleCrew ? '（包含車長駕駛）' : '';

    if (manpower.mode === 'quota' && manpower.quotaText.trim()) {
      return (
        <div className="flex flex-wrap items-center gap-1.5 text-sm text-slate-700">
          <Users className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          <span className="font-medium">
            {manpower.quotaText}
            {crewNote}
          </span>
        </div>
      );
    }

    if (manpower.mode === 'per_unit') {
      const units = Object.entries(manpower.unitCounts).filter(([, c]) => c > 0);
      if (units.length === 0 && !manpower.quotaText.trim()) return null;
      return (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <Users className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          {manpower.quotaText.trim() && (
            <span className="font-semibold text-slate-700">{manpower.quotaText}</span>
          )}
          {units.map(([u, count]) => (
            <span
              key={u}
              className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800 ring-1 ring-slate-200"
            >
              {u} {count}員
            </span>
          ))}
          {crewNote && <span className="text-xs text-slate-500">{crewNote}</span>}
        </div>
      );
    }

    if (manpower.mode === 'named') {
      const entries = Object.entries(manpower.namedByUnit).filter(([, list]) => list?.length > 0);
      if (entries.length === 0) return null;
      return (
        <div className="space-y-1.5 rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200/80">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            <span>分連點名派遣{crewNote}</span>
          </div>
          {entries.map(([unit, people]) => (
            <div key={unit} className="flex flex-wrap items-center gap-1.5 text-xs sm:text-sm">
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs font-bold text-white">
                {unit}
              </span>
              {people.map((p, idx) => (
                <span
                  key={`${p.rankName}-${idx}`}
                  className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-white px-2 py-1 font-medium text-slate-800 ring-1 ring-slate-200"
                >
                  <span>{p.rankName}</span>
                  <PhoneDialLink phone={p.phone} label={p.rankName} />
                </span>
              ))}
            </div>
          ))}
        </div>
      );
    }

    return null;
  };

  return (
    <>
      <article
        className={`relative rounded-2xl border border-slate-200 border-l-4 bg-white p-3.5 shadow-card transition sm:p-4 ${
          catMeta.accentClass
        } ${!item.isEnabled ? 'opacity-55 grayscale-[30%]' : ''} ${
          errorIssues.length > 0 ? 'ring-2 ring-red-400/70' : ''
        }`}
      >
        {/* 頂列：時間＋標題＋狀態徽章 */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-xs font-bold tracking-wide text-white sm:text-sm">
                <span>{item.categoryIcon}</span>
                <span>{timeLabel}</span>
              </span>

              <span className={`rounded-lg px-2 py-0.5 text-xs font-bold ${catMeta.badgeClass}`}>
                {catMeta.shortLabel}
              </span>

              {item.reviewStatus === 'pending' && (
                <span className="rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900 ring-1 ring-amber-300">
                  ⏳ 待審核
                </span>
              )}

              {!item.isEnabled && (
                <span className="rounded-lg bg-slate-200 px-2 py-0.5 text-xs font-bold text-slate-700">
                  已隱藏不輸出
                </span>
              )}

              {item.rawTextOverride?.trim() && (
                <span className="rounded-lg bg-indigo-50 px-2 py-0.5 text-xs font-bold text-indigo-800 ring-1 ring-indigo-200">
                  ✍️ 純文字覆寫
                </span>
              )}

              {errorIssues.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2 py-0.5 text-xs font-bold text-white">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  撞期 {errorIssues.length}
                </span>
              )}

              {warnIssues.length > 0 && errorIssues.length === 0 && (
                <span className="rounded-lg bg-amber-500 px-2 py-0.5 text-xs font-bold text-white">
                  提醒 {warnIssues.length}
                </span>
              )}
            </div>

            <h3 className="mt-2 text-base font-extrabold leading-snug text-slate-900 sm:text-lg">
              {item.title}
            </h3>

            {item.reporter?.name && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>
                  回報單位：{item.reporter.unit}・{item.reporter.name}
                </span>
                <PhoneDialLink phone={item.reporter.phone} label={item.reporter.name} />
              </div>
            )}
          </div>

          {/* 單筆工具鈕 */}
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopySingle}
              aria-label={`複製「${item.title}」單筆文字`}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                  <span className="text-emerald-700">已複製</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>複製</span>
                </>
              )}
            </button>

            {onSaveAsSnippet && (
              <button
                type="button"
                onClick={() => onSaveAsSnippet(item)}
                aria-label={`將「${item.title}」存為新範本`}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 transition hover:bg-amber-100"
              >
                <Star className="h-4 w-4 text-amber-600" aria-hidden="true" />
                <span>存範本</span>
              </button>
            )}
          </div>
        </div>

        {/* 純文字逃生門開啟時顯示覆寫預覽 */}
        {item.rawTextOverride?.trim() ? (
          <pre className="mt-3 whitespace-pre-wrap rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 font-sans text-sm leading-relaxed text-slate-800">
            {item.rawTextOverride}
          </pre>
        ) : (
          <div className="mt-3 space-y-2.5">
            {/* 地點或行車路線（同營區自動精簡不重複冠名） */}
            {item.locations.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-800">
                <MapPin className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                {item.routeMode === 'route' ? (
                  <span>{formatLocationsSmart(item.locations, ' ➡️ ')}</span>
                ) : (
                  getSmartLocationLabels(item.locations).map((locLabel, idx) => (
                    <span
                      key={`${locLabel}-${idx}`}
                      className="rounded-lg bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-900 ring-1 ring-emerald-200 sm:text-sm"
                    >
                      {locLabel}
                    </span>
                  ))
                )}
              </div>
            )}

            {/* 前置報到時間 */}
            {item.preTimes.length > 0 && (
              <div className="space-y-1.5">
                {item.preTimes.map((pt) => (
                  <div
                    key={pt.id}
                    className="flex flex-wrap items-center gap-2 rounded-xl bg-indigo-50/70 px-3 py-2 text-xs font-medium text-indigo-950 ring-1 ring-indigo-200/80 sm:text-sm"
                  >
                    <span className="font-mono font-bold text-indigo-700">
                      ⏰ {pt.timeStr || '前置提醒'}
                    </span>
                    {pt.location && <span className="font-semibold">📍{pt.location}</span>}
                    {pt.reportTo && <span>報到對象：{pt.reportTo}</span>}
                    {pt.freeText && <span>{pt.freeText}</span>}
                    <PhoneDialLink phone={pt.phone} label={pt.reportTo || '前置報到'} />
                  </div>
                ))}
              </div>
            )}

            {/* 出席長官 */}
            {item.vips.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {item.vips.map((vip) => (
                  <span
                    key={vip}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-950 ring-1 ring-amber-300"
                  >
                    🌟 {vip}
                  </span>
                ))}
              </div>
            )}

            {/* 主持人與召集人 */}
            {(item.host?.rankName || item.convenor?.rankName) && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {item.host?.rankName && (
                  <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100 px-2.5 py-1 font-semibold text-slate-800">
                    <span>
                      {item.host.rolePrefix || '主持人：'}
                      {item.host.isVIP ? '🌟' : ''}
                      {item.host.rankName}
                    </span>
                    <PhoneDialLink phone={item.host.phone} label={item.host.rankName} />
                  </div>
                )}
                {item.convenor?.rankName && (
                  <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100 px-2.5 py-1 font-semibold text-slate-800">
                    <span>
                      {item.convenor.rolePrefix || '召集人：'}
                      {item.convenor.isVIP ? '🌟' : ''}
                      {item.convenor.rankName}
                      {item.convenor.unit ? `（${item.convenor.unit}）` : ''}
                    </span>
                    <PhoneDialLink phone={item.convenor.phone} label={item.convenor.rankName} />
                  </div>
                )}
              </div>
            )}

            {/* 兵力／公差 */}
            {renderManpowerSummary()}

            {/* 衛哨四班 */}
            {item.guardShifts.map((gs) => {
              const nonEmpty = gs.slots.filter((s) => s.person.trim());
              if (nonEmpty.length === 0) return null;
              return (
                <div
                  key={gs.id}
                  className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5"
                >
                  <div className="text-xs font-bold text-emerald-900">🔰 {gs.shiftTitle}</div>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {gs.slots.map((slot) => (
                      <div
                        key={slot.period}
                        className="rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-emerald-200"
                      >
                        <div className="font-mono font-bold text-emerald-700">{slot.period}</div>
                        <div className="mt-0.5 font-semibold text-slate-800">
                          {slot.person || '未指派'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}

            {/* 派車雙軌資訊（保管單位 vs 開車執行單位） */}
            {item.vehicleGroups.some((g) => g.vehicles.length > 0) && (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/90 p-2.5">
                {item.vehicleGroups.map((vg) => {
                  if (vg.vehicles.length === 0) return null;
                  return (
                    <div key={vg.id} className="space-y-1.5">
                      {vg.groupTitle && (
                        <div className="text-xs font-extrabold text-slate-700">
                          🔸 {vg.groupTitle}
                        </div>
                      )}
                      {vg.vehicles.map((v) => (
                        <div
                          key={v.id}
                          className="flex flex-col gap-1.5 rounded-xl bg-white p-2.5 text-xs ring-1 ring-slate-200 sm:text-sm"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-900">
                              <Truck className="h-4 w-4 text-slate-600" aria-hidden="true" />
                              <span className="font-mono">{v.plate}</span>
                              {v.purpose && (
                                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                                  {v.purpose}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              {v.custodianUnit && v.custodianUnit !== v.operatingUnit ? (
                                <>
                                  <span className="rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-900">
                                    出車保管：{v.custodianUnit}
                                  </span>
                                  <span className="rounded bg-blue-100 px-2 py-0.5 font-bold text-blue-900">
                                    開車執行：{v.operatingUnit}
                                  </span>
                                </>
                              ) : (
                                <span className="rounded bg-amber-50 px-2 py-0.5 font-bold text-amber-900 ring-1 ring-amber-200">
                                  保管單位：{v.custodianUnit || v.operatingUnit}
                                </span>
                              )}
                            </div>
                          </div>

                          {(v.commander || v.driver || v.note) && (
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                              {v.commander && (
                                <span className="inline-flex flex-wrap items-center gap-1.5">
                                  <strong>車長：</strong>
                                  <span>{v.commander}</span>
                                  <PhoneDialLink phone={v.commanderPhone} label={v.commander} />
                                </span>
                              )}
                              {v.driver && (
                                <span className="inline-flex flex-wrap items-center gap-1.5">
                                  <strong>駕駛：</strong>
                                  <span>{v.driver}</span>
                                  <PhoneDialLink phone={v.driverPhone} label={v.driver} />
                                </span>
                              )}
                              {v.note && (
                                <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-600">
                                  備註：{v.note}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}

            {/* 資料／工具／服裝 */}
            {(item.documents.length > 0 ||
              item.tools.length > 0 ||
              item.uniforms.length > 0) && (
              <div className="flex flex-wrap gap-1.5 pt-0.5 text-xs">
                {item.documents.map((docItem) => (
                  <span
                    key={`doc-${docItem}`}
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 font-semibold text-sky-900 ring-1 ring-sky-200"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {docItem}
                  </span>
                ))}
                {item.tools.map((tool) => (
                  <span
                    key={`tool-${tool}`}
                    className="inline-flex items-center gap-1 rounded-lg bg-orange-50 px-2.5 py-1 font-semibold text-orange-900 ring-1 ring-orange-200"
                  >
                    <Wrench className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {tool}
                  </span>
                ))}
                {item.uniforms.map((uni) => (
                  <span
                    key={`uni-${uni}`}
                    className="inline-flex items-center gap-1 rounded-lg bg-teal-50 px-2.5 py-1 font-semibold text-teal-900 ring-1 ring-teal-200"
                  >
                    👕 {uni}
                  </span>
                ))}
              </div>
            )}

            {/* 額外律定事項 */}
            {item.extraNotes.length > 0 && (
              <div className="space-y-1 rounded-xl bg-amber-50/60 px-3 py-2 text-xs text-slate-800 ring-1 ring-amber-200/70 sm:text-sm">
                {item.extraNotes.map((n, idx) => (
                  <div key={`${n.icon}-${idx}`} className="leading-relaxed">
                    <span className="mr-1">{n.icon}</span>
                    <span>{n.text}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 撞期強制送出備註或解析診斷提示 */}
        {item.conflictAck?.acknowledged && item.conflictAck.reason && (
          <div className="mt-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950">
            📝 填報人撞期說明：{item.conflictAck.reason}
          </div>
        )}

        {item.diagnosticWarnings && item.diagnosticWarnings.length > 0 && (
          <div className="mt-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {item.diagnosticWarnings.map((w, idx) => (
              <div key={idx}>💡 解析提示：{w}</div>
            ))}
          </div>
        )}

        {/* 交管／配置示意圖縮圖 */}
        {item.attachmentImages.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {item.attachmentImages.map((src, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setLightboxIndex(idx);
                  setLightboxOpen(true);
                }}
                className="group relative inline-flex min-h-[56px] items-center gap-2 overflow-hidden rounded-xl border border-slate-200 bg-slate-50 pr-3 text-xs font-bold text-slate-700 transition hover:border-emerald-400 hover:bg-emerald-50"
              >
                <img
                  src={src}
                  alt={`${item.title} 附圖 ${idx + 1}`}
                  className="h-14 w-16 object-cover"
                />
                <ImageIcon className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                <span>點擊放大示意圖 #{idx + 1}</span>
              </button>
            ))}
          </div>
        )}

        {/* 單張卡片即時衝突摘要 */}
        {conflicts.length > 0 && mode !== 'board' && (
          <div className="mt-3 space-y-1 rounded-xl border border-red-200 bg-red-50/80 p-2.5 text-xs text-red-900">
            {conflicts.map((c) => (
              <div key={c.id} className="font-semibold">
                {c.severity === 'error' ? '🚨' : '⚠️'} {c.title}：{c.detail}
              </div>
            ))}
          </div>
        )}

        {/* 填報人模式下直接附帶「工管表 LINE 訊息版」文字預覽，方便官兵直覺核對 */}
        {mode === 'reporter' && !item.rawTextOverride?.trim() && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
            <div className="mb-1 text-xs font-extrabold text-emerald-900">
              💬 對應工管表 LINE 訊息版文字：
            </div>
            <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-800 sm:text-sm">
              {formatSingleItemToLine(item, {
                style: 'detailed',
                includePhone: true,
                compact: false,
              })}
            </pre>
          </div>
        )}

        {/* 填報人或綜整人底部操作列 */}
        {(mode === 'reporter' || mode === 'admin') && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {mode === 'admin' && item.reviewStatus === 'pending' && (
                <>
                  {onApprove && (
                    <button
                      type="button"
                      onClick={() => onApprove(item)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      核准排入
                    </button>
                  )}
                  {onReject && (
                    <button
                      type="button"
                      onClick={() => onReject(item)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 transition hover:bg-red-100"
                    >
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      剔除
                    </button>
                  )}
                </>
              )}

              {mode === 'admin' && onToggleEnabled && (
                <button
                  type="button"
                  onClick={() => onToggleEnabled(item)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100"
                >
                  {item.isEnabled ? (
                    <>
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                      單日隱藏
                    </>
                  ) : (
                    <>
                      <Eye className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      恢復顯示
                    </>
                  )}
                </button>
              )}

              {mode === 'admin' && onMoveOrder && (canMoveUp || canMoveDown) && (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!canMoveUp}
                    onClick={() => onMoveOrder('up')}
                    aria-label="同時間往前微調順序"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-35"
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={!canMoveDown}
                    onClick={() => onMoveOrder('down')}
                    aria-label="同時間往後微調順序"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-35"
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {onEdit && (
                <button
                  type="button"
                  onClick={() => onEdit(item)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 transition hover:bg-slate-100"
                >
                  <Edit3 className="h-4 w-4" aria-hidden="true" />
                  {mode === 'admin' && item.reviewStatus === 'pending' ? '微調並核准' : '編輯修改'}
                </button>
              )}
              {onDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(item)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-bold text-red-600 transition hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  {mode === 'reporter' ? '撤回待審單' : '刪除'}
                </button>
              )}
            </div>
          </div>
        )}
      </article>

      <ImageLightbox
        images={item.attachmentImages}
        initialIndex={lightboxIndex}
        open={lightboxOpen}
        title={`${item.title} — 附圖檢視`}
        onClose={() => setLightboxOpen(false)}
      />
    </>
  );
};
