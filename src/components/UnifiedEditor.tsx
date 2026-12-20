import { TimeChoices } from './TimeChoices';
import { DatePickerField } from './DatePickerField';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { AlertTriangle, ArrowRight, Calendar, Check, ChevronDown, ChevronUp, Copy, Phone, Plus, Trash2, Undo2, X } from 'lucide-react';
import { copyText } from '../utils/clipboard';
import {
  getAllPlaces,
  getAreas,
  getCarryCatalog,
  getPersonalDictionary,
  getSpots,
  importCarry,
  importGroups,
  importPeople,
  importPlaces,
  importVehicles,
  isKnownPlace,
  placeText,
  quickList,
  splitPlace,
  subscribePersonalDictionary,
  touchQuick,
  upsertSavedItem,
  vehicleIconFor,
} from '../services/personalDictService';
import { fetchDailyScheduleDoc, fetchDailyScheduleItems } from '../services/storageService';
import type { ItemKind, PersonalDictionary, QuickKey, SavedItemTemplate, ScheduleItem, VehicleEntry, VehicleStatus } from '../types/schedule';
import { checkCandidateConflicts, normalizePersonKey } from '../utils/conflictEngine';
import { formatSingleItemToLine, getSmartLocationLabels, stripDuplicateLeadingTime } from '../utils/lineFormatter';
import { formatCarry, looksLikeGroupEntry, normalizePlate, splitCarry } from '../utils/dictPaste';
import {
  clearTimeConfirmWarnings,
  hasAnyVehicleData,
  isTimeUnconfirmed,
  isValidHhmm,
  KIND_META,
  normalizeForEdit,
  normalizeUndeterminedTimeLabel,
  parseTimeInput,
  splitMulti,
  toUnified,
  vehicleStatusOf,
} from '../utils/unified';
import { ModalDialog } from './ModalDialog';

// ───────────────────────── 共用樣式 ─────────────────────────
const inputCls =
  'min-h-[48px] w-full min-w-0 max-w-full box-border rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-600';
const addBtnCls =
  'inline-flex min-h-[48px] shrink-0 items-center gap-1 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white hover:bg-slate-800';
const subLabelCls = 'mb-1 block text-xs font-bold text-slate-600';

/** 起訖時間 → 分鐘數（皆須為合法 0000～2359 且結束晚於開始，否則回傳 undefined） */
function spanMinutes(start: string, end: string): number | undefined {
  if (!isValidHhmm(start) || !isValidHhmm(end)) return undefined;
  const s = Number(start.slice(0, 2)) * 60 + Number(start.slice(2));
  const e = Number(end.slice(0, 2)) * 60 + Number(end.slice(2));
  return e > s ? e - s : undefined;
}

type Opt = { value: string; label?: string };
const MANUAL = '__manual__';
const PLATE_TBD = '__plate_tbd__';

/** 車型 → 圖示：名稱含「大／卡／貨／噸」或 🚛 用 🚛，其餘 🚗 */
export function vehicleIconForType(type?: string): '🚗' | '🚛' {
  return vehicleIconFor(type);
}

/** 「還沒在常用儲存，要存起來嗎？」 */
const SavePrompt: React.FC<{
  text: string;
  onSave: () => void;
  onSkip: () => void;
  saveLabel?: string;
  saveDisabled?: boolean;
  note?: string;
}> = ({ text, onSave, onSkip, saveLabel = '💾 存到常用', saveDisabled, note }) => (
  <div role="status" className="space-y-1.5 rounded-xl bg-sky-50 px-3 py-2 ring-1 ring-sky-300">
    <p className="text-sm font-bold text-sky-950">{text}</p>
    {note && <p className="text-xs font-bold text-amber-800">{note}</p>}
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        onClick={onSave}
        disabled={saveDisabled}
        className="min-h-[44px] rounded-xl bg-sky-700 px-4 text-sm font-extrabold text-white hover:bg-sky-800 disabled:opacity-50"
      >
        {saveLabel}
      </button>
      <button
        type="button"
        onClick={onSkip}
        className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700"
      >
        這次就好
      </button>
    </div>
  </div>
);

/** ⚡ 快選按鈕列（最多 15 個，最近用過的排前面） */
const QuickChips: React.FC<{
  label: string;
  options: Opt[];
  selected?: string[];
  exclude?: string[];
  onPick: (v: string) => void;
}> = ({ label, options, selected = [], exclude = [], onPick }) => {
  const ex = new Set(exclude.map((x) => x.trim()).filter(Boolean));
  const list = options.filter((o) => o.value && !ex.has(o.value));
  if (list.length === 0) return null;
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {list.map((o) => {
        const on = selected.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(o.value)}
            className={`min-h-[44px] rounded-xl px-3 text-sm font-bold ring-1 transition ${
              on
                ? 'bg-emerald-600 text-white ring-emerald-700'
                : 'bg-white text-slate-800 ring-slate-300 hover:bg-emerald-50 hover:ring-emerald-400'
            }`}
          >
            {on ? '✓ ' : ''}
            {o.label || o.value}
          </button>
        );
      })}
    </div>
  );
};

/**
 * 快選欄位：快選名單（最多 15 格）＋「輸入＋加入」列。
 * - 點快選直接選中（再點一次取消）；若已選項目不在目前展開的快選裡，顯示已選標籤方便取消。
 * - 輸入新值按「＋ 加入」（或按 Enter／離開欄位）就套用，若還沒在常用儲存會詢問要不要存起來。
 * - ask：先詢問是否要用常用名單選填，點「開啟快選」立刻展開快選單（車長、駕駛、集合點、前往地點）。
 */
const QuickField: React.FC<{
  id: string;
  value: string;
  onChange: (v: string) => void;
  chips: Opt[];
  isKnown: (v: string) => boolean;
  onSave?: (v: string) => void;
  saveWhat: string;
  ask?: boolean;
  askQuestion?: string;
  exclude?: string[];
  placeholder?: string;
  invalid?: boolean;
  describedBy?: string;
  emptyHint?: string;
  mono?: boolean;
}> = ({
  id,
  value,
  onChange,
  chips,
  isKnown,
  onSave,
  saveWhat,
  ask = false,
  askQuestion,
  exclude = [],
  placeholder,
  invalid,
  describedBy,
  emptyHint,
  mono,
}) => {
  const [open, setOpen] = useState(!ask);
  const [typing, setTyping] = useState(false);
  const [pending, setPending] = useState('');
  const [skipped, setSkipped] = useState<string[]>([]);
  const v = value.trim();
  const ex = new Set(exclude.map((x) => x.trim()).filter(Boolean));
  const visibleChips = chips.filter((o) => o.value && !ex.has(o.value));
  const inOpenChips = open && visibleChips.some((o) => o.value === v);
  const showSelectedPill = !typing && v !== '' && !inOpenChips;
  const showPrompt = Boolean(onSave && pending && pending === v && !isKnown(v));

  const commit = () => {
    const clean = value.trim();
    if (clean !== value) onChange(clean);
    setTyping(false);
    if (clean && onSave && !isKnown(clean) && !skipped.includes(clean)) {
      setPending(clean);
    }
  };

  return (
    <div className="space-y-2">
      {ask && visibleChips.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sky-50 px-3 py-1.5 ring-1 ring-sky-200">
          <span className="text-xs font-bold text-sky-950">
            {askQuestion || `要用常用${saveWhat === '地點' ? '地點' : '名單'}選填嗎？`}
          </span>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-sky-700 px-3 text-xs font-extrabold text-white hover:bg-sky-800"
          >
            {open ? '收起快選' : '開啟快選'}
          </button>
        </div>
      )}

      {open && visibleChips.length > 0 && (
        <QuickChips
          label={`${saveWhat}快選`}
          options={visibleChips}
          selected={v ? [v] : []}
          onPick={(x) => {
            onChange(x === v ? '' : x);
            setTyping(false);
            setPending('');
          }}
        />
      )}

      {showSelectedPill && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-emerald-50 py-1 pl-3 pr-1 text-sm font-bold text-emerald-950 ring-1 ring-emerald-300">
            ✓ {v}
            <button
              type="button"
              onClick={() => {
                onChange('');
                setPending('');
              }}
              aria-label={`清除 ${v}`}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-emerald-800 hover:bg-emerald-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </span>
        </div>
      )}

      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          value={typing ? value : ''}
          onChange={(e) => {
            setTyping(true);
            onChange(e.target.value);
          }}
          onBlur={() => {
            if (typing) commit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isImeComposing(e)) {
              e.preventDefault();
              commit();
            }
          }}
          autoComplete="off"
          enterKeyHint="done"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          placeholder={v && !typing ? `目前：${v}（要改可直接輸入或點快選）` : placeholder}
          className={`${inputCls} ${mono ? 'font-mono' : ''}`}
        />
        <button
          type="button"
          onMouseDown={(e) => {
            if (typing && v) e.preventDefault();
          }}
          onClick={() => {
            if (typing && v) commit();
            else if (!v) document.getElementById(id)?.focus();
          }}
          className={addBtnCls}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          加入
        </button>
      </div>
      {visibleChips.length === 0 && emptyHint && <p className="text-xs text-slate-500">{emptyHint}</p>}
      {showPrompt && onSave && (
        <SavePrompt
          text={`「${v}」還沒在常用儲存，要存到常用${saveWhat}嗎？`}
          onSave={() => {
            onSave(v);
            setPending('');
          }}
          onSkip={() => {
            setSkipped((s) => [...s, v]);
            setPending('');
          }}
        />
      )}
    </div>
  );
};

function isImeComposing(e: React.KeyboardEvent): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

// ───────────────────────── 車輛工具 ─────────────────────────
export function getVehicles(item: ScheduleItem): VehicleEntry[] {
  return (item.vehicleGroups || []).flatMap((g) => g.vehicles || []);
}

function withVehicles(item: ScheduleItem, list: VehicleEntry[]): ScheduleItem {
  return {
    ...item,
    vehicleGroups: list.length
      ? [{ id: item.vehicleGroups?.[0]?.id || 'vg-main', groupTitle: '', displayStyle: 'inline', vehicles: list }]
      : [],
  };
}

