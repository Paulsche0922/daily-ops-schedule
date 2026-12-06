import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, FileSpreadsheet, Sparkles, Wand2 } from 'lucide-react';
import { createEmptyManpower } from '../data/defaultSeeds';
import type {
  DailyScheduleDoc,
  EarlyTimeSuggestion,
  ParsedLineSchedule,
  ScheduleItem,
  ScheduleStatus,
} from '../types/schedule';
import {
  parseLineScheduleText,
  replaceTypoAcrossItems,
  sortScheduleItems,
} from '../utils/lineParser';
import { ModalDialog } from './ModalDialog';

interface LineImportModalProps {
  open: boolean;
  targetDate: string;
  onClose: () => void;
  onConfirmImport: (payload: {
    targetDate: string;
    status?: ScheduleStatus;
    dutyRoster?: Partial<DailyScheduleDoc['dutyRoster']>;
    commandPostRoster?: Partial<DailyScheduleDoc['commandPostRoster']>;
    items: ScheduleItem[];
    mode: 'append' | 'replace';
  }) => Promise<void>;
}

const SAMPLE_LONG_LINE_TEXT = `12/7（一）工管表（已核定）
⏰0600 部隊起床
🍚0630-0650 部隊用餐➡️D餐廳
🔰0640-1130 成功彈庫繳彈勤務➡️南埔營區➡️成功彈庫
⚠️營部連備車，0550營前就位完畢
(emoji)帶到械彈清點簿、派車單及車歷簿
成功彈庫（繳實彈）
🚛軍3-24188（彈藥車）｜車長：中士趙緯襦｜駕駛：上兵王志明
◾️0750-0820
➡️醫護所辦公室
⚠️各連轉診官兵攜健保卡集合
🟥0830-1100 伙食採買勤務➡️南埔營區➡️南美崙餐廳
車號：軍3-24142 採買車
車長：上士陳智駿
駕駛：中士趙瑋襦
🍚1130-1320 用餐暨午休➡️D餐廳、各連營舍
1130-1150營部連、砲一連
1150-1210砲二連、砲三連
▪️1030-1040
⚠️值星連派遣人員檢整吸菸區
🔴1700-1710 安全士官及彈藥庫夜哨勤前教育➡️值日室
彈藥庫夜哨人員
22-24一兵游泓哲
24-02上兵林家豪
02-04一兵陳冠宇
04-06下士張家銘
🌙2130 部隊就寢，燈火管制
🌟留職編組
留守主官：副營長
值日官：劉依婷上尉
🌟防衛部戰情中心
留守主官：參謀長
戰情中心高勤官：法務組長
指管長：砲兵組長`;

