import React, { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Lock,
  Package,
  Phone,
  Search,
  Shield,
  Truck,
  Unlock,
} from 'lucide-react';
import { ScheduleCard } from '../components/ScheduleCard';
import { COMPANY_UNITS } from '../data/defaultSeeds';
import {
  saveCustomScenarioSnippet,
  subscribeDailySchedule,
  subscribeDateRangeSummaries,
  type DaySummaryBadge,
} from '../services/storageService';
import type { DailyScheduleDoc, ScheduleItem } from '../types/schedule';
import { formatDailyScheduleToLine, formatLocationsSmart } from '../utils/lineFormatter';

dayjs.locale('zh-tw');

type FilterMode =
  | 'all'
  | '營部連'
  | '砲一連'
  | '砲二連'
  | '砲三連'
  | 'vip'
  | 'vehicles'
  | 'lazy_pack';

export const HomeBoard: React.FC = () => {
  const todayStr = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [dailyDoc, setDailyDoc] = useState<DailyScheduleDoc | null>(null);
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [summaries, setSummaries] = useState<Record<string, DaySummaryBadge>>({});

  const [rosterExpanded, setRosterExpanded] = useState(true);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [lazyPackUnit, setLazyPackUnit] = useState<string>('砲二連');
  const [searchKeyword, setSearchKeyword] = useState('');

  const [exportStyle, setExportStyle] = useState<'detailed' | 'classic'>('detailed');
  const [includePhone, setIncludePhone] = useState(false);
  const [copiedFull, setCopiedFull] = useState(false);
  const [copiedPack, setCopiedPack] = useState(false);
  const [snippetMsg, setSnippetMsg] = useState('');

  // 前後 7 日（共 15 日）滑動日期列
  const slidingDates = useMemo(() => {
    const arr: string[] = [];
    for (let offset = -7; offset <= 7; offset += 1) {
      arr.push(dayjs(todayStr).add(offset, 'day').format('YYYY-MM-DD'));
    }
    return arr;
  }, [todayStr]);

  useEffect(() => {
    return subscribeDailySchedule(selectedDate, (docData, list) => {
      setDailyDoc(docData);
      setItems(list);
    });
  }, [selectedDate]);

  useEffect(() => {
    return subscribeDateRangeSummaries(slidingDates, setSummaries);
  }, [slidingDates]);

  const approvedEnabledItems = useMemo(
    () => items.filter((it) => it.reviewStatus === 'approved' && it.isEnabled),
    [items]
  );

  const doesItemMatchUnit = (it: ScheduleItem, unit: string): boolean => {
    if (it.manpower.mode === 'quota' && /全營|留守官兵|各連/.test(it.manpower.quotaText)) {
      return true;
    }
    if (it.manpower.mode === 'per_unit' && (it.manpower.unitCounts[unit] || 0) > 0) {
      return true;
    }
    if (it.manpower.mode === 'named' && (it.manpower.namedByUnit[unit]?.length || 0) > 0) {
      return true;
    }
    if (it.convenor?.unit === unit || it.reporter?.unit === unit) return true;
    if (
      it.vehicleGroups.some((g) =>
        g.vehicles.some((v) => v.custodianUnit === unit || v.operatingUnit === unit)
      )
    ) {
      return true;
    }
    if (it.tools.some((t) => t.includes(unit))) return true;
    if (it.extraNotes.some((n) => n.text.includes(unit))) return true;
    return false;
  };

  const filteredItems = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();

    return approvedEnabledItems.filter((it) => {
      if (filterMode === 'vip' && it.vips.length === 0 && !it.host?.isVIP) {
        return false;
      }
      if (
        filterMode === 'vehicles' &&
        !it.vehicleGroups.some((g) => g.vehicles.some((v) => v.plate.trim()))
      ) {
        return false;
      }
      if (filterMode === 'lazy_pack') {
        if (it.isRoutineBase) return false;
        if (!doesItemMatchUnit(it, lazyPackUnit)) return false;
      }
      if (
        filterMode === '營部連' ||
        filterMode === '砲一連' ||
        filterMode === '砲二連' ||
        filterMode === '砲三連'
      ) {
        if (!doesItemMatchUnit(it, filterMode)) return false;
      }

      if (kw) {
        const hay = [
          it.title,
          it.startTime,
          it.locations.join(' '),
          it.vips.join(' '),
          it.host?.rankName || '',
          it.convenor?.rankName || '',
          it.tools.join(' '),
          it.documents.join(' '),
          ...it.guardShifts.flatMap((g) => g.slots.map((s) => s.person)),
          ...it.vehicleGroups.flatMap((g) =>
            g.vehicles.map((v) => `${v.plate} ${v.purpose} ${v.commander} ${v.driver}`)
          ),
          ...Object.values(it.manpower.namedByUnit).flatMap((arr) =>
            arr.map((p) => p.rankName)
          ),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(kw)) return false;
      }

      return true;
    });
  }, [approvedEnabledItems, filterMode, lazyPackUnit, searchKeyword]);

  // 派車總表彙整
  const allDispatchedVehicles = useMemo(() => {
    return approvedEnabledItems.flatMap((it) =>
      it.vehicleGroups.flatMap((vg) =>
        vg.vehicles
          .filter((v) => v.plate.trim())
          .map((v) => ({
            itemTitle: it.title,
            time: it.isTBD ? '待定' : it.endTime ? `${it.startTime}-${it.endTime}` : it.startTime,
            route: formatLocationsSmart(
              it.locations,
              it.routeMode === 'route' ? ' ➡️ ' : '、'
            ),
            groupTitle: vg.groupTitle,
            vehicle: v,
          }))
      )
    );
  }, [approvedEnabledItems]);

  // 連隊專屬裝備公差懶人包文字彙整
  const unitLazyPackSummary = useMemo(() => {
    const unitItems = approvedEnabledItems.filter(
      (it) => !it.isRoutineBase && doesItemMatchUnit(it, lazyPackUnit)
    );
    const lines: string[] = [
      `📦【${dayjs(selectedDate).format('MM/DD(dd)')} ${lazyPackUnit} 應帶工具／資料／公差懶人包】`,
    ];
    if (unitItems.length === 0) {
      lines.push('本日無特別指派本連之變動公差或裝備任務。');
    } else {
      for (const it of unitItems) {
        const timeStr = it.endTime ? `${it.startTime}-${it.endTime}` : it.startTime;
        lines.push(`\n${it.categoryIcon}${timeStr} ${it.title}`);
        if (it.locations.length) {
          lines.push(
            `  📍地點：${formatLocationsSmart(
              it.locations,
              it.routeMode === 'route' ? ' ➡️ ' : '、'
            )}`
          );
        }
        for (const pt of it.preTimes) {
          lines.push(
            `  ⏰前置：${pt.timeStr} ${pt.location || ''} ${pt.reportTo ? `找${pt.reportTo}` : ''} ${pt.freeText}`
          );
        }
        const unitCount = it.manpower.unitCounts[lazyPackUnit] || 0;
        const unitNamed = it.manpower.namedByUnit[lazyPackUnit] || [];
        if (unitCount > 0) lines.push(`  👥本連公差：${unitCount}員`);
        if (unitNamed.length > 0) {
          lines.push(`  👥本連點名：${unitNamed.map((p) => p.rankName).join('、')}`);
        }
        if (it.documents.length > 0) lines.push(`  📄應帶資料：${it.documents.join('、')}`);
        if (it.tools.length > 0) lines.push(`  🛠️應帶工具：${it.tools.join('、')}`);
        if (it.uniforms.length > 0) lines.push(`  👕服裝規定：${it.uniforms.join('、')}`);
      }
    }
    return { items: unitItems, text: lines.join('\n') };
  }, [approvedEnabledItems, lazyPackUnit, selectedDate]);

  const handleCopyFullSchedule = async () => {
    if (!dailyDoc) return;
    const text = formatDailyScheduleToLine(dailyDoc, approvedEnabledItems, {
      style: exportStyle,
      includePhone,
      compact: false,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFull(true);
      setTimeout(() => setCopiedFull(false), 2400);
    } catch {
      // ignore
    }
  };

  const handleSaveCardAsSnippet = async (item: ScheduleItem) => {
    await saveCustomScenarioSnippet({
      id: `custom-${Date.now()}`,
      name: item.title.slice(0, 14),
      description: `${item.startTime} ${item.locations.join('、')}`,
      icon: item.categoryIcon,
      isCustom: true,
      createdAt: Date.now(),
      template: {
        categoryIcon: item.categoryIcon,
        startTime: item.startTime,
        endTime: item.endTime,
        title: item.title,
        routeMode: item.routeMode,
        locations: item.locations,
        preTimes: item.preTimes,
        vips: item.vips,
        manpower: item.manpower,
        vehicleGroups: item.vehicleGroups,
        documents: item.documents,
        tools: item.tools,
        uniforms: item.uniforms,
        extraNotes: item.extraNotes,
      },
    });
    setSnippetMsg(`⭐ 已將「${item.title}」存入共用快選範本！`);
    setTimeout(() => setSnippetMsg(''), 2500);
  };

  const filterButtons: { id: FilterMode; label: string }[] = [
    { id: 'all', label: '全營總表' },
    { id: '營部連', label: '營部連' },
    { id: '砲一連', label: '砲一連' },
    { id: '砲二連', label: '砲二連' },
    { id: '砲三連', label: '砲三連' },
    { id: 'vip', label: '🌟 長官行程' },
    { id: 'vehicles', label: '🚗 派車總表' },
    { id: 'lazy_pack', label: '📦 本連裝備公差懶人包' },
  ];

  return (
    <div className="space-y-4 pb-24 md:pb-10">
      {/* 頂部：前後 7 日滑動日期列 ＋ 月曆歷史挑選器 ＋ 核定狀態標章 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-card sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">
              {dayjs(selectedDate).format('YYYY年MM月DD日 dddd')}
            </h1>
            {dailyDoc?.status === 'locked' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-900 ring-1 ring-emerald-300">
                <Lock className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                已核定發布
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold text-amber-900 ring-1 ring-amber-300">
                <Unlock className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                開放收件彙整中
              </span>
            )}
          </div>

          {/* 歷史月曆挑選器 */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedDate(todayStr)}
              className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              回到今日
            </button>
            <div className="relative flex items-center">
              <label htmlFor="board-date-picker" className="visually-hidden">
                選擇歷史或未來日期查閱工管表
              </label>
              <Calendar
                className="pointer-events-none absolute left-3 h-4 w-4 text-slate-500"
                aria-hidden="true"
              />
              <input
                id="board-date-picker"
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value) setSelectedDate(e.target.value);
                }}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 font-mono text-xs font-bold text-slate-800 sm:text-sm"
              />
            </div>
          </div>
        </div>

        {/* 前後 7 日滑動膠囊列 */}
        <div
          role="region"
          aria-label="前後七日快速切換列"
          tabIndex={0}
          className="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto pb-1"
        >
          {slidingDates.map((dStr) => {
            const isSelected = dStr === selectedDate;
            const isToday = dStr === todayStr;
            const sum = summaries[dStr];
            return (
              <button
                key={dStr}
                type="button"
                onClick={() => setSelectedDate(dStr)}
                className={`flex min-h-[54px] min-w-[66px] shrink-0 flex-col items-center justify-center rounded-xl border px-2.5 py-1.5 text-xs transition ${
                  isSelected
                    ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                    : isToday
                      ? 'border-emerald-400 bg-emerald-50/70 text-emerald-950'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="text-[11px] opacity-80">
                  {isToday ? '今日' : dayjs(dStr).format('dd')}
                </span>
                <span className="font-mono text-sm font-extrabold">
                  {dayjs(dStr).format('MM/DD')}
                </span>
                <span className="mt-0.5 text-[10px]">
                  {sum?.status === 'locked' ? '🔒核定' : `${sum?.totalApprovedCount || 0}項`}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 置頂可收合：今日留職 ＆ 防衛部戰情中心名單 */}
      {dailyDoc && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-card">
          <button
            type="button"
            onClick={() => setRosterExpanded((v) => !v)}
            aria-expanded={rosterExpanded}
            className="flex min-h-[48px] w-full items-center justify-between px-4 py-3 text-left"
          >
            <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <Shield className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              <span>🌟 當日留職編組 ＆ 防衛部戰情中心輪值名單</span>
            </div>
            {rosterExpanded ? (
              <ChevronUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
            )}
          </button>

          {rosterExpanded && (
            <div className="grid grid-cols-1 gap-2.5 border-t border-slate-100 px-4 py-3 text-xs sm:grid-cols-2 sm:text-sm">
              <div className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200/70">
                <div className="font-extrabold text-slate-800">🌟 本營留職編組</div>
                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-slate-700">
                  <span>
                    留守主官：<strong>{dailyDoc.dutyRoster.unitCommander || '未填'}</strong>
                  </span>
                  <span>
                    值日官：<strong>{dailyDoc.dutyRoster.dutyOfficer || '未填'}</strong>
                  </span>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200/70">
                <div className="font-extrabold text-slate-800">🌟 防衛部戰情中心</div>
                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-slate-700">
                  <span>
                    主官：<strong>{dailyDoc.commandPostRoster.commander || '未填'}</strong>
                  </span>
                  <span>
                    高勤官：<strong>{dailyDoc.commandPostRoster.seniorOfficer || '未填'}</strong>
                  </span>
                  <span>
                    指管長：<strong>{dailyDoc.commandPostRoster.controller || '未填'}</strong>
                  </span>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 連隊與資源快速過濾列 ＋ 姓名／車號即時搜尋 */}
      <section className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-card">
        <div className="flex flex-wrap gap-1.5">
          {filterButtons.map((fb) => {
            const active = filterMode === fb.id;
            return (
              <button
                key={fb.id}
                type="button"
                onClick={() => setFilterMode(fb.id)}
                className={`min-h-[44px] rounded-xl px-3 py-1.5 text-xs font-bold transition sm:text-sm ${
                  active
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {fb.label}
              </button>
            );
          })}
        </div>

        <search>
          <div className="relative">
            <label htmlFor="board-instant-search" className="visually-hidden">
              即時搜尋姓名、車號、地點或任務關鍵字
            </label>
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="board-instant-search"
              type="search"
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              placeholder="搜尋姓名、車號（如 軍3-24146）、地點或勤務關鍵字..."
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 pl-10 pr-4 text-sm text-slate-900 focus:bg-white"
            />
          </div>
        </search>
      </section>

      {snippetMsg && (
        <div
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-950"
        >
          {snippetMsg}
        </div>
      )}

      {/* 專屬檢視面板 1：🚗 派車總表 */}
      {filterMode === 'vehicles' && (
        <section className="space-y-2.5 rounded-2xl border border-blue-200 bg-blue-50/60 p-4">
          <div className="flex items-center gap-2 text-base font-extrabold text-blue-950">
            <Truck className="h-5 w-5 text-blue-700" aria-hidden="true" />
            <span>🚗 當日全營派車調度總表（共 {allDispatchedVehicles.length} 車次）</span>
          </div>
          {allDispatchedVehicles.length === 0 ? (
            <p className="text-sm text-slate-600">本日尚無核定派車勤務。</p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {allDispatchedVehicles.map((entry, idx) => (
                <div
                  key={`${entry.vehicle.id}-${idx}`}
                  className="space-y-1.5 rounded-xl border border-blue-200 bg-white p-3 text-xs shadow-sm sm:text-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-extrabold text-slate-900">
                      {entry.vehicle.icon} {entry.vehicle.plate}（{entry.vehicle.purpose}）
                    </span>
                    <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-xs font-bold text-white">
                      {entry.time}
                    </span>
                  </div>
                  <div className="font-bold text-slate-800">{entry.itemTitle}</div>
                  {entry.route && <div className="text-xs text-slate-600">📍 {entry.route}</div>}
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    <span className="rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-900">
                      保管：{entry.vehicle.custodianUnit}
                    </span>
                    <span className="rounded bg-blue-100 px-2 py-0.5 font-bold text-blue-900">
                      執行：{entry.vehicle.operatingUnit}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-slate-700">
                    <span>車長：{entry.vehicle.commander || '待補'}</span>
                    {entry.vehicle.commanderPhone && (
                      <a
                        href={`tel:${entry.vehicle.commanderPhone.replace(/[^\d+]/g, '')}`}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 font-mono text-white"
                      >
                        <Phone className="h-3 w-3" aria-hidden="true" />
                        {entry.vehicle.commanderPhone}
                      </a>
                    )}
                    <span>駕駛：{entry.vehicle.driver || '待補'}</span>
                    {entry.vehicle.driverPhone && (
                      <a
                        href={`tel:${entry.vehicle.driverPhone.replace(/[^\d+]/g, '')}`}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 font-mono text-white"
                      >
                        <Phone className="h-3 w-3" aria-hidden="true" />
                        {entry.vehicle.driverPhone}
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 專屬檢視面板 2：📦 本連應帶工具／資料／公差懶人包 */}
      {filterMode === 'lazy_pack' && (
        <section className="space-y-3 rounded-2xl border border-orange-200 bg-orange-50/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-base font-extrabold text-orange-950">
              <Package className="h-5 w-5 text-orange-600" aria-hidden="true" />
              <span>📦 各連值星專屬：應帶工具／資料／公差懶人包</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {COMPANY_UNITS.map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setLazyPackUnit(u)}
                  className={`min-h-[44px] rounded-xl px-3 py-1.5 text-xs font-bold ${
                    lazyPackUnit === u
                      ? 'bg-orange-600 text-white shadow-sm'
                      : 'bg-white text-slate-700 ring-1 ring-orange-200'
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>

          <pre className="whitespace-pre-wrap rounded-xl border border-orange-200 bg-white p-3.5 font-sans text-xs leading-relaxed text-slate-800 sm:text-sm">
            {unitLazyPackSummary.text}
          </pre>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(unitLazyPackSummary.text);
                setCopiedPack(true);
                setTimeout(() => setCopiedPack(false), 2000);
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-orange-700"
            >
              {copiedPack ? (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span>已複製 {lazyPackUnit} 懶人包</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>📋 一鍵複製 {lazyPackUnit} 勤務懶人包</span>
                </>
              )}
            </button>
          </div>
        </section>
      )}

      {/* 行程圖卡清單 */}
      <section aria-label="當日工管表行程清單" className="space-y-3">
        {filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-12 text-center">
            <p className="text-sm font-bold text-slate-600">
              此日期或篩選條件下尚無已核定行程
            </p>
            <p className="mt-1 text-xs text-slate-400">
              可切換上方日期，或前往「綜整專區」一鍵套用平日／假日積木包
            </p>
          </div>
        ) : (
          filteredItems.map((item) => (
            <ScheduleCard
              key={item.id}
              item={item}
              mode="board"
              includePhoneInCopy={includePhone}
              onSaveAsSnippet={handleSaveCardAsSnippet}
            />
          ))
        )}
      </section>

      {/* 底部全日工管表匯出與複製工具卡 */}
      <section className="rounded-2xl border border-slate-200 bg-slate-900 p-4 text-white shadow-elevated">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={includePhone}
                onChange={(e) => setIncludePhone(e.target.checked)}
                className="h-4 w-4 accent-emerald-500"
              />
              <span>📞 輸出包含聯絡電話</span>
            </label>

            <div className="inline-flex rounded-xl bg-slate-800 p-1">
              <button
                type="button"
                onClick={() => setExportStyle('detailed')}
                className={`min-h-[38px] rounded-lg px-2.5 text-xs font-bold ${
                  exportStyle === 'detailed' ? 'bg-emerald-600 text-white' : 'text-slate-300'
                }`}
              >
                標準詳細版
              </button>
              <button
                type="button"
                onClick={() => setExportStyle('classic')}
                className={`min-h-[38px] rounded-lg px-2.5 text-xs font-bold ${
                  exportStyle === 'classic' ? 'bg-emerald-600 text-white' : 'text-slate-300'
                }`}
              >
                傳統精簡版
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCopyFullSchedule}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-extrabold text-slate-950 shadow-sm transition hover:bg-emerald-400"
          >
            {copiedFull ? (
              <>
                <Check className="h-5 w-5" aria-hidden="true" />
                <span>已複製整日 LINE 工管表！</span>
              </>
            ) : (
              <>
                <Copy className="h-5 w-5" aria-hidden="true" />
                <span>📋 一鍵複製全日工管表 ({approvedEnabledItems.length} 項)</span>
              </>
            )}
          </button>
        </div>
      </section>
    </div>
  );
};