function blankVehicle(partial: Partial<VehicleEntry> = {}): VehicleEntry {
  return {
    id: `veh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    icon: '🚗',
    plate: '',
    purpose: '',
    custodianUnit: '',
    operatingUnit: '',
    commander: '',
    driver: '',
    ...partial,
  };
}

function hasDupCrew(v: VehicleEntry): boolean {
  const a = normalizePersonKey(v.commander || '');
  const b = normalizePersonKey(v.driver || '');
  return Boolean(a && b && a === b);
}

function initialStartRawOf(v: ScheduleItem): string {
  if (!v.isTBD && isValidHhmm(v.startTime)) return v.startTime;
  if (v.customTimeLabel?.trim()) return normalizeUndeterminedTimeLabel(v.customTimeLabel);
  if (isTimeUnconfirmed(v)) return normalizeUndeterminedTimeLabel(toUnified(v).timeLabel);
  return '';
}

function initialEndRawOf(v: ScheduleItem): string {
  if (isValidHhmm(v.endTime)) return v.endTime;
  if (v.customEndTimeLabel?.trim()) return normalizeUndeterminedTimeLabel(v.customEndTimeLabel);
  return '';
}

/** 送出前整理為最終統一格式（直接上表，不設審核；時間待定與車輛資料暫定亦可直接上表） */
export function finalizeItem(v: ScheduleItem): ScheduleItem {
  const kind: ItemKind = v.kind ?? 'task';
  const host = v.host?.rankName?.trim() || '';
  const vehicleStatus: VehicleStatus = vehicleStatusOf(v);
  const needVehicle = vehicleStatus !== 'none';
  const vehicles = needVehicle
    ? getVehicles(v)
        .map((x) => ({
          ...x,
          plate: vehicleStatus === 'plate_tbd' ? '' : x.plate.trim().toUpperCase(),
          custodianUnit: x.custodianUnit.trim(),
          commander: x.commander.trim(),
          driver: x.driver.trim(),
          assemblyPoint: (x.assemblyPoint || '').trim() || undefined,
          destination: (x.destination || '').trim() || undefined,
          vehicleType: (x.vehicleType || '').trim() || undefined,
          operatingUnit: (x.operatingUnit || x.custodianUnit).trim(),
          note: (x.note || '').trim() || undefined,
        }))
        .filter((x) =>
          vehicleStatus === 'pending' || vehicleStatus === 'plate_tbd'
            ? hasAnyVehicleData(x)
            : Boolean(x.plate)
        )
    : [];
  const icon =
    kind === 'meeting'
      ? '📌'
      : v.categoryIcon === '📌' || v.categoryIcon === '▪️'
        ? '📋'
        : v.categoryIcon || '📋';
  const convenorName = v.convenor?.rankName?.trim() || '';

  const rawStartCandidate = v.isTBD ? v.customTimeLabel || '' : v.startTime || v.customTimeLabel || '';
  const rawEndCandidate = v.endTime || v.customEndTimeLabel || '';
  const parsedS = parseTimeInput(rawStartCandidate);
  const parsedE = parseTimeInput(rawEndCandidate);

  const resolvedStart = parsedS.status === 'valid' ? parsedS.hhmm : '';
  const resolvedCustomTimeLabel =
    parsedS.status === 'tbd'
      ? parsedS.label
      : !resolvedStart && v.customTimeLabel?.trim()
        ? normalizeUndeterminedTimeLabel(v.customTimeLabel)
        : undefined;

  const rawResolvedEnd = parsedE.status === 'valid' ? parsedE.hhmm : '';
  // 一欄清空不影響另一欄：若只填結束（開始已清空），完整保留結束時間；若兩欄皆有填，結束須晚於開始
  const resolvedEnd =
    resolvedStart && rawResolvedEnd
      ? spanMinutes(resolvedStart, rawResolvedEnd)
        ? rawResolvedEnd
        : ''
      : rawResolvedEnd;
  const resolvedCustomEndTimeLabel =
    !resolvedEnd && resolvedStart
      ? parsedE.status === 'tbd'
        ? parsedE.label
        : v.customEndTimeLabel?.trim()
          ? normalizeUndeterminedTimeLabel(v.customEndTimeLabel)
          : undefined
      : undefined;

  const resolvedIsTBD = !resolvedStart;
  const resolvedDuration =
    resolvedStart && resolvedEnd ? spanMinutes(resolvedStart, resolvedEnd) : undefined;
  const cleanedTitle =
    stripDuplicateLeadingTime(v.title, resolvedStart, resolvedEnd) || v.title.trim();

  const resolvedWarnings =
    resolvedStart || resolvedEnd || parsedS.status === 'tbd'
      ? clearTimeConfirmWarnings(v.diagnosticWarnings)
      : v.diagnosticWarnings;

  return {
    ...withVehicles(v, vehicles),
    needVehicle,
    vehicleStatus,
    kind,
    categoryIcon: icon,
    title: cleanedTitle,
    startTime: resolvedStart,
    endTime: resolvedEnd,
    customTimeLabel: resolvedCustomTimeLabel,
    customEndTimeLabel: resolvedCustomEndTimeLabel,
    isTBD: resolvedIsTBD,
    durationMinutes: resolvedDuration,
    host: host ? { ...v.host, rankName: host } : undefined,
    convenor: convenorName ? { ...v.convenor, rankName: convenorName } : undefined,
    vips: host ? [host] : [],
    attendees: v.attendees ?? [],
    carryItems: v.carryItems ?? [],
    documents: [],
    tools: [],
    uniforms: [],
    // 備註：新欄位取代舊的前置報到／律定事項（編輯時已轉入備註欄）
    remark: (v.remark || '').replace(/\s+$/, ''),
    preTimes: typeof v.remark === 'string' ? [] : v.preTimes,
    extraNotes: typeof v.remark === 'string' ? [] : v.extraNotes,
    diagnosticWarnings: resolvedWarnings,
    reviewStatus: 'approved',
    isEnabled: true,
    updatedAt: Date.now(),
  };
}

export function buildSavedTemplate(item: ScheduleItem): SavedItemTemplate {
  const f = finalizeItem(item);
  return {
    id: `saved-${Date.now()}`,
    name: f.title || '未命名行程',
    createdAt: Date.now(),
    item: {
      kind: f.kind,
      categoryIcon: f.categoryIcon,
      title: f.title,
      startTime: f.startTime,
      endTime: f.endTime,
      customTimeLabel: f.customTimeLabel,
      customEndTimeLabel: f.customEndTimeLabel,
      isTBD: f.isTBD,
      durationMinutes: f.durationMinutes,
      routeMode: f.routeMode,
      locations: f.locations,
      host: f.host,
      convenor: f.convenor,
      attendees: f.attendees,
      carryItems: f.carryItems,
      needVehicle: f.needVehicle,
      vehicleStatus: f.vehicleStatus,
      vehicleGroups: f.vehicleGroups,
      remark: f.remark,
      diagnosticWarnings: f.diagnosticWarnings,
    },
  };
}

// ───────────────────────── 小元件 ─────────────────────────
const FieldCard: React.FC<{
  num?: number;
  label: string;
  htmlFor?: string;
  hint?: string;
  children: React.ReactNode;
}> = ({ num, label, htmlFor, hint, children }) => (
  <section className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
    <div className="flex items-center gap-2">
      {num !== undefined && (
        <span
          aria-hidden="true"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 font-mono text-sm font-bold text-white"
        >
          {num}
        </span>
      )}
      {htmlFor ? (
        <label htmlFor={htmlFor} className="text-base font-extrabold text-slate-900">
          {label}
        </label>
      ) : (
        <h3 className="text-base font-extrabold text-slate-900">{label}</h3>
      )}
    </div>
    {hint && <p className="text-xs text-slate-500">{hint}</p>}
    {children}
  </section>
);

const TagList: React.FC<{
  values: string[];
  labels?: string[];
  ordered?: boolean;
  onRemove: (idx: number) => void;
}> = ({ values, labels, ordered, onRemove }) => {
  if (values.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {values.map((v, idx) => (
        <li
          key={`${v}-${idx}`}
          className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-emerald-50 py-1 pl-3 pr-1 text-sm font-semibold text-emerald-950 ring-1 ring-emerald-200"
        >
          {ordered && <span className="font-mono text-xs text-emerald-700">{idx + 1}.</span>}
          <span>{labels?.[idx] ?? v}</span>
          <button
            type="button"
            onClick={() => onRemove(idx)}
            aria-label={`移除 ${v}`}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-emerald-800 hover:bg-emerald-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
};


/** 多人欄位（與會人員）：可選「團體／公差」或「個人名單」快選，或直接輸入加入；新項目自動判斷存到哪一區 */
const TagInput: React.FC<{
  id: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  groupChips: Opt[];
  personChips: Opt[];
  isKnown: (v: string) => boolean;
  onSavePeople: (names: string[]) => void;
  onSaveGroups: (names: string[]) => void;
  onDraftTextChange?: (raw: string) => void;
}> = ({
  id,
  values,
  onChange,
  placeholder,
  groupChips,
  personChips,
  isKnown,
  onSavePeople,
  onSaveGroups,
  onDraftTextChange,
}) => {
  const [text, setText] = useState('');
  const [pending, setPending] = useState<string[]>([]);
  const updateText = (next: string) => {
    setText(next);
    onDraftTextChange?.(next);
  };
  const add = (raw = text) => {
    const parts = splitMulti(raw);
    if (parts.length === 0) return;
    onChange(Array.from(new Set([...values, ...parts])));
    updateText('');
    const unknown = parts.filter((p) => !isKnown(p));
    if (unknown.length) setPending((prev) => Array.from(new Set([...prev, ...unknown])));
  };
  const toggle = (v: string) => onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v]);
  const dropPending = (list: string[]) => setPending((prev) => prev.filter((x) => !list.includes(x)));

  const stillPending = pending.filter((p) => values.includes(p) && !isKnown(p));
  const pendingGroups = stillPending.filter(looksLikeGroupEntry);
  const pendingPeople = stillPending.filter((x) => !looksLikeGroupEntry(x));

  return (
    <div className="space-y-2.5">
      {groupChips.length > 0 && (
        <div className="space-y-1">
          <span className={subLabelCls}>👥 團體／公差快選（只出現在與會人員）</span>
          <QuickChips label="團體／公差快選" options={groupChips} selected={values} onPick={toggle} />
        </div>
      )}
      {personChips.length > 0 && (
        <div className="space-y-1">
          <span className={subLabelCls}>👤 個人快選</span>
          <QuickChips label="與會人員個人快選" options={personChips} selected={values} onPick={toggle} />
        </div>
      )}
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          value={text}
          onChange={(e) => updateText(e.target.value)}
          onBlur={() => add()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isImeComposing(e)) {
              e.preventDefault();
              add();
            }
          }}
          enterKeyHint="done"
          autoComplete="off"
          placeholder={placeholder}
          className={inputCls}
        />
        <button type="button" onClick={() => add()} className={addBtnCls}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          加入
        </button>
      </div>
      <TagList values={values} onRemove={(i) => onChange(values.filter((_, idx) => idx !== i))} />

      {pendingGroups.length > 0 && (
        <SavePrompt
          text={`「${pendingGroups.join('、')}」還沒在常用儲存，要存到「團體／公差」嗎？（只列與會人員，不會出現在長官／承辦人）`}
          saveLabel="💾 存到團體／公差"
          onSave={() => {
            onSaveGroups(pendingGroups);
            dropPending(pendingGroups);
          }}
          onSkip={() => dropPending(pendingGroups)}
        />
      )}

      {pendingPeople.length > 0 && (
        <div role="status" className="space-y-1.5 rounded-xl bg-sky-50 px-3 py-2 ring-1 ring-sky-300">
          <p className="text-sm font-bold text-sky-950">「{pendingPeople.join('、')}」還沒在常用儲存，要存到哪一區？</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                onSavePeople(pendingPeople);
                dropPending(pendingPeople);
              }}
              className="min-h-[44px] rounded-xl bg-sky-700 px-3.5 text-sm font-extrabold text-white hover:bg-sky-800"
            >
              💾 存到個人名單
            </button>
            <button
              type="button"
              onClick={() => {
                onSaveGroups(pendingPeople);
                dropPending(pendingPeople);
              }}
              className="min-h-[44px] rounded-xl bg-emerald-700 px-3.5 text-sm font-extrabold text-white hover:bg-emerald-800"
            >
              👥 存到團體／公差
            </button>
            <button
              type="button"
              onClick={() => dropPending(pendingPeople)}
              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-700"
            >
              這次就好
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

// ───────────────────────── 主表單 ─────────────────────────
export interface UnifiedEditorFormProps {
  value: ScheduleItem;
  onChange: (next: ScheduleItem) => void;
  dayItems: ScheduleItem[];
  submitLabel: string;
  onSubmit: (finalItem: ScheduleItem) => Promise<void> | void;
  onCancel?: () => void;
  inModal?: boolean;
  /** 純常用行程範本編輯模式（不強制填開始時間、不顯示「同時存成常用」勾選框） */
  templateOnly?: boolean;
  /** 表單最上方顯示可點選的「行程日期」月曆欄位（新增行程／會議時啟用） */
  allowDatePick?: boolean;
  /** 目前日表原本所選日期（供顯示已改期或切回原日表） */
  defaultDate?: string;
  /** 行程日期下方附加資訊（例：已有幾筆、已核定提醒） */
  dateHelperText?: React.ReactNode;
}

export const UnifiedEditorForm: React.FC<UnifiedEditorFormProps> = ({
  value,
  onChange,
  dayItems,
  submitLabel,
  onSubmit,
  onCancel,
  inModal = false,
  templateOnly = false,
  allowDatePick = false,
  defaultDate,
  dateHelperText,
}) => {
  const uid = useId();
  const [dict, setDict] = useState<PersonalDictionary>(() => getPersonalDictionary());
  // 地點：大地方（地區／營區快選）＋小地方（某某處下拉／新增）
  const [area, setArea] = useState('');
  const [areaInput, setAreaInput] = useState('');
  const [spotInput, setSpotInput] = useState('');
  const [locErr, setLocErr] = useState('');
  const [locPending, setLocPending] = useState('');
  // 攜帶物品：下拉＋數量
  const [carrySel, setCarrySel] = useState('');
  const [carryName, setCarryName] = useState('');
  const [carryQty, setCarryQty] = useState('');
  const [carryErr, setCarryErr] = useState('');
  const [carryPending, setCarryPending] = useState<{ name: string; qty: string } | null>(null);
  // 派車：選「＋新車」的車輛、略過存檔的車號、剛移除可回復的車輛、車輛明細展開與確認提示
  const [manualVeh, setManualVeh] = useState<string[]>([]);
  const [vehSkip, setVehSkip] = useState<string[]>([]);
  const [removedVehicles, setRemovedVehicles] = useState<{ index: number; vehicle: VehicleEntry }[]>([]);
  const [vehicleDetailsOpen, setVehicleDetailsOpen] = useState(false);
  const [vehicleConfirmErrs, setVehicleConfirmErrs] = useState<string[]>([]);

  const [attDraftText, setAttDraftText] = useState('');
  const [showPreview, setShowPreview] = useState(true);
  const [copiedPreview, setCopiedPreview] = useState(false);
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [flash, setFlash] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // 時間欄位原始輸入狀態：支援數字鍵盤直打 0830、貼上 08:30、設為「待定」或「待確認」、退格刪空與兩欄各自獨立清除
  const startInputRef = useRef<HTMLInputElement | null>(null);
  const endInputRef = useRef<HTMLInputElement | null>(null);
  const [prevItemId, setPrevItemId] = useState(value.id);
  const [startRaw, setStartRaw] = useState(() => initialStartRawOf(value));
  const [endRaw, setEndRaw] = useState(() => initialEndRawOf(value));
  const [startTouched, setStartTouched] = useState(false);
  const [endTouched, setEndTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  if (value.id !== prevItemId) {
    setPrevItemId(value.id);
    setStartRaw(initialStartRawOf(value));
    setEndRaw(initialEndRawOf(value));
    setAttDraftText('');
    setAreaInput('');
    setSpotInput('');
    setCarrySel('');
    setCarryName('');
    setCarryQty('');
    setManualVeh([]);
    setVehSkip([]);
    setRemovedVehicles([]);
    setVehicleDetailsOpen(false);
    setVehicleConfirmErrs([]);
    setStartTouched(false);
    setEndTouched(false);
    setSubmitAttempted(false);
    setErrors([]);
  }

  useEffect(() => subscribePersonalDictionary(() => setDict(getPersonalDictionary())), []);

  const kind: ItemKind = value.kind ?? 'task';
  const vehicleStatus: VehicleStatus = vehicleStatusOf(value);
  const vehicles = getVehicles(value);
  const finalPreview = useMemo(() => finalizeItem(value), [value]);
  const lineText = useMemo(
    () =>
      formatSingleItemToLine(finalPreview, {
        includePhone: true,
        compact: false,
      }),
    [finalPreview]
  );
  const conflicts = useMemo(
    () => checkCandidateConflicts(finalPreview, dayItems).filter((c) => c.severity !== 'info'),
    [finalPreview, dayItems]
  );

  const patch = (p: Partial<ScheduleItem>) => {
    const next = { ...value, ...p };
    // 起訖時間由使用者直接填；持續時間僅在兩欄皆合法時推算，清空任一欄時絕不補回
    next.durationMinutes =
      !next.isTBD && isValidHhmm(next.startTime) && isValidHhmm(next.endTime)
        ? spanMinutes(next.startTime, next.endTime)
        : undefined;
    onChange(next);
  };

  /** 修改或清空「開始時間」（含設為「時間待定」）：只更新開始時間相關欄位，不改動結束時間 */
  const handleStartRawChange = (rawInput: string) => {
    const prevParsed = parseTimeInput(startRaw);
    const nextRaw =
      prevParsed.status === 'tbd' && /[0-9０-９]/.test(rawInput)
        ? rawInput
            .replace(/時間待定|待定|時間未定|未定|時間待確認|待確認|TBD|tbd/g, '')
            .trim()
        : rawInput;
    setStartRaw(nextRaw);
    setErrors((prev) =>
      prev.length ? prev.filter((er) => !er.startsWith('開始時間：') && !er.startsWith('結束時間（')) : prev
    );
    const pS = parseTimeInput(nextRaw);
    const nextStart = pS.status === 'valid' ? pS.hhmm : '';
    const nextCustomTimeLabel = pS.status === 'tbd' ? pS.label : undefined;
    const pE = parseTimeInput(endRaw);
    const curValidEnd = pE.status === 'valid' ? pE.hhmm : '';
    const nextWarnings =
      pS.status === 'valid' || pS.status === 'empty' || pS.status === 'tbd'
        ? clearTimeConfirmWarnings(value.diagnosticWarnings)
        : value.diagnosticWarnings;

    onChange({
      ...value,
      startTime: nextStart,
      customTimeLabel: nextCustomTimeLabel,
      isTBD: !nextStart,
      diagnosticWarnings: nextWarnings,
      durationMinutes: nextStart && curValidEnd ? spanMinutes(nextStart, curValidEnd) : undefined,
    });
  };

  /** 修改或清空「結束時間」：只更新結束時間相關欄位，絕不改動開始時間 */
  const handleEndRawChange = (nextRaw: string) => {
    setEndRaw(nextRaw);
    setErrors((prev) =>
      prev.length ? prev.filter((er) => !er.startsWith('結束時間')) : prev
    );
    const pE = parseTimeInput(nextRaw);
    const nextEnd = pE.status === 'valid' ? pE.hhmm : '';
    const nextCustomEndLabel = pE.status === 'tbd' ? pE.label : undefined;
    const pS = parseTimeInput(startRaw);
    const curValidStart = pS.status === 'valid' ? pS.hhmm : '';
    onChange({
      ...value,
      endTime: nextEnd,
      customEndTimeLabel: curValidStart ? nextCustomEndLabel : undefined,
      durationMinutes: curValidStart && nextEnd ? spanMinutes(curValidStart, nextEnd) : undefined,
    });
  };

  /** 單一合併選項「時間待定」：勾選後直接標示「待定」並可先上表；取消勾選則清空讓使用者填時間 */
  const toggleUndeterminedTime = () => {
    setStartTouched(false);
    setEndTouched(false);
    if (parseTimeInput(startRaw).status === 'tbd') {
      handleStartRawChange('');
      startInputRef.current?.focus();
      return;
    }
    setStartRaw('待定');
    setEndRaw('');
    setErrors((prev) =>
      prev.length ? prev.filter((er) => !er.startsWith('開始時間：') && !er.startsWith('結束時間')) : prev
    );
    onChange({
      ...value,
      startTime: '',
      customTimeLabel: '待定',
      endTime: '',
      customEndTimeLabel: undefined,
      isTBD: true,
      diagnosticWarnings: clearTimeConfirmWarnings(value.diagnosticWarnings),
      durationMinutes: undefined,
    });
  };

  const clearStartTime = () => {
    setStartTouched(false);
    handleStartRawChange('');
  };

  const clearEndTime = () => {
    setEndTouched(false);
    handleEndRawChange('');
  };

  const showFlash = (msg: string) => {
    setFlash(msg);
    window.setTimeout(() => setFlash(''), 2400);
  };

  // ── 常用儲存衍生清單 ──
  const peopleNames = dict.people.map((p) => p.rankName);
  const groupNames = dict.groups || [];
  const isKnownPerson = (n: string) => peopleNames.includes(n.trim());
  const isKnownAttendee = (n: string) => peopleNames.includes(n.trim()) || groupNames.includes(n.trim());
  const toOpts = (list: string[]): Opt[] => list.map((x) => ({ value: x }));
  const hostChips = toOpts(quickList(dict, 'host', peopleNames));
  const convChips = toOpts(quickList(dict, 'convenor', peopleNames));
  const crewChips = toOpts(quickList(dict, 'crew', peopleNames));
  const attChips = toOpts(quickList(dict, 'attendee', peopleNames));
  const groupChips = toOpts(quickList(dict, 'group', groupNames));
  const areas = getAreas(dict);
  const areaChips = toOpts(quickList(dict, 'area', areas));
  const spots = getSpots(area, dict);
  const allPlaces = getAllPlaces(dict);
  const locDirectory = Array.from(new Set([...value.locations, ...allPlaces]));
  const locChips = toOpts(quickList(dict, 'loc', locDirectory));
  const isKnownLoc = (l: string) => isKnownPlace(l, dict) || value.locations.includes(l.trim());
  const carryCatalog = getCarryCatalog(dict);
  const savePerson = (name: string, key: QuickKey, extra: { unit?: string; phone?: string } = {}) => {
    importPeople([{ rankName: name, ...extra }]);
    touchQuick(key, [name]);
    showFlash(`已存到常用人員：${name}`);
  };
  const savePlace = (text: string) => {
    const parsed = splitPlace(text);
    importPlaces([parsed]);
    touchQuick('area', [parsed.area]);
    touchQuick('loc', [text]);
    showFlash(`已存到常用地點：${text}`);
  };

  // ── 地點 ──
  const commitPlace = (rawArea: string, rawSpot = '') => {
    const parsed = rawSpot.trim() ? { area: rawArea.trim(), spot: rawSpot.trim() } : splitPlace(rawArea);
    if (!parsed.area) {
      setLocErr('請輸入地區或地點');
      return;
    }
    const full = placeText(parsed.area, parsed.spot);
    if (!value.locations.includes(full)) patch({ locations: [...value.locations, full] });
    setLocErr('');
    setLocPending(isKnownPlace(full, dict) ? '' : full);
  };
  const addFromAreaInput = () => {
    const raw = areaInput.trim();
    if (!raw) {
      setLocErr('請輸入地區或地點（例如：甲營區 或 甲營區/中山室）');
      return;
    }
    const parsed = splitPlace(raw);
    commitPlace(parsed.area, parsed.spot || '');
    setArea(parsed.area);
    setAreaInput('');
    setSpotInput('');
  };
  const addFromSpotInput = () => {
    if (!area.trim()) return;
    if (!spotInput.trim()) {
      commitPlace(area);
      return;
    }
    commitPlace(area, spotInput);
    setSpotInput('');
  };

  // ── 承辦人 ──
  const setConvenor = (p: Partial<NonNullable<ScheduleItem['convenor']>>) => {
    patch({ convenor: { rankName: '', ...value.convenor, ...p } });
  };
  const onConvenorName = (name: string) => {
    const hit = dict.people.find((x) => x.rankName === name.trim());
    setConvenor({
      rankName: name,
      ...(hit ? { unit: hit.unit || undefined, phone: hit.phone || undefined } : {}),
    });
  };

  // ── 攜帶物品 ──
  const carryManual = carrySel === MANUAL || carryCatalog.length === 0;
  const addCarry = () => {
    const name = (carryManual ? carryName : carrySel).trim();
    const qty = carryQty.trim();
    if (!name) {
      setCarryErr('請選或輸入物品');
      return;
    }
    if (!qty) {
      setCarryErr('請填數量');
      return;
    }
    const list = (value.carryItems || []).filter((c) => (splitCarry(c)?.name ?? c.trim()) !== name);
    patch({ carryItems: [...list, formatCarry(name, qty)] });
    setCarryErr('');
    setCarrySel('');
    setCarryName('');
    setCarryQty('');
    setCarryPending(carryCatalog.some((c) => c.name === name && c.qty) ? null : { name, qty });
  };

  // ── 車輛 ──
  const clearVehicleErrors = () => {
    setVehicleConfirmErrs([]);
    setErrors((prev) =>
      prev.length ? prev.filter((er) => !er.startsWith('派車：') && !/^第 \d+ 台車：/.test(er)) : prev
    );
  };
  const setVehicleList = (list: VehicleEntry[]) => {
    if (vehicleConfirmErrs.length) setVehicleConfirmErrs([]);
    onChange(withVehicles(value, list));
  };
  const updateVehicle = (idx: number, p: Partial<VehicleEntry>) => {
    setVehicleList(vehicles.map((v, i) => (i === idx ? { ...v, ...p } : v)));
  };
  const validateVehiclesForConfirm = (list: VehicleEntry[]): string[] => {
    const errs: string[] = [];
    if (list.length === 0) {
      errs.push('請先新增並填寫車輛資料');
      return errs;
    }
    list.forEach((v, i) => {
      const prefix = list.length > 1 ? `第 ${i + 1} 台車：` : '';
      const missing: string[] = [];
      if (!v.plate.trim()) missing.push('車號');
      if (!v.custodianUnit.trim()) missing.push('管理單位');
      if (!(v.assemblyPoint || '').trim()) missing.push('🚩集合點');
      if (!(v.destination || '').trim()) missing.push('➡️ 前往地點');
      if (missing.length > 0) {
        errs.push(`${prefix}請補填${missing.join('、')}`);
      }
      if (hasDupCrew(v)) {
        errs.push(`${prefix}車長與駕駛不能是同一人`);
      }
    });
    return errs;
  };
  const handleToggleNeedVehicle = (need: boolean) => {
    clearVehicleErrors();
    if (!need) {
      patch({ needVehicle: false, vehicleStatus: 'none' });
      setVehicleDetailsOpen(false);
      return;
    }
    if (vehicleStatus === 'none') {
      patch({ needVehicle: true, vehicleStatus: 'pending' });
      setVehicleDetailsOpen(false);
    }
  };
  const handleConfirmVehicleDetails = () => {
    const errs = validateVehiclesForConfirm(vehicles);
    if (errs.length > 0) {
      setVehicleConfirmErrs(errs);
      return;
    }
    clearVehicleErrors();
    patch({ needVehicle: true, vehicleStatus: 'confirmed' });
  };
  const handleRevertVehiclePending = () => {
    clearVehicleErrors();
    patch({ needVehicle: true, vehicleStatus: 'pending' });
  };
  const handleTogglePlateTbd = () => {
    clearVehicleErrors();
    if (vehicleStatus !== 'plate_tbd') {
      const cleared = vehicles.map((x) => ({ ...x, plate: '' }));
      setManualVeh([]);
      onChange({
        ...withVehicles(value, cleared),
        needVehicle: true,
        vehicleStatus: 'plate_tbd',
      });
      return;
    }
    const nextList = vehicles.length > 0 ? vehicles : [blankVehicle()];
    onChange({
      ...withVehicles(value, nextList),
      needVehicle: true,
      vehicleStatus: 'confirmed',
    });
    setVehicleDetailsOpen(true);
  };
  const handlePlateInputChange = (idx: number, raw: string) => {
    const upper = raw.toUpperCase();
    const nextList = vehicles.map((v, i) => (i === idx ? { ...v, plate: upper } : v));
    if (upper.trim() && vehicleStatus === 'plate_tbd') {
      clearVehicleErrors();
      onChange({
        ...withVehicles(value, nextList),
        needVehicle: true,
        vehicleStatus: 'confirmed',
      });
      return;
    }
    setVehicleList(nextList);
  };
  const dictVehicle = (plate: string) =>
    plate.trim() ? dict.vehicles.find((x) => x.plate.toUpperCase() === normalizePlate(plate)) : undefined;
  const pickPlate = (idx: number, plate: string) => {
    const cur = vehicles[idx];
    if (plate === PLATE_TBD) {
      clearVehicleErrors();
      setManualVeh([]);
      const cleared = vehicles.map((x) => ({ ...x, plate: '' }));
      onChange({
        ...withVehicles(value, cleared),
        needVehicle: true,
        vehicleStatus: 'plate_tbd',
      });
      return;
    }
    if (plate === MANUAL) {
      setManualVeh((m) => (m.includes(cur.id) ? m : [...m, cur.id]));
      if (cur.plate.trim()) {
        updateVehicle(idx, { plate: '', vehicleType: '', custodianUnit: '', operatingUnit: '' });
      }
      return;
    }
    setManualVeh((m) => m.filter((x) => x !== cur.id));
    const hit = dictVehicle(plate);
    const type = hit?.vehicleType || hit?.purpose || '';
    const patchFields: Partial<VehicleEntry> = hit
      ? {
          plate: hit.plate,
          vehicleType: type,
          icon: vehicleIconFor(type),
          custodianUnit: hit.custodianUnit || '',
          operatingUnit: hit.custodianUnit || '',
        }
      : { plate: '', vehicleType: '', custodianUnit: '', operatingUnit: '' };
    const nextList = vehicles.map((v, i) => (i === idx ? { ...v, ...patchFields } : v));
    if (hit && vehicleStatus === 'plate_tbd') {
      clearVehicleErrors();
      onChange({
        ...withVehicles(value, nextList),
        needVehicle: true,
        vehicleStatus: 'confirmed',
      });
      return;
    }
    if (!plate && vehicleStatus === 'plate_tbd') {
      clearVehicleErrors();
      onChange({
        ...withVehicles(value, nextList),
        needVehicle: true,
        vehicleStatus: 'pending',
      });
      return;
    }
    setVehicleList(nextList);
  };
  const addVehicleRow = () => {
    const last = vehicles[vehicles.length - 1];
    setVehicleList([
      ...vehicles,
      blankVehicle({ assemblyPoint: last?.assemblyPoint, destination: last?.destination }),
    ]);
  };

  /** 存檔後記錄最近用過的快選（每欄最多 15 個，超過移除最舊） */
  const rememberQuick = (f: ScheduleItem) => {
    const vs = getVehicles(f);
    const att = f.attendees || [];
    touchQuick('host', [f.host?.rankName || '']);
    touchQuick('convenor', [f.convenor?.rankName || '']);
    touchQuick('attendee', att.filter((x) => peopleNames.includes(x)));
    touchQuick('group', att.filter((x) => groupNames.includes(x)));
    touchQuick('crew', vs.flatMap((v) => [v.commander, v.driver]));
    touchQuick('area', f.locations.map((l) => splitPlace(l).area));
    touchQuick('loc', vs.flatMap((v) => [v.assemblyPoint || '', v.destination || '']));
    touchQuick('carry', (f.carryItems || []).map((c) => splitCarry(c)?.name ?? c));
  };

  const parsedStart = useMemo(() => parseTimeInput(startRaw), [startRaw]);
  const parsedEnd = useMemo(() => parseTimeInput(endRaw), [endRaw]);
  const isTbdSelected = parsedStart.status === 'tbd';

  const startImmediateInvalid = parsedStart.status === 'invalid_range';
  const endImmediateInvalid = parsedEnd.status === 'invalid_range';

  const startInlineErr =
    (parsedStart.status === 'invalid_format' || parsedStart.status === 'invalid_range') &&
    (startTouched || submitAttempted || startImmediateInvalid)
      ? `開始時間：${parsedStart.message}`
      : '';

  const endFormatInlineErr =
    (parsedEnd.status === 'invalid_format' || parsedEnd.status === 'invalid_range') &&
    (endTouched || submitAttempted || endImmediateInvalid)
      ? `結束時間：${parsedEnd.message}`
      : '';

  const timeOrderBad =
    parsedStart.status === 'valid' &&
    parsedEnd.status === 'valid' &&
    !spanMinutes(parsedStart.hhmm, parsedEnd.hhmm);

  const timeOrderInlineErr =
    timeOrderBad && parsedStart.status === 'valid' && parsedEnd.status === 'valid'
      ? `結束時間（${parsedEnd.hhmm}）要晚於開始時間（${parsedStart.hhmm}）`
      : '';

  const endInlineErr = endFormatInlineErr || timeOrderInlineErr;
  const combinedTimeErrs = [startInlineErr, endInlineErr].filter(Boolean);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    const pS = parseTimeInput(startRaw);
    const pE = parseTimeInput(endRaw);
    const errs: string[] = [];
    let firstBadFocus: HTMLElement | null = null;

    if (!value.title.trim()) {
      errs.push(`請填寫${kind === 'meeting' ? '會議' : '行程'}名稱`);
      if (!firstBadFocus) firstBadFocus = document.getElementById(`${uid}-title`);
    }
    if (pS.status === 'invalid_format' || pS.status === 'invalid_range') {
      errs.push(`開始時間：${pS.message}`);
      if (!firstBadFocus) firstBadFocus = startInputRef.current;
    }
    if (pE.status === 'invalid_format' || pE.status === 'invalid_range') {
      errs.push(`結束時間：${pE.message}`);
      if (!firstBadFocus) firstBadFocus = endInputRef.current;
    }
    if (pS.status === 'valid' && pE.status === 'valid' && !spanMinutes(pS.hhmm, pE.hhmm)) {
      errs.push(`結束時間（${pE.hhmm}）要晚於開始時間（${pS.hhmm}）`);
      if (!firstBadFocus) firstBadFocus = endInputRef.current;
    }

    // 自動收攏使用者已輸入但尚未按「＋加入」的地點、與會人員與攜帶物品，避免直接按儲存時遺漏修改
    let effectiveLocations = [...value.locations];
    if (area.trim() && spotInput.trim()) {
      const fullSpot = placeText(area.trim(), spotInput.trim());
      if (!effectiveLocations.includes(fullSpot)) effectiveLocations.push(fullSpot);
    }
    if (areaInput.trim()) {
      const parsedArea = splitPlace(areaInput.trim());
      if (parsedArea.area) {
        const fullArea = placeText(parsedArea.area, parsedArea.spot);
        if (!effectiveLocations.includes(fullArea)) effectiveLocations.push(fullArea);
      }
    }

    let effectiveAttendees = [...(value.attendees || [])];
    if (attDraftText.trim()) {
      const extraAtt = splitMulti(attDraftText);
      if (extraAtt.length > 0) {
        effectiveAttendees = Array.from(new Set([...effectiveAttendees, ...extraAtt]));
      }
    }

    let effectiveCarryItems = [...(value.carryItems || [])];
    const pendingCarryName = (carryManual ? carryName : carrySel).trim();
    const pendingCarryQty = carryQty.trim();
    if (pendingCarryName && !pendingCarryQty) {
      errs.push(`攜帶物品「${pendingCarryName}」請填寫數量，或清空物品欄後再儲存`);
      setCarryErr('請填數量');
      if (!firstBadFocus) firstBadFocus = document.getElementById(`${uid}-carry-qty`);
    } else if (!pendingCarryName && pendingCarryQty) {
      errs.push('攜帶物品已填數量，請選擇或輸入物品名稱');
      setCarryErr('請選或輸入物品');
      if (!firstBadFocus) {
        firstBadFocus = document.getElementById(
          carryManual && carryCatalog.length > 0 ? `${uid}-carry-new` : `${uid}-carry`
        );
      }
    } else if (pendingCarryName && pendingCarryQty) {
      const filteredCarry = effectiveCarryItems.filter(
        (c) => (splitCarry(c)?.name ?? c.trim()) !== pendingCarryName
      );
      effectiveCarryItems = [...filteredCarry, formatCarry(pendingCarryName, pendingCarryQty)];
    }

    if (vehicleStatus === 'pending' || vehicleStatus === 'plate_tbd') {
      let hasVehErr = false;
      vehicles.forEach((v, i) => {
        if (hasDupCrew(v)) {
          errs.push(`第 ${i + 1} 台車：車長與駕駛不能是同一人`);
          hasVehErr = true;
        }
      });
      if (hasVehErr) setVehicleDetailsOpen(true);
    } else if (vehicleStatus === 'confirmed') {
      const vehErrs = validateVehiclesForConfirm(vehicles);
      if (vehErrs.length > 0) {
        vehErrs.forEach((msg) => errs.push(msg.startsWith('第 ') ? msg : `派車：${msg}`));
        setVehicleDetailsOpen(true);
      }
    }
    setErrors(errs);
    if (errs.length) {
      (firstBadFocus || document.getElementById(`${uid}-errors`))?.focus();
      return;
    }

    const cleanStart = pS.status === 'valid' ? pS.hhmm : '';
    const cleanEnd = pE.status === 'valid' ? pE.hhmm : '';
    const customTimeLabel = pS.status === 'tbd' ? pS.label : undefined;
    const customEndTimeLabel = cleanStart && pE.status === 'tbd' ? pE.label : undefined;
    const nextWarnings =
      cleanStart || cleanEnd || pS.status === 'empty' || pS.status === 'tbd'
        ? clearTimeConfirmWarnings(value.diagnosticWarnings)
        : value.diagnosticWarnings;

    const f = finalizeItem({
      ...value,
      needVehicle: vehicleStatus !== 'none',
      vehicleStatus,
      locations: effectiveLocations,
      attendees: effectiveAttendees,
      carryItems: effectiveCarryItems,
      startTime: cleanStart,
      endTime: cleanEnd,
      customTimeLabel,
      customEndTimeLabel,
      isTBD: !cleanStart,
      diagnosticWarnings: nextWarnings,
      durationMinutes: cleanStart && cleanEnd ? spanMinutes(cleanStart, cleanEnd) : undefined,
    });
    setSubmitting(true);
    try {
      await onSubmit(f);
      setAreaInput('');
      setSpotInput('');
      setAttDraftText('');
      setCarrySel('');
      setCarryName('');
      setCarryQty('');
      setCarryErr('');
      rememberQuick(f);
      if (!templateOnly && saveAsTemplate) upsertSavedItem(buildSavedTemplate(f));
    } catch (err) {
      const detail = err instanceof Error && err.message ? err.message : '網路或雲端同步失敗';
      setErrors([`儲存失敗，請再試一次（${detail}）`]);
      document.getElementById(`${uid}-errors`)?.focus();
    } finally {
      setSubmitting(false);
    }
  };

  const locLabels = getSmartLocationLabels(value.locations);
  const convPhone = value.convenor?.phone?.trim() || '';

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-label="統一格式行程表單"
      onKeyDown={(e) => {
        // 避免手機鍵盤按「前往」時誤送出未填完的表單
        const t = e.target as HTMLElement;
        if (e.key === 'Enter' && t.tagName === 'INPUT') e.preventDefault();
      }}
      className="space-y-3"
    >
      {/* 行程日期（新增行程／會議時顯示於表單最上方，點選打開月曆、改日期不清掉已填內容） */}
      {allowDatePick && !templateOnly && (
        <DatePickerField
          value={value.date}
          defaultDate={defaultDate}
          helperText={dateHelperText}
          onChange={(nextDate) => onChange({ ...value, date: nextDate })}
        />
      )}

      {/* 類型＋名稱 */}
      <section className="space-y-3 rounded-2xl border-2 border-slate-900 bg-white p-4 shadow-card">
        <fieldset>
          <legend className="mb-2 text-sm font-extrabold text-slate-900">類型</legend>
          <div className="grid grid-cols-2 gap-2">
            {(['meeting', 'task'] as ItemKind[]).map((k) => {
              const active = kind === k;
              return (
                <label
                  key={k}
                  className={`flex min-h-[52px] cursor-pointer items-center justify-center gap-2 rounded-xl border-2 text-base font-extrabold transition ${
                    active
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name={`${uid}-kind`}
                    value={k}
                    checked={active}
                    onChange={() => patch({ kind: k, categoryIcon: KIND_META[k].icon })}
                    className="visually-hidden"
                  />
                  <span aria-hidden="true">{KIND_META[k].icon}</span>
                  {KIND_META[k].label}
                </label>
              );
            })}
          </div>
        </fieldset>

        <div>
          <label htmlFor={`${uid}-title`} className="mb-1 block text-sm font-extrabold text-slate-900">
            {kind === 'meeting' ? '會議名稱' : '行程名稱'} <span className="text-red-600">*必填</span>
          </label>
          <input
            id={`${uid}-title`}
            type="text"
            required
            value={value.title}
            onChange={(e) => patch({ title: e.target.value })}
            placeholder={kind === 'meeting' ? '例：週工作協調會' : '例：物資運送、環境整理'}
            className={inputCls}
          />
        </div>
      </section>

      {/* 1 時間（起訖） */}
      <FieldCard num={1} label="時間（起訖）">
        <p id={`${uid}-time-hint`} className="text-xs text-slate-500">
          可輸入 4 碼（如 0830）或貼上 08:30；時間還沒確定可勾選「時間待定」（或留空）先上表。
        </p>

        <label
          className={`inline-flex min-h-[48px] w-fit cursor-pointer select-none items-center gap-2.5 rounded-xl border px-3.5 py-2 text-sm font-extrabold transition ${
            isTbdSelected
              ? 'border-amber-600 bg-amber-100 text-amber-950 ring-1 ring-amber-500 shadow-sm'
              : 'border-slate-300 bg-slate-50 text-slate-800 hover:border-amber-400 hover:bg-amber-50'
          }`}
        >
          <input
            type="checkbox"
            name="isTimeTbd"
            checked={isTbdSelected}
            onChange={toggleUndeterminedTime}
            className="h-5 w-5 cursor-pointer accent-amber-600"
          />
          <span>時間待定（還沒確定先上表）</span>
        </label>

        <div className="time-range-box">
          <div className="time-range-grid">
            <div className="min-w-0">
              <label htmlFor={`${uid}-start`} className={subLabelCls}>
                開始（選填）
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={startInputRef}
                  id={`${uid}-start`}
                  name="startTime"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  maxLength={30}
                  value={startRaw}
                  placeholder="例：0830 或留空"
                  onFocus={(e) => {
                    if (isTbdSelected) e.currentTarget.select();
                  }}
                  onChange={(e) => handleStartRawChange(e.target.value)}
                  onBlur={() => {
                    setStartTouched(true);
                    if (parsedStart.status === 'valid' && startRaw !== parsedStart.hhmm) {
                      setStartRaw(parsedStart.hhmm);
                    } else if (parsedStart.status === 'tbd' && startRaw !== parsedStart.label) {
                      setStartRaw(parsedStart.label);
                    }
                  }}
                  aria-invalid={startInlineErr ? 'true' : 'false'}
                  aria-describedby={
                    startInlineErr ? `${uid}-time-hint ${uid}-time-err` : `${uid}-time-hint`
                  }
                  className={`${inputCls} flex-1 font-mono tracking-wide ${
                    startInlineErr ? '!border-red-500 !bg-red-50/40' : ''
                  }`}
                />
                <button
                  type="button"
                  onClick={clearStartTime}
                  disabled={startRaw === ''}
                  aria-label="清除開始時間"
                  className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-extrabold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  清除
                </button>
              </div>
              <TimeChoices label="開始" value={startRaw} onChange={handleStartRawChange} />
            </div>

            <div className="min-w-0">
              <label htmlFor={`${uid}-end`} className={subLabelCls}>
                結束（選填）
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={endInputRef}
                  id={`${uid}-end`}
                  name="endTime"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  maxLength={30}
                  value={endRaw}
                  placeholder="例：0930 或留空"
                  onChange={(e) => handleEndRawChange(e.target.value)}
                  onBlur={() => {
                    setEndTouched(true);
                    if (parsedEnd.status === 'valid' && endRaw !== parsedEnd.hhmm) {
                      setEndRaw(parsedEnd.hhmm);
                    } else if (parsedEnd.status === 'tbd' && endRaw !== parsedEnd.label) {
                      setEndRaw(parsedEnd.label);
                    }
                  }}
                  aria-invalid={endInlineErr ? 'true' : 'false'}
                  aria-describedby={
                    endInlineErr ? `${uid}-time-hint ${uid}-time-err` : `${uid}-time-hint`
                  }
                  className={`${inputCls} flex-1 font-mono tracking-wide ${
                    endInlineErr ? '!border-red-500 !bg-red-50/40' : ''
                  }`}
                />
                <button
                  type="button"
                  onClick={clearEndTime}
                  disabled={endRaw === ''}
                  aria-label="清除結束時間"
                  className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-extrabold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  清除
                </button>
              </div>
              <TimeChoices label="結束" value={endRaw} onChange={handleEndRawChange} />
            </div>
          </div>

          <div
            id={`${uid}-time-err`}
            role="alert"
            aria-live="polite"
            className="mt-1.5 min-h-[1.25rem] space-y-0.5 break-words text-sm font-bold leading-5 text-red-700"
          >
            {combinedTimeErrs.map((msg) => (
              <p key={msg}>⚠️ {msg}</p>
            ))}
          </div>
        </div>
      </FieldCard>

      {/* 2 地點：大地方快選＋小地方下拉＋直接輸入加入 */}
      <FieldCard num={2} label="地點" hint="點選地區／營區（大地方）後可下拉選某某處；沒有在名單裡的地點可直接輸入按「加入」。">
        {areaChips.length > 0 && (
          <div className="space-y-1.5">
            <span className={subLabelCls}>地區／營區（大地方快選）</span>
            <QuickChips
              label="地區／營區快選"
              options={areaChips}
              selected={area ? [area.trim()] : []}
              onPick={(a) => {
                setArea(a === area.trim() ? '' : a);
                setSpotInput('');
                setLocErr('');
              }}
            />
          </div>
        )}

        {area.trim() !== '' && (
          <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-extrabold text-emerald-950">📍 {area.trim()}（小地方／某某處）</span>
              <button
                type="button"
                onClick={() => commitPlace(area)}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-extrabold text-emerald-900 hover:bg-emerald-100"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                只加「{area.trim()}」
              </button>
            </div>
            {spots.length > 0 && (
              <div>
                <label htmlFor={`${uid}-spot-sel`} className={subLabelCls}>
                  從已存位置下拉選（選了直接加入）
                </label>
                <select
                  id={`${uid}-spot-sel`}
                  value=""
                  onChange={(e) => {
                    if (e.target.value) commitPlace(area, e.target.value);
                  }}
                  className={inputCls}
                >
                  <option value="">（選 {area.trim()} 的某某處…）</option>
                  {spots.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor={`${uid}-spot`} className={subLabelCls}>
                新增「{area.trim()}」的其他位置
              </label>
              <div className="flex gap-2">
                <input
                  id={`${uid}-spot`}
                  type="text"
                  value={spotInput}
                  onChange={(e) => setSpotInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !isImeComposing(e)) {
                      e.preventDefault();
                      addFromSpotInput();
                    }
                  }}
                  autoComplete="off"
                  enterKeyHint="done"
                  placeholder="例：中山室、甲棟前集合場"
                  className={inputCls}
                />
                <button type="button" onClick={addFromSpotInput} className={addBtnCls}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  加入
                </button>
              </div>
            </div>
          </div>
        )}

        <div>
          <label htmlFor={`${uid}-area`} className={subLabelCls}>
            {areaChips.length > 0 ? '不在快選？直接新增地區或地點' : '新增地點'}
          </label>
          <div className="flex gap-2">
            <input
              id={`${uid}-area`}
              type="text"
              value={areaInput}
              onChange={(e) => {
                setAreaInput(e.target.value);
                setLocErr('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isImeComposing(e)) {
                  e.preventDefault();
                  addFromAreaInput();
                }
              }}
              autoComplete="off"
              enterKeyHint="done"
              placeholder="例：甲營區 或 甲營區/中山室 或 某某車站"
              aria-invalid={Boolean(locErr) || undefined}
              aria-describedby={locErr ? `${uid}-loc-err` : undefined}
              className={inputCls}
            />
            <button type="button" onClick={addFromAreaInput} className={addBtnCls}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              加入
            </button>
          </div>
        </div>
        {areaChips.length === 0 && (
          <p className="text-xs text-slate-500">常用儲存還沒有地點，也可以到「常用儲存 → 📍 地點」一次貼上整批地點。</p>
        )}
        {locErr && (
          <p id={`${uid}-loc-err`} role="alert" className="text-sm font-bold text-red-700">
            ⚠️ {locErr}
          </p>
        )}
        {locPending && value.locations.includes(locPending) && !isKnownPlace(locPending, dict) && (
          <SavePrompt
            text={`「${locPending}」還沒在常用儲存，要存到常用地點嗎？`}
            onSave={() => {
              savePlace(locPending);
              setLocPending('');
            }}
            onSkip={() => setLocPending('')}
          />
        )}
        <TagList
          values={value.locations}
          labels={locLabels}
          ordered={value.routeMode === 'route'}
          onRemove={(i) => patch({ locations: value.locations.filter((_, idx) => idx !== i) })}
        />
        {value.locations.length >= 2 && (
          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-bold text-slate-700">
            <input
              type="checkbox"
              checked={value.routeMode === 'route'}
              onChange={(e) => patch({ routeMode: e.target.checked ? 'route' : 'venue' })}
              className="h-5 w-5 accent-emerald-600"
            />
            這是行車路線（依序 ➡️ 由起點到終點）
          </label>
        )}
      </FieldCard>

      {/* 3 主持長官 */}
      <FieldCard num={3} label="主持長官" htmlFor={`${uid}-host`}>
        <QuickField
          id={`${uid}-host`}
          value={value.host?.rankName || ''}
          onChange={(n) => patch({ host: { ...value.host, rankName: n } })}
          chips={hostChips}
          isKnown={isKnownPerson}
          onSave={(n) => savePerson(n, 'host')}
          saveWhat="人員"
          placeholder="不在名單？輸入後按「加入」（沒有可留空）"
          emptyHint="常用儲存還沒有人員，可到「常用儲存 → 👤 人員」整段貼上名單。"
        />
      </FieldCard>

      {/* 4 承辦人（聯絡人） */}
      <FieldCard num={4} label="承辦人（聯絡人）">
        <div>
          <label htmlFor={`${uid}-conv`} className={subLabelCls}>
            級職姓名
          </label>
          <QuickField
            id={`${uid}-conv`}
            value={value.convenor?.rankName || ''}
            onChange={onConvenorName}
            chips={convChips}
            isKnown={isKnownPerson}
            onSave={(n) =>
              savePerson(n, 'convenor', {
                ...(value.convenor?.unit ? { unit: value.convenor.unit } : {}),
                ...(convPhone ? { phone: convPhone } : {}),
              })
            }
            saveWhat="人員"
            placeholder="不在名單？輸入後按「加入」"
            emptyHint="常用儲存還沒有人員，可到「常用儲存 → 👤 人員」整段貼上名單。"
          />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-conv-unit`} className={subLabelCls}>
              單位（選填）
            </label>
            <input
              id={`${uid}-conv-unit`}
              type="text"
              autoComplete="off"
              value={value.convenor?.unit || ''}
              onChange={(e) => setConvenor({ unit: e.target.value || undefined })}
              placeholder="選了常用人員會自動帶入"
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor={`${uid}-conv-phone`} className={subLabelCls}>
              聯絡電話（選填）
            </label>
            <input
              id={`${uid}-conv-phone`}
              type="tel"
              inputMode="tel"
              autoComplete="off"
              value={value.convenor?.phone || ''}
              onChange={(e) => setConvenor({ phone: e.target.value || undefined })}
              placeholder="選了常用人員會自動帶入"
              className={`${inputCls} font-mono`}
            />
          </div>
        </div>
        {convPhone && (
          <a
            href={`tel:${convPhone.replace(/[^\d+#]/g, '')}`}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-sky-50 px-3 text-sm font-bold text-sky-900 ring-1 ring-sky-200"
          >
            <Phone className="h-4 w-4" aria-hidden="true" />
            撥打 {value.convenor?.rankName || '承辦人'}：{convPhone}
          </a>
        )}
      </FieldCard>

      {/* 5 與會人員 */}
      <FieldCard num={5} label="與會人員" htmlFor={`${uid}-att`} hint="可點「團體／公差」或「個人」快選，或直接輸入後按加入（多位用「、」分隔）。">
        <TagInput
          id={`${uid}-att`}
          values={value.attendees || []}
          onChange={(next) => patch({ attendees: next })}
          onDraftTextChange={setAttDraftText}
          placeholder="例：各單位公差*2、乙單位公差*9員、上士李大華"
          groupChips={groupChips}
          personChips={attChips}
          isKnown={isKnownAttendee}
          onSavePeople={(names) => {
            importPeople(names.map((n) => ({ rankName: n })));
            touchQuick('attendee', names);
            showFlash(`已存到個人名單：${names.join('、')}`);
          }}
          onSaveGroups={(names) => {
            importGroups(names);
            touchQuick('group', names);
            showFlash(`已存到團體／公差：${names.join('、')}`);
          }}
        />
      </FieldCard>

      {/* 6 攜帶物品：下拉＋數量 */}
      <FieldCard num={6} label="攜帶物品" hint="選物品、填數量，按加入；同一品項再加一次會更新數量。">
        <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_auto]">
          <div className="min-w-0">
            <label htmlFor={`${uid}-carry`} className={subLabelCls}>
              物品
            </label>
            {carryCatalog.length > 0 && (
              <select
                id={`${uid}-carry`}
                value={carrySel}
                onChange={(e) => {
                  const v = e.target.value;
                  setCarrySel(v);
                  setCarryErr('');
                  if (v !== MANUAL) setCarryQty(carryCatalog.find((c) => c.name === v)?.qty || '');
                }}
                className={inputCls}
              >
                <option value="">（選物品）</option>
                {carryCatalog.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                    {c.qty ? `（常用 ${c.qty}）` : ''}
                  </option>
                ))}
                <option value={MANUAL}>＋ 新增物品…</option>
              </select>
            )}
            {carryManual && (
              <input
                id={carryCatalog.length > 0 ? `${uid}-carry-new` : `${uid}-carry`}
                type="text"
                value={carryName}
                onChange={(e) => setCarryName(e.target.value)}
                autoFocus={carrySel === MANUAL}
                autoComplete="off"
                aria-label={carryCatalog.length > 0 ? '新物品名稱' : undefined}
                placeholder="例：筆記本"
                className={`${inputCls} ${carryCatalog.length > 0 ? 'mt-1.5' : ''}`}
              />
            )}
          </div>
          <div>
            <label htmlFor={`${uid}-carry-qty`} className={subLabelCls}>
              數量 <span className="text-red-600">*</span>
            </label>
            <input
              id={`${uid}-carry-qty`}
              type="text"
              value={carryQty}
              onChange={(e) => setCarryQty(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isImeComposing(e)) {
                  e.preventDefault();
                  addCarry();
                }
              }}
              autoComplete="off"
              enterKeyHint="done"
              placeholder="例：2張"
              aria-invalid={carryErr === '請填數量' || undefined}
              className={inputCls}
            />
          </div>
          <div className="col-span-2 sm:col-span-1 sm:self-end">
            <button type="button" onClick={addCarry} className={`${addBtnCls} w-full justify-center`}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              加入
            </button>
          </div>
        </div>
        {carryErr && (
          <p role="alert" className="text-sm font-bold text-red-700">
            ⚠️ {carryErr}
          </p>
        )}
        {carryCatalog.length === 0 && (
          <p className="text-xs text-slate-500">想用下拉選？到「常用儲存 → 🎒 物品」貼上「品項*數量」。</p>
        )}
        {carryPending && (value.carryItems || []).includes(formatCarry(carryPending.name, carryPending.qty)) && (
          <SavePrompt
            text={`「${formatCarry(carryPending.name, carryPending.qty)}」還沒在常用儲存，要存到常用物品嗎？`}
            onSave={() => {
              importCarry([carryPending]);
              showFlash(`已存到常用物品：${carryPending.name}`);
              setCarryPending(null);
            }}
            onSkip={() => setCarryPending(null)}
          />
        )}
        <TagList
          values={value.carryItems || []}
          onRemove={(i) => patch({ carryItems: (value.carryItems || []).filter((_, idx) => idx !== i) })}
        />
      </FieldCard>

      {/* 7 派車 */}
      <FieldCard num={7} label="派車">
        <fieldset>
          <legend className="visually-hidden">是否需要派車</legend>
          <div className="grid grid-cols-2 gap-2">
            {[
              { need: false, label: '不需用車' },
              { need: true, label: '需用車' },
            ].map((opt) => {
              const active = (vehicleStatus !== 'none') === opt.need;
              const activeCls = opt.need
                ? 'border-emerald-700 bg-emerald-600 text-white shadow-sm'
                : 'border-slate-900 bg-slate-900 text-white shadow-sm';
              return (
                <label
                  key={String(opt.need)}
                  className={`flex min-h-[52px] cursor-pointer items-center justify-center rounded-xl border-2 px-3 py-2 text-center text-base font-extrabold transition focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-emerald-600 ${
                    active ? activeCls : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name={`${uid}-veh-need`}
                    value={opt.need ? 'need' : 'none'}
                    checked={active}
                    onChange={() => handleToggleNeedVehicle(opt.need)}
                    className="sr-only"
                  />
                  {opt.label}
                </label>
              );
            })}
          </div>
        </fieldset>

        {vehicleStatus !== 'none' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                className={`inline-flex min-h-[44px] cursor-pointer select-none items-center gap-2 rounded-xl border px-3 py-1.5 text-sm font-extrabold transition ${
                  vehicleStatus === 'plate_tbd'
                    ? 'border-amber-600 bg-amber-100 text-amber-950 ring-1 ring-amber-500 shadow-sm'
                    : 'border-slate-300 bg-slate-50 text-slate-800 hover:border-amber-400 hover:bg-amber-50'
                }`}
              >
                <input
                  type="checkbox"
                  name="vehiclePlateTbd"
                  checked={vehicleStatus === 'plate_tbd'}
                  onChange={handleTogglePlateTbd}
                  className="h-5 w-5 cursor-pointer accent-amber-600"
                />
                <span>車號待補</span>
              </label>
              {vehicleStatus === 'plate_tbd' ? (
                <span className="text-xs font-bold text-amber-900">可不填車號直接儲存</span>
              ) : vehicleStatus === 'pending' ? (
                <span className="text-xs text-slate-600">資料未定可先儲存</span>
              ) : null}
            </div>

            <button
              type="button"
              aria-expanded={vehicleDetailsOpen}
              aria-controls={`${uid}-vehicle-details`}
              onClick={() => {
                const nextOpen = !vehicleDetailsOpen;
                if (nextOpen && vehicles.length === 0) {
                  onChange({ ...withVehicles(value, [blankVehicle()]), needVehicle: true, vehicleStatus });
                }
                setVehicleDetailsOpen(nextOpen);
              }}
              className="flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-left text-sm font-extrabold text-slate-900 transition hover:bg-slate-100"
            >
              <span>車輛明細</span>
              <span className="inline-flex shrink-0 items-center gap-2">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                    vehicleStatus === 'confirmed'
                      ? 'bg-emerald-100 text-emerald-900 ring-1 ring-emerald-400'
                      : 'bg-amber-100 text-amber-950 ring-1 ring-amber-400'
                  }`}
                >
                  {vehicleStatus === 'confirmed' ? '已確認' : vehicleStatus === 'plate_tbd' ? '車號待補' : '暫定'}
                </span>
                {vehicleDetailsOpen ? (
                  <ChevronUp className="h-4 w-4 text-slate-600" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-600" aria-hidden="true" />
                )}
              </span>
            </button>

            {vehicleDetailsOpen && (
              <div id={`${uid}-vehicle-details`} className="space-y-2.5">
                {removedVehicles.length > 0 && (
                  <div
                    role="region"
                    aria-label="回復剛移除的車輛"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-amber-400 bg-amber-50 p-2.5 text-amber-950"
                  >
                    <span className="text-xs font-extrabold sm:text-sm">
                      ↩ 已移除車輛「{removedVehicles[0].vehicle.plate.trim() || '未選車號'}」
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const [latest, ...rest] = removedVehicles;
                          setRemovedVehicles(rest);
                          const nextList = [...vehicles];
                          const insertAt = Math.min(Math.max(0, latest.index), nextList.length);
                          nextList.splice(insertAt, 0, latest.vehicle);
                          onChange({ ...withVehicles(value, nextList), needVehicle: true, vehicleStatus });
                        }}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-slate-900 px-3 text-xs font-extrabold text-white hover:bg-slate-800"
                      >
                        <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                        回復移除
                      </button>
                      <button
                        type="button"
                        onClick={() => setRemovedVehicles((prev) => prev.slice(1))}
                        aria-label="關閉車輛回復提示"
                        className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}

                {dict.vehicles.length === 0 && (
                  <p className="text-xs text-slate-500">
                    想用下拉選車號？到「常用儲存 → 🚗 車輛」貼上「單位/車號/車型」，之後選車號就會自動帶入車型和管理單位。
                  </p>
                )}
                {vehicles.map((v, idx) => {
                  const dup = hasDupCrew(v);
                  const isConfirmedMode = vehicleStatus === 'confirmed';
                  const hit = dictVehicle(v.plate);
                  const manual = dict.vehicles.length === 0 || manualVeh.includes(v.id) || Boolean(v.plate.trim() && !hit);
                  const otherPlates = vehicles.filter((_, i) => i !== idx).map((x) => x.plate.toUpperCase());
                  const needUnitInput = manual || !v.custodianUnit.trim();
                  const needTypeInput = manual || !(v.vehicleType || '').trim();
                  const plateNorm = normalizePlate(v.plate);
                  const incompleteDict = Boolean(hit && (!hit.custodianUnit?.trim() || !hit.vehicleType?.trim()));
                  const askSaveVeh = (manual || incompleteDict) && plateNorm !== '' && (!hit || incompleteDict) && !vehSkip.includes(plateNorm);
                  const canSaveVeh = Boolean(plateNorm && v.custodianUnit.trim() && (v.vehicleType || '').trim());
                  return (
                    <div key={v.id} className="space-y-2.5 rounded-xl border border-slate-300 bg-slate-50 p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-extrabold text-slate-800">第 {idx + 1} 台車</span>
                        <button
                          type="button"
                          onClick={() => {
                            setRemovedVehicles((prev) => [{ index: idx, vehicle: { ...v } }, ...prev]);
                            setVehicleList(vehicles.filter((_, i) => i !== idx));
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-sm font-bold text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          移除
                        </button>
                      </div>

                      {/* 車號：下拉；車型、管理單位自動帶入 */}
                      {dict.vehicles.length > 0 && (
                        <div>
                          <label htmlFor={`${v.id}-plate`} className={subLabelCls}>
                            車號 {isConfirmedMode ? <span className="text-red-600">*</span> : '（選填）'}
                          </label>
                          <select
                            id={`${v.id}-plate`}
                            value={manual ? MANUAL : vehicleStatus === 'plate_tbd' && !v.plate.trim() ? PLATE_TBD : hit?.plate || ''}
                            onChange={(e) => pickPlate(idx, e.target.value)}
                            className={`${inputCls} font-mono`}
                          >
                            <option value="">（選車號）</option>
                            <option value={PLATE_TBD}>車號待補（先不填車號）</option>
                            {dict.vehicles
                              .filter((d) => !otherPlates.includes(d.plate.toUpperCase()))
                              .map((d) => (
                                <option key={d.plate} value={d.plate}>
                                  {d.plate}｜{d.vehicleType || d.purpose || '缺車型'}｜{d.custodianUnit || '缺單位'}
                                </option>
                              ))}
                            <option value={MANUAL}>＋ 新車（不在常用）…</option>
                          </select>
                        </div>
                      )}
                      {!manual && hit && (
                        <p className="rounded-lg bg-white px-3 py-2 text-sm text-slate-800 ring-1 ring-slate-200">
                          {v.icon} 車型：<strong>{v.vehicleType || '（請補填）'}</strong>　🏢 管理單位：
                          <strong>{v.custodianUnit || '（請補填）'}</strong>
                        </p>
                      )}
                      {(manual || needUnitInput || needTypeInput) && (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          {manual && (
                            <div>
                              <label htmlFor={dict.vehicles.length === 0 ? `${v.id}-plate` : `${v.id}-plate-new`} className={subLabelCls}>
                                車號 {isConfirmedMode ? <span className="text-red-600">*</span> : '（選填）'}
                              </label>
                              <input
                                id={dict.vehicles.length === 0 ? `${v.id}-plate` : `${v.id}-plate-new`}
                                type="text"
                                value={v.plate}
                                onChange={(e) => handlePlateInputChange(idx, e.target.value)}
                                autoCapitalize="characters"
                                autoCorrect="off"
                                spellCheck={false}
                                autoComplete="off"
                                placeholder={vehicleStatus === 'plate_tbd' ? '車號待補（輸入車號即補齊）' : '例：AB-1234'}
                                className={`${inputCls} font-mono`}
                              />
                            </div>
                          )}
                          {needTypeInput && (
                            <div>
                              <label htmlFor={`${v.id}-type`} className={subLabelCls}>
                                車型（選填）
                              </label>
                              <input
                                id={`${v.id}-type`}
                                type="text"
                                value={v.vehicleType || ''}
                                onChange={(e) => updateVehicle(idx, { vehicleType: e.target.value, icon: vehicleIconFor(e.target.value) })}
                                autoComplete="off"
                                placeholder="例：小客車"
                                className={inputCls}
                              />
                            </div>
                          )}
                          {needUnitInput && (
                            <div>
                              <label htmlFor={`${v.id}-unit`} className={subLabelCls}>
                                管理單位 {isConfirmedMode ? <span className="text-red-600">*</span> : '（選填）'}
                              </label>
                              <input
                                id={`${v.id}-unit`}
                                type="text"
                                value={v.custodianUnit}
                                onChange={(e) => updateVehicle(idx, { custodianUnit: e.target.value, operatingUnit: e.target.value })}
                                autoComplete="off"
                                placeholder="例：甲單位"
                                className={inputCls}
                              />
                            </div>
                          )}
                        </div>
                      )}
                      {askSaveVeh && (
                        <SavePrompt
                          text={
                            incompleteDict
                              ? `車號「${plateNorm}」在常用儲存缺車型或單位，要補存起來嗎？`
                              : `車號「${plateNorm}」還沒在常用儲存，要存到常用車輛嗎？`
                          }
                          note={canSaveVeh ? undefined : '要存到常用，單位、車號、車型三樣都要填。'}
                          saveDisabled={!canSaveVeh}
                          saveLabel="💾 存到常用車輛"
                          onSave={() => {
                            importVehicles([{ unit: v.custodianUnit.trim(), plate: plateNorm, vehicleType: (v.vehicleType || '').trim() }]);
                            setManualVeh((m) => m.filter((x) => x !== v.id));
                            updateVehicle(idx, { plate: plateNorm });
                            showFlash(`已存到常用車輛：${plateNorm}`);
                          }}
                          onSkip={() => setVehSkip((s) => [...s, plateNorm])}
                        />
                      )}

                      {/* 車長／駕駛（選填）：詢問是否用常用名單 */}
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div>
                          <label htmlFor={`${v.id}-cmd`} className={subLabelCls}>
                            車長（選填）
                          </label>
                          <QuickField
                            id={`${v.id}-cmd`}
                            value={v.commander}
                            onChange={(n) => updateVehicle(idx, { commander: n })}
                            chips={crewChips}
                            isKnown={isKnownPerson}
                            onSave={(n) => savePerson(n, 'crew')}
                            saveWhat="人員"
                            ask
                            askQuestion="要用常用名單選車長嗎？"
                            placeholder="輸入車長或開啟快選"
                            exclude={[v.driver]}
                            invalid={dup}
                            describedBy={dup ? `${v.id}-dup` : undefined}
                          />
                        </div>
                        <div>
                          <label htmlFor={`${v.id}-drv`} className={subLabelCls}>
                            駕駛（選填）
                          </label>
                          <QuickField
                            id={`${v.id}-drv`}
                            value={v.driver}
                            onChange={(n) => updateVehicle(idx, { driver: n })}
                            chips={crewChips}
                            isKnown={isKnownPerson}
                            onSave={(n) => savePerson(n, 'crew')}
                            saveWhat="人員"
                            ask
                            askQuestion="要用常用名單選駕駛嗎？"
                            placeholder="輸入駕駛或開啟快選"
                            exclude={[v.commander]}
                            invalid={dup}
                            describedBy={dup ? `${v.id}-dup` : undefined}
                          />
                        </div>
                      </div>
                      {dup && (
                        <p id={`${v.id}-dup`} role="alert" className="text-sm font-bold text-red-700">
                          ⚠️ 車長與駕駛不能是同一人
                        </p>
                      )}

                      {/* 🚩集合點／➡️ 前往地點：已確認時必填，暫定時選填 */}
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div>
                          <label htmlFor={`${v.id}-asm`} className={subLabelCls}>
                            🚩集合點 {isConfirmedMode ? <span className="text-red-600">*</span> : '（選填）'}
                          </label>
                          <QuickField
                            id={`${v.id}-asm`}
                            value={v.assemblyPoint || ''}
                            onChange={(l) => updateVehicle(idx, { assemblyPoint: l })}
                            chips={locChips}
                            isKnown={isKnownLoc}
                            onSave={savePlace}
                            saveWhat="地點"
                            ask
                            askQuestion="要用常用地點選集合點嗎？"
                            exclude={[v.destination || '']}
                            placeholder="例：甲營區－大門口"
                          />
                        </div>
                        <div>
                          <label htmlFor={`${v.id}-dest`} className={subLabelCls}>
                            ➡️ 前往地點 {isConfirmedMode ? <span className="text-red-600">*</span> : '（選填）'}
                          </label>
                          <QuickField
                            id={`${v.id}-dest`}
                            value={v.destination || ''}
                            onChange={(l) => updateVehicle(idx, { destination: l })}
                            chips={locChips}
                            isKnown={isKnownLoc}
                            onSave={savePlace}
                            saveWhat="地點"
                            ask
                            askQuestion="要用常用地點選前往地點嗎？"
                            exclude={[v.assemblyPoint || '']}
                            placeholder="例：某某賣場"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
                {vehicleConfirmErrs.length > 0 && (
                  <ul
                    role="alert"
                    className="space-y-1 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-bold text-red-800"
                  >
                    {vehicleConfirmErrs.map((er) => (
                      <li key={er}>⚠️ {er}</li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5">
                  <button
                    type="button"
                    onClick={addVehicleRow}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border-2 border-dashed border-slate-400 px-3.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {vehicles.length === 0 ? '新增車輛資料' : '再加一台車'}
                  </button>
                  {vehicleStatus === 'confirmed' ? (
                    <button
                      type="button"
                      onClick={handleRevertVehiclePending}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-amber-400 bg-amber-50 px-3.5 text-sm font-extrabold text-amber-950 hover:bg-amber-100"
                    >
                      改回暫定
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleConfirmVehicleDetails}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700 sm:flex-none"
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      確認車輛資料
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </FieldCard>

      {/* 備註（選填、多行） */}
      <FieldCard label="備註（選填）" htmlFor={`${uid}-remark`} hint="可換行輸入多行；有填才會放在這筆輸出文字的最後。">
        <textarea
          id={`${uid}-remark`}
          rows={3}
          value={value.remark || ''}
          onChange={(e) => onChange({ ...value, remark: e.target.value })}
          placeholder={'例：0750 於集合場完成集合\n著運動服、攜帶水壺'}
          className="min-h-[96px] w-full rounded-xl border border-slate-400 bg-white p-3 text-base leading-relaxed text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-600"
        />
      </FieldCard>

      {/* 撞期提醒 */}
      {conflicts.length > 0 && (
        <section
          aria-label="撞期提醒"
          className="space-y-1.5 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-amber-950"
        >
          <div className="flex items-center gap-2 font-extrabold">
            <AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden="true" />
            撞期提醒（{conflicts.length}）— 仍可儲存，請自行確認
          </div>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {conflicts.slice(0, 5).map((c) => (
              <li key={c.id}>
                <strong>{c.title}</strong>
                {c.detail ? `：${c.detail}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* LINE 預覽 */}
      <section className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            aria-expanded={showPreview}
            className="flex min-h-[44px] flex-1 items-center justify-between text-left text-sm font-extrabold text-emerald-950"
          >
            LINE 訊息預覽（統一格式）
            {showPreview ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={async () => {
              const ok = await copyText(lineText);
              if (ok) {
                setCopiedPreview(true);
                window.setTimeout(() => setCopiedPreview(false), 2000);
              }
            }}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl bg-emerald-700 px-3 text-xs font-extrabold text-white hover:bg-emerald-800"
          >
            {copiedPreview ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            {copiedPreview ? '已複製 LINE' : '一鍵複製 LINE'}
          </button>
        </div>
        {showPreview && (
          <pre className="mt-2 whitespace-pre-wrap rounded-xl border border-emerald-200 bg-white p-3.5 font-sans text-sm leading-relaxed text-slate-900">
            {lineText}
          </pre>
        )}
      </section>

      {/* 錯誤與提示 */}
      <div id={`${uid}-errors`} tabIndex={-1} role="alert" aria-live="assertive">
        {errors.length > 0 && (
          <ul className="space-y-1 rounded-xl border-2 border-red-300 bg-red-50 p-3 text-sm font-bold text-red-800">
            {errors.map((er) => (
              <li key={er}>⚠️ {er}</li>
            ))}
          </ul>
        )}
      </div>
      <p role="status" className="min-h-[1.25rem] text-sm font-bold text-emerald-800">
        {flash}
      </p>

      {/* 動作列 */}
      <div className={`sticky z-10 space-y-2 ${inModal ? 'bottom-0' : 'editor-action-bar'} rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-elevated backdrop-blur`}>
        {!templateOnly && (
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-bold text-slate-700">
            <input
              type="checkbox"
              checked={saveAsTemplate}
              onChange={(e) => setSaveAsTemplate(e.target.checked)}
              className="h-5 w-5 accent-amber-500"
            />
            ⭐ 同時存成常用行程（之後可一鍵帶入）
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 text-base font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
          >
            {submitting ? '儲存中…' : submitLabel}
          </button>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[52px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700"
            >
              取消
            </button>
          )}
        </div>
      </div>
    </form>
  );
};

// ───────────────────────── 編輯彈窗 ─────────────────────────
export const UnifiedEditorModal: React.FC<{
  open: boolean;
  initialItem: ScheduleItem | null;
  dayItems: ScheduleItem[];
  title: string;
  submitLabel?: string;
  onClose: () => void;
  onSave: (finalItem: ScheduleItem) => Promise<void> | void;
  /** 編輯既有會議／行程時提供「移到其他日期」（只換日期，保留原起訖時間及其他內容） */
  onMoveToDate?: (targetDate: string) => Promise<void>;
  /** 編輯既有會議／行程時提供切換至「延續（保留原日）」模式 */
  onOpenExtend?: () => void;
  /** 新增行程／會議時於表單最上方顯示「行程日期」月曆選擇欄位 */
  allowDatePick?: boolean;
  /** 目前日表所選日期（預設帶入） */
  defaultDate?: string;
  templateOnly?: boolean;
}> = ({
  open,
  initialItem,
  dayItems,
  title,
  submitLabel = '💾 儲存',
  onClose,
  onSave,
  onMoveToDate,
  onOpenExtend,
  allowDatePick = false,
  defaultDate,
  templateOnly = false,
}) => {
  const moveId = useId();
  const [draft, setDraft] = useState<ScheduleItem | null>(null);
  const [pickedDayState, setPickedDayState] = useState<{
    date: string;
    items: ScheduleItem[];
    approvedByName?: string;
  } | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveStep, setMoveStep] = useState<'pick' | 'confirm'>('pick');
  const [moveTargetDate, setMoveTargetDate] = useState('');
  const [moveError, setMoveError] = useState('');
  const [moving, setMoving] = useState(false);
  const moveInFlightRef = useRef(false);

  useEffect(() => {
    setDraft(initialItem ? normalizeForEdit(initialItem) : null);
    setPickedDayState(null);
    setMoveOpen(false);
    setMoveStep('pick');
    setMoveError('');
    setMoving(false);
    moveInFlightRef.current = false;
    if (initialItem?.date) {
      setMoveTargetDate(dayjs(initialItem.date).add(1, 'day').format('YYYY-MM-DD'));
    } else {
      setMoveTargetDate('');
    }
  }, [initialItem, open]);

  useEffect(() => {
    if (!open || !allowDatePick || templateOnly || !draft?.date) return;
    const targetDate = draft.date;
    if (targetDate === initialItem?.date) return;
    let active = true;
    void Promise.all([fetchDailyScheduleItems(targetDate), fetchDailyScheduleDoc(targetDate)])
      .then(([targetItems, targetDoc]) => {
        if (!active) return;
        setPickedDayState({
          date: targetDate,
          items: targetItems,
          approvedByName: targetDoc.approval?.approvedByName,
        });
      })
      .catch(() => {
        if (!active) return;
        setPickedDayState({ date: targetDate, items: [] });
      });
    return () => {
      active = false;
    };
  }, [open, allowDatePick, templateOnly, draft?.date, initialItem?.date]);

  const effectiveDayItems =
    allowDatePick && draft?.date && draft.date !== initialItem?.date
      ? pickedDayState?.date === draft.date
        ? pickedDayState.items
        : []
      : dayItems;

  const pickedApprovedByName =
    allowDatePick && draft?.date && pickedDayState?.date === draft.date
      ? pickedDayState.approvedByName
      : undefined;

  const origUnified = useMemo(() => (initialItem ? toUnified(initialItem) : null), [initialItem]);
  const origCleanTitle = useMemo(() => {
    if (!initialItem || !origUnified) return '';
    return (
      stripDuplicateLeadingTime(initialItem.title || '', origUnified.startTime, origUnified.endTime) ||
      initialItem.title ||
      '（未填名稱）'
    ).trim();
  }, [initialItem, origUnified]);

  const quickTargetDates = useMemo(() => {
    if (!initialItem?.date || !/^\d{4}-\d{2}-\d{2}$/.test(initialItem.date)) return [];
    const base = dayjs(initialItem.date);
    return [
      { label: '+1 日', date: base.add(1, 'day').format('YYYY-MM-DD') },
      { label: '+2 日', date: base.add(2, 'day').format('YYYY-MM-DD') },
      { label: '+3 日', date: base.add(3, 'day').format('YYYY-MM-DD') },
      { label: '+7 日', date: base.add(7, 'day').format('YYYY-MM-DD') },
    ];
  }, [initialItem]);

  const validTargetDate =
    Boolean(initialItem?.date) &&
    /^\d{4}-\d{2}-\d{2}$/.test(moveTargetDate) &&
    moveTargetDate !== initialItem?.date;

  const handleConfirmMove = async () => {
    if (!initialItem || !onMoveToDate || !validTargetDate || moveInFlightRef.current) return;
    moveInFlightRef.current = true;
    setMoving(true);
    setMoveError('');
    try {
      await onMoveToDate(moveTargetDate);
    } catch (err) {
      setMoveError(
        err instanceof Error && err.message
          ? err.message
          : '移動失敗：無法寫入目標日期，原日期項目與目標日既有資料皆未變動。'
      );
    } finally {
      moveInFlightRef.current = false;
      setMoving(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={() => {
        if (!moving) onClose();
      }}
      allowLightDismiss={!moving}
      title={title}
      maxWidthClass="w-full max-w-2xl"
    >
      {draft && (
        <div className="space-y-4">
          {initialItem && onMoveToDate && !templateOnly && origUnified && (
            <section
              aria-label="移到其他日期"
              className="rounded-2xl border-2 border-indigo-300 bg-indigo-50/75 p-3.5 text-slate-900"
            >
              {!moveOpen ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-extrabold text-indigo-950">
                      跨日安排：移轉（取消原日）或延續（保留原日）
                    </p>
                    <p className="text-xs font-semibold text-slate-700">
                      完整保留原起訖時間（{origUnified.timeLabel}）及其他內容。
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {onOpenExtend && (
                      <button
                        type="button"
                        onClick={onOpenExtend}
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[#0b7a63] px-3.5 text-sm font-extrabold text-white shadow-sm hover:bg-[#086350]"
                      >
                        延續（保留原日）
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMoveOpen(true);
                        setMoveStep('pick');
                        setMoveError('');
                      }}
                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-indigo-700 px-3.5 text-sm font-extrabold text-white shadow-sm hover:bg-indigo-800"
                    >
                      <Calendar className="h-4 w-4" aria-hidden="true" />
                      移轉（取消原日）
                    </button>
                  </div>
                </div>
              ) : moveStep === 'pick' ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-extrabold text-indigo-950">
                      📅 移到其他日期（步驟 1／2：選擇目標日期）
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setMoveOpen(false);
                        setMoveError('');
                      }}
                      className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      收合
                    </button>
                  </div>

                  <div className="rounded-xl border border-indigo-200 bg-white p-2.5 text-xs font-semibold text-slate-700">
                    <div>
                      來源日期：
                      <strong className="font-mono text-sm font-extrabold text-slate-950">
                        {dayjs(initialItem.date).format('YYYY/MM/DD（dd）')}
                      </strong>
                    </div>
                    <div className="mt-0.5">
                      保留原時間與名稱：
                      <strong className="text-slate-950">
                        {KIND_META[origUnified.kind].icon} {origUnified.timeLabel} {origCleanTitle}
                      </strong>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor={`${moveId}-target-date`}
                      className="mb-1 block text-xs font-extrabold text-slate-900"
                    >
                      選擇要移往的目標日期
                    </label>
                    <input
                      id={`${moveId}-target-date`}
                      name="moveTargetDate"
                      type="date"
                      value={moveTargetDate}
                      onChange={(e) => {
                        setMoveTargetDate(e.target.value);
                        setMoveError('');
                      }}
                      className="min-h-[48px] w-full rounded-xl border border-indigo-400 bg-white px-3 font-mono text-base font-bold text-slate-900"
                    />
                  </div>

                  {quickTargetDates.length > 0 && (
                    <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="快捷目標日期">
                      {quickTargetDates.map((q) => {
                        const active = moveTargetDate === q.date;
                        return (
                          <button
                            key={q.date}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              setMoveTargetDate(q.date);
                              setMoveError('');
                            }}
                            className={`min-h-[42px] rounded-xl border px-2 text-xs font-extrabold transition ${
                              active
                                ? 'border-indigo-700 bg-indigo-700 text-white'
                                : 'border-slate-300 bg-white text-slate-800 hover:bg-indigo-50'
                            }`}
                          >
                            <span className="block">{q.label}</span>
                            <span className="block font-mono text-[11px] opacity-90">
                              {dayjs(q.date).format('MM/DD')}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {moveTargetDate === initialItem.date && (
                    <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950">
                      ⚠️ 目標日期不能與來源日期（{dayjs(initialItem.date).format('MM/DD')}）相同，請選擇其他日期。
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={!validTargetDate}
                      onClick={() => {
                        setMoveError('');
                        setMoveStep('confirm');
                      }}
                      className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-indigo-700 px-4 text-sm font-extrabold text-white shadow-sm hover:bg-indigo-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                    >
                      下一步：確認來源與目標日期
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <h2 className="text-sm font-extrabold text-indigo-950">
                    📅 移到其他日期（步驟 2／2：確認來源與目標日期）
                  </h2>

                  <div className="rounded-xl border-2 border-indigo-400 bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="block text-xs font-bold text-slate-600">來源日期（移出並留異動提示）</span>
                        <strong className="font-mono text-base font-extrabold text-slate-950">
                          {dayjs(initialItem.date).format('YYYY/MM/DD（dd）')}
                        </strong>
                      </div>
                      <ArrowRight className="h-5 w-5 shrink-0 text-indigo-700" aria-hidden="true" />
                      <div>
                        <span className="block text-xs font-bold text-emerald-700">目標日期（只新增一筆、不覆蓋）</span>
                        <strong className="font-mono text-base font-extrabold text-emerald-900">
                          {dayjs(moveTargetDate).format('YYYY/MM/DD（dd）')}
                        </strong>
                      </div>
                    </div>
                    <p className="mt-2 border-t border-slate-100 pt-2 text-xs font-semibold leading-relaxed text-slate-700">
                      只換日期，保留原起訖時間與完整內容：
                      <strong className="ml-1 text-slate-950">
                        {KIND_META[origUnified.kind].icon} {origUnified.timeLabel} {origCleanTitle}
                      </strong>
                    </p>
                  </div>

                  {moveError && (
                    <div
                      role="alert"
                      className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-xs font-extrabold leading-relaxed text-red-900"
                    >
                      ⛔ {moveError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={moving}
                      onClick={() => {
                        setMoveError('');
                        setMoveStep('pick');
                      }}
                      className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      返回重選日期
                    </button>
                    <button
                      type="button"
                      disabled={moving || !validTargetDate}
                      onClick={() => void handleConfirmMove()}
                      className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {moving
                        ? '移動中…'
                        : `✅ 確認移到 ${dayjs(moveTargetDate).format('MM/DD（dd）')}`}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          <UnifiedEditorForm
            key={`${draft.id}-${initialItem?.updatedAt ?? 0}`}
            value={draft}
            onChange={setDraft}
            dayItems={effectiveDayItems}
            submitLabel={submitLabel}
            allowDatePick={allowDatePick && !templateOnly}
            defaultDate={defaultDate || initialItem?.date}
            dateHelperText={
              pickedApprovedByName && draft.date ? (
                <p className="rounded-xl bg-slate-900 px-3 py-2 text-xs font-extrabold text-amber-300">
                  📌 {dayjs(draft.date).format('MM/DD（dd）')} 工管表已核定（最後審核人：{pickedApprovedByName}）：儲存後將直接上表並標示【NEW】。
                </p>
              ) : undefined
            }
            onSubmit={async (f) => {
              await onSave(f);
              onClose();
            }}
            onCancel={onClose}
            inModal
            templateOnly={templateOnly}
          />
        </div>
      )}
    </ModalDialog>
  );
};