export const LineImportModal: React.FC<LineImportModalProps> = ({
  open,
  targetDate,
  onClose,
  onConfirmImport,
}) => {
  const [rawText, setRawText] = useState('');
  const [parsed, setParsed] = useState<ParsedLineSchedule | null>(null);
  const [importMode, setImportMode] = useState<'replace' | 'append'>('replace');
  const [useDetectedDate, setUseDetectedDate] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleRunParse = (textToParse = rawText) => {
    if (!textToParse.trim()) return;
    const result = parseLineScheduleText(textToParse, targetDate);
    setParsed(result);
    setUseDetectedDate(false);
  };

  const handleLoadSample = () => {
    setRawText(SAMPLE_LONG_LINE_TEXT);
    handleRunParse(SAMPLE_LONG_LINE_TEXT);
  };

  const handleApplyEarlyTime = (sug: EarlyTimeSuggestion) => {
    if (!parsed || sug.applied) return;

    const now = Date.now();
    const updatedItems = parsed.items.map((it) => {
      if (it.id !== sug.itemTempId) return it;
      return {
        ...it,
        preTimes: [
          ...it.preTimes,
          {
            id: `pt-auto-${now}`,
            timeStr: sug.detectedTime,
            freeText: sug.rawLine,
          },
        ],
      };
    });

    const reminderCard: ScheduleItem = {
      id: `imp-early-card-${now}-${Math.random().toString(36).slice(2, 6)}`,
      date: useDetectedDate && parsed.detectedDate ? parsed.detectedDate : targetDate,
      reviewStatus: 'approved',
      isEnabled: true,
      isRoutineBase: false,
      source: 'line_import',
      categoryIcon: '⏰',
      startTime: sug.detectedTime,
      endTime: '',
      isTBD: false,
      sortOrder: 0,
      title: `【前置備車／就位提醒】${sug.rawLine}`,
      routeMode: 'venue',
      locations: [],
      preTimes: [],
      vips: [],
      manpower: createEmptyManpower(),
      guardShifts: [],
      vehicleGroups: [],
      documents: [],
      tools: [],
      uniforms: [],
      extraNotes: [{ icon: '🖍', text: `連動主行程：${sug.itemStartTime} ${sug.itemTitle}` }],
      attachmentImages: [],
      createdAt: now,
      updatedAt: now,
    };

    setParsed({
      ...parsed,
      items: sortScheduleItems([...updatedItems, reminderCard]),
      earlyTimeSuggestions: parsed.earlyTimeSuggestions.map((s) =>
        s.id === sug.id ? { ...s, applied: true } : s
      ),
    });
  };

  const handleFixTypo = (typoId: string, fromName: string, toName: string) => {
    if (!parsed) return;
    const fixedItems = replaceTypoAcrossItems(parsed.items, fromName, toName);
    setParsed({
      ...parsed,
      items: fixedItems,
      typoSuggestions: parsed.typoSuggestions.filter((t) => t.id !== typoId),
    });
  };

  const handleInlineTitleChange = (itemId: string, newTitle: string) => {
    if (!parsed) return;
    setParsed({
      ...parsed,
      items: parsed.items.map((it) => (it.id === itemId ? { ...it, title: newTitle } : it)),
    });
  };

  const handleConfirm = async () => {
    if (!parsed || parsed.items.length === 0) return;
    setSubmitting(true);
    try {
      const effectiveDate =
        useDetectedDate && parsed.detectedDate ? parsed.detectedDate : targetDate;
      const finalItems = parsed.items.map((it) => ({
        ...it,
        date: effectiveDate,
      }));
      await onConfirmImport({
        targetDate: effectiveDate,
        status: parsed.detectedStatus,
        dutyRoster: parsed.dutyRoster,
        commandPostRoster: parsed.commandPostRoster,
        items: finalItems,
        mode: importMode,
      });
      setRawText('');
      setParsed(null);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="📥 LINE 超長純文字智慧解析與診斷引擎"
      subtitle="支援 100~300 行無空行工管表拆卡、壞符號 (emoji) 修復、漏標題補救、隱藏提早時間與同名筆誤偵測"
      maxWidthClass="w-full max-w-4xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 font-semibold text-slate-800">
              <input
                type="radio"
                name="lineImportMode"
                checked={importMode === 'replace'}
                onChange={() => setImportMode('replace')}
                className="h-4 w-4 accent-emerald-600"
              />
              <span>覆寫該日全部行程</span>
            </label>
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 font-semibold text-slate-800">
              <input
                type="radio"
                name="lineImportMode"
                checked={importMode === 'append'}
                onChange={() => setImportMode('append')}
                className="h-4 w-4 accent-emerald-600"
              />
              <span>附加合併至現有行程</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!parsed || parsed.items.length === 0 || submitting}
              onClick={handleConfirm}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-40"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>
                確認匯入 {parsed ? `${parsed.items.length} 筆卡片` : ''}
              </span>
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* 原始文字輸入區 */}
        <div>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="line-raw-textarea" className="text-sm font-bold text-slate-800">
              貼上前手或友軍傳來的整份 LINE 工管表純文字：
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleLoadSample}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-900 hover:bg-indigo-100"
              >
                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                載入測試範例長文（含筆誤／漏標題／夜哨）
              </button>
              <button
                type="button"
                onClick={() => handleRunParse()}
                disabled={!rawText.trim()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                <Wand2 className="h-4 w-4" aria-hidden="true" />
                立即智慧解析
              </button>
            </div>
          </div>

          <textarea
            id="line-raw-textarea"
            rows={6}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="請直接貼上 LINE 工管表全文（無論有無空行、包含 22-24 夜哨或文末留職編組皆可自動識別）..."
            className="w-full rounded-2xl border border-slate-300 bg-slate-50 p-3 font-mono text-sm leading-relaxed text-slate-900 focus:bg-white"
          />
        </div>

        {/* 解析診斷與預覽面板 */}
        {parsed && (
          <div className="space-y-3">
            {/* 日期與留職識別摘要 */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs text-emerald-950 sm:text-sm">
              <div className="space-y-0.5">
                <div className="font-bold">
                  <Sparkles className="mr-1 inline h-4 w-4 text-emerald-600" aria-hidden="true" />
                  成功拆解並按時間軸重排 {parsed.items.length} 張獨立行程卡！
                </div>
                {(parsed.dutyRoster || parsed.commandPostRoster) && (
                  <div className="text-xs text-emerald-800">
                    已自動分離文末名單：留守主官「{parsed.dutyRoster?.unitCommander || '-'}」、值日官「
                    {parsed.dutyRoster?.dutyOfficer || '-'}」、戰情高勤「
                    {parsed.commandPostRoster?.seniorOfficer || '-'}」
                  </div>
                )}
              </div>

              {parsed.detectedDate && parsed.detectedDate !== targetDate && (
                <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-slate-800 ring-1 ring-emerald-300">
                  <input
                    type="checkbox"
                    checked={useDetectedDate}
                    onChange={(e) => setUseDetectedDate(e.target.checked)}
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span>
                    切換匯入至標題日期 {parsed.detectedDate}（不勾選則匯入當前頁籤 {targetDate}）
                  </span>
                </label>
              )}
            </div>

            {/* 同日近似人名筆誤偵測 */}
            {parsed.typoSuggestions.length > 0 && (
              <div className="space-y-2 rounded-2xl border border-red-200 bg-red-50 p-3.5">
                <div className="flex items-center gap-1.5 text-sm font-bold text-red-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                  偵測到疑似同名筆誤（同階級且僅差 1 字）：
                </div>
                {parsed.typoSuggestions.map((t) => (
                  <div
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-2.5 text-xs ring-1 ring-red-200 sm:text-sm"
                  >
                    <span className="font-semibold text-slate-800">
                      發現「<strong>{t.variantA}</strong>」（{t.countA} 次）與「
                      <strong>{t.variantB}</strong>」（{t.countB} 次）
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleFixTypo(t.id, t.variantB, t.variantA)}
                        className="min-h-[44px] rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
                      >
                        統一改為「{t.variantA}」
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFixTypo(t.id, t.variantA, t.variantB)}
                        className="min-h-[44px] rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
                      >
                        統一改為「{t.variantB}」
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 內文隱藏提早時間警示 */}
            {parsed.earlyTimeSuggestions.length > 0 && (
              <div className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3.5">
                <div className="flex items-center gap-1.5 text-sm font-bold text-amber-950">
                  <Clock className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                  偵測到內文隱藏提早時間（早於主行程開始時間）：
                </div>
                {parsed.earlyTimeSuggestions.map((sug) => (
                  <div
                    key={sug.id}
                    className="flex flex-col justify-between gap-2 rounded-xl bg-white p-2.5 text-xs ring-1 ring-amber-200 sm:flex-row sm:items-center sm:text-sm"
                  >
                    <div>
                      <div className="font-bold text-slate-900">
                        {sug.itemStartTime}「{sug.itemTitle}」內含提早時間{' '}
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-amber-900">
                          {sug.detectedTime}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600">原文：{sug.rawLine}</div>
                    </div>

                    {sug.applied ? (
                      <span className="inline-flex min-h-[44px] items-center rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700">
                        ✅ 已轉為前置提醒並新增 {sug.detectedTime} 提醒卡
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleApplyEarlyTime(sug)}
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-amber-700"
                      >
                        ⚡ 一鍵轉為 ⏰{sug.detectedTime} 前置提醒並同步新增備車提醒卡
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* 拆解後卡片清單預覽（支援直接修正補救標題） */}
            <div className="space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                解析預覽與標題微調（已自動依時間由早到晚、同起點短行程優先排序）
              </h2>
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {parsed.items.map((it, idx) => (
                  <div
                    key={it.id}
                    className={`rounded-xl border p-2.5 text-xs sm:text-sm ${
                      it.diagnosticWarnings?.length
                        ? 'border-amber-300 bg-amber-50/50'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">
                        #{idx + 1} {it.categoryIcon} {it.startTime}
                        {it.endTime ? `-${it.endTime}` : ''}
                      </span>
                      <input
                        type="text"
                        aria-label={`第 ${idx + 1} 筆行程標題`}
                        value={it.title}
                        onChange={(e) => handleInlineTitleChange(it.id, e.target.value)}
                        className="min-h-[44px] min-w-[200px] flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-sm font-bold text-slate-900"
                      />
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-slate-600">
                      {it.locations.length > 0 && (
                        <span>📍 {it.locations.join(it.routeMode === 'route' ? ' ➡️ ' : '、')}</span>
                      )}
                      {it.documents.length > 0 && <span>📄 {it.documents.join('、')}</span>}
                      {it.vehicleGroups.some((g) => g.vehicles.length > 0) && (
                        <span>
                          🚗{' '}
                          {it.vehicleGroups
                            .flatMap((g) =>
                              g.vehicles.map((v) => `${v.plate}(${v.commander || '無車長'}/${v.driver || '無駕駛'})`)
                            )
                            .join('；')}
                        </span>
                      )}
                      {it.guardShifts.length > 0 && (
                        <span>
                          🔰 夜哨班次：{it.guardShifts.reduce((acc, g) => acc + g.slots.length, 0)} 班
                        </span>
                      )}
                    </div>
                    {it.diagnosticWarnings?.map((w, wIdx) => (
                      <div key={wIdx} className="mt-1 text-xs font-bold text-amber-800">
                        💡 {w}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </ModalDialog>
  );
};
