import React, { useEffect, useId, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Plus, Star, Trash2, X } from 'lucide-react';
import {
  addStringItemToDict,
  getCarryOptions,
  getPersonalDictionary,
  subscribePersonalDictionary,
  upsertPersonInDict,
  upsertVehicleInDict,
} from '../services/personalDictService';
import type { ItemKind, PersonalDictionary, SavedItemTemplate, ScheduleItem, VehicleEntry } from '../types/schedule';
import { checkCandidateConflicts, normalizePersonKey } from '../utils/conflictEngine';
import { formatSingleItemToLine, getSmartLocationLabels } from '../utils/lineFormatter';
import { takePendingPick, type FavPick } from '../utils/favBridge';
import {
  clearTimeConfirmWarnings,
  computeEndTime,
  hhmmToInput,
  inputToHhmm,
  KIND_META,
  normalizeForEdit,
  splitMulti,
} from '../utils/unified';
import { ModalDialog } from './ModalDialog';

// ───────────────────────── 共用樣式 ─────────────────────────
const inputCls =
  'min-h-[48px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-600';
const addBtnCls =
  'inline-flex min-h-[48px] shrink-0 items-center gap-1 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white hover:bg-slate-800';

/** 依「常用儲存 → 下拉選項」的營區清單動態比對「營區－位置」前綴 */
function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function buildCampPrefixRe(camps: string[]): RegExp | null {
  const list = camps.map((c) => c.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  if (list.length === 0) return null;
  return new RegExp(`^(${list.map(escapeRe).join('|')})\\s*[－\\-—:：]\\s*`);
}
/** 下拉選單：清單＋目前值（目前值不在清單時仍保留，避免被清掉） */
function withCurrent(list: string[], current?: string): string[] {
  const c = (current || '').trim();
  return c && !list.includes(c) ? [...list, c] : list;
}
/** 起訖時間 → 分鐘數（結束須晚於開始，否則回傳 undefined） */
function spanMinutes(start: string, end: string): number | undefined {
  if (!/^\d{4}$/.test(start) || !/^\d{4}$/.test(end)) return undefined;
  const s = Number(start.slice(0, 2)) * 60 + Number(start.slice(2));
  const e = Number(end.slice(0, 2)) * 60 + Number(end.slice(2));
  return e > s ? e - s : undefined;
}

type Opt = { value: string; label?: string };
const MANUAL = '__manual__';

/** 車型 → 圖示：名稱含「大／卡／貨」或 🚛 用 🚛，其餘 🚗 */
export function vehicleIconForType(type?: string): '🚗' | '🚛' {
  return /🚛|大|卡|貨/.test(type || '') ? '🚛' : '🚗';
}

/**
 * 單選下拉：選項來自「常用儲存」清單；最後一項「✏️ 手動輸入…」可自己打字。
 * 目前值不在清單裡時自動切到手動輸入，不會被清掉。
 */
const DictSelect: React.FC<{
  id: string;
  value: string;
  options: Opt[];
  onChange: (v: string) => void;
  exclude?: string[];
  placeholder?: string;
  emptyLabel?: string;
  mono?: boolean;
  upper?: boolean;
  invalid?: boolean;
  describedBy?: string;
  listName?: string;
}> = ({ id, value, options, onChange, exclude = [], placeholder, emptyLabel = '（不填）', mono, upper, invalid, describedBy, listName = '常用儲存' }) => {
  const [manual, setManual] = useState(false);
  const ex = new Set(exclude.map((x) => x.trim()).filter((x) => x && x !== value));
  const seen = new Set<string>();
  const opts = options.filter((o) => {
    if (!o.value || seen.has(o.value) || ex.has(o.value)) return false;
    seen.add(o.value);
    return true;
  });
  const inList = opts.some((o) => o.value === value);
  const showManual = manual || (value.trim() !== '' && !inList) || opts.length === 0;
  const textInput = (
    <input
      id={opts.length === 0 ? id : `${id}-manual`}
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      autoFocus={manual && opts.length > 0}
      autoComplete="off"
      autoCapitalize={upper ? 'characters' : undefined}
      autoCorrect={upper ? 'off' : undefined}
      spellCheck={upper ? false : undefined}
      aria-label={opts.length === 0 ? undefined : '手動輸入'}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      placeholder={placeholder}
      className={`${inputCls} ${mono ? 'font-mono' : ''}`}
    />
  );
  if (opts.length === 0) {
    return (
      <div className="space-y-1">
        {textInput}
        <p className="text-xs text-slate-500">想用下拉選？到「{listName}」設定清單（一行一個）。</p>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <select
        id={id}
        value={showManual ? MANUAL : value}
        onChange={(e) => {
          const v = e.target.value;
          if (v === MANUAL) {
            setManual(true);
            return;
          }
          setManual(false);
          onChange(v);
        }}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={`${inputCls} ${mono ? 'font-mono' : ''}`}
      >
        <option value="">{emptyLabel}</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label || o.value}
          </option>
        ))}
        <option value={MANUAL}>✏️ 手動輸入…</option>
      </select>
      {showManual && textInput}
    </div>
  );
};

/** 多選用：「＋ 從清單加入…」下拉，選了就加進清單並回到預設 */
const AddSelect: React.FC<{
  id?: string;
  options: Opt[];
  exclude?: string[];
  onAdd: (v: string) => void;
  label?: string;
}> = ({ id, options, exclude = [], onAdd, label = '＋ 從常用清單加入…' }) => {
  const ex = new Set(exclude);
  const seen = new Set<string>();
  const opts = options.filter((o) => {
    if (!o.value || seen.has(o.value) || ex.has(o.value)) return false;
    seen.add(o.value);
    return true;
  });
  if (opts.length === 0) return null;
  return (
    <select
      id={id}
      value=""
      aria-label={label}
      onChange={(e) => {
        if (e.target.value) onAdd(e.target.value);
      }}
      className={`${inputCls} border-sky-300 bg-sky-50 font-semibold text-sky-950`}
    >
      <option value="">{label}</option>
      {opts.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label || o.value}
        </option>
      ))}
    </select>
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

/** 送出前整理為最終統一格式（直接上表，不設審核） */
export function finalizeItem(v: ScheduleItem): ScheduleItem {
  const kind: ItemKind = v.kind ?? 'task';
  const host = v.host?.rankName?.trim() || '';
  const vehicles = getVehicles(v)
    .filter((x) => x.plate.trim())
    .map((x) => ({
      ...x,
      plate: x.plate.trim().toUpperCase(),
      commander: x.commander.trim(),
      driver: x.driver.trim(),
      assemblyPoint: (x.assemblyPoint || '').trim() || undefined,
      destination: (x.destination || '').trim() || undefined,
      vehicleType: (x.vehicleType || '').trim() || undefined,
      operatingUnit: x.operatingUnit || x.custodianUnit,
    }));
  const icon =
    kind === 'meeting'
      ? '📌'
      : v.categoryIcon === '📌' || v.categoryIcon === '▪️'
        ? '📋'
        : v.categoryIcon || '📋';
  const convenorName = v.convenor?.rankName?.trim() || '';

  return {
    ...withVehicles(v, v.needVehicle ? vehicles : []),
    kind,
    categoryIcon: icon,
    title: v.title.trim(),
    endTime: v.isTBD || !spanMinutes(v.startTime, v.endTime) ? '' : v.endTime,
    durationMinutes: v.isTBD ? undefined : spanMinutes(v.startTime, v.endTime),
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
    diagnosticWarnings: v.isTBD ? v.diagnosticWarnings : clearTimeConfirmWarnings(v.diagnosticWarnings),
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
      durationMinutes: f.durationMinutes,
      routeMode: f.routeMode,
      locations: f.locations,
      host: f.host,
      convenor: f.convenor,
      attendees: f.attendees,
      carryItems: f.carryItems,
      needVehicle: f.needVehicle,
      vehicleGroups: f.vehicleGroups,
      remark: f.remark,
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

const TagInput: React.FC<{
  id: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  listId?: string;
  suggestions?: string[];
}> = ({ id, values, onChange, placeholder, listId, suggestions = [] }) => {
  const [text, setText] = useState('');
  const add = (raw = text) => {
    const parts = splitMulti(raw);
    if (parts.length === 0) return;
    onChange(Array.from(new Set([...values, ...parts])));
    setText('');
  };
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => add()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isImeComposing(e)) {
              e.preventDefault();
              add();
            }
          }}
          enterKeyHint="done"
          list={listId}
          autoComplete="off"
          placeholder={placeholder}
          className={inputCls}
        />
        <button type="button" onClick={() => add()} className={addBtnCls}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          加入
        </button>
      </div>
      <AddSelect
        id={`${id}-pick`}
        options={suggestions.map((v) => ({ value: v }))}
        exclude={values}
        onAdd={(v) => onChange(Array.from(new Set([...values, v])))}
      />
      <TagList values={values} onRemove={(i) => onChange(values.filter((_, idx) => idx !== i))} />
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
  /** 「＋常用」：前往常用儲存（由父層保存草稿並切換頁面） */
  onOpenFavorites?: () => void;
}

export const UnifiedEditorForm: React.FC<UnifiedEditorFormProps> = ({
  value,
  onChange,
  dayItems,
  submitLabel,
  onSubmit,
  onCancel,
  inModal = false,
  onOpenFavorites,
}) => {
  const uid = useId();
  const [dict, setDict] = useState<PersonalDictionary>(() => getPersonalDictionary());
  const [camp, setCamp] = useState('');
  const [spot, setSpot] = useState('');
  const [showPreview, setShowPreview] = useState(true);
  const [autoLearn, setAutoLearn] = useState(true);
  const [errors, setErrors] = useState<string[]>([]);
  const [flash, setFlash] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => subscribePersonalDictionary(() => setDict(getPersonalDictionary())), []);

  const kind: ItemKind = value.kind ?? 'task';
  const vehicles = getVehicles(value);
  const finalPreview = useMemo(() => finalizeItem(value), [value]);
  const lineText = useMemo(
    () => formatSingleItemToLine(finalPreview, { includePhone: true, compact: false }),
    [finalPreview]
  );
  const conflicts = useMemo(
    () => checkCandidateConflicts(finalPreview, dayItems).filter((c) => c.severity !== 'info'),
    [finalPreview, dayItems]
  );

  const patch = (p: Partial<ScheduleItem>) => {
    const next = { ...value, ...p };
    // 起訖時間由使用者直接填；持續時間只在內部推算（拖曳調整時間時保持長度）
    next.durationMinutes = next.isTBD ? undefined : spanMinutes(next.startTime, next.endTime);
    onChange(next);
  };

  const showFlash = (msg: string) => {
    setFlash(msg);
    window.setTimeout(() => setFlash(''), 2400);
  };

  // ── 地點 ──
  const campOptions = dict.camps || [];
  const unitOptions = dict.units || [];
  const campRe = buildCampPrefixRe(campOptions);
  const addLocation = (raw: string, forceCamp?: string | null) => {
    const clean = raw.trim();
    if (!clean) return;
    const prefix = forceCamp === null ? '' : (forceCamp ?? camp);
    const m = campRe ? clean.match(campRe) : null;
    const canonical = m
      ? `${m[1]}－${clean.slice(m[0].length).trim()}`
      : prefix
        ? `${prefix}－${clean}`
        : clean;
    if (value.locations.includes(canonical)) return;
    patch({ locations: [...value.locations, canonical] });
    setSpot('');
  };

  // ── 承辦人 ──
  const setConvenor = (p: Partial<NonNullable<ScheduleItem['convenor']>>) => {
    patch({ convenor: { rankName: '', ...value.convenor, ...p } });
  };
  const onConvenorName = (name: string) => {
    const hit = dict.people.find((x) => x.rankName === name.trim());
    setConvenor({
      rankName: name,
      ...(hit ? { unit: hit.unit || value.convenor?.unit, phone: value.convenor?.phone || hit.phone } : {}),
    });
  };

  // ── 車輛 ──
  const setVehicleList = (list: VehicleEntry[]) => onChange(withVehicles(value, list));
  const updateVehicle = (idx: number, p: Partial<VehicleEntry>) => {
    const list = vehicles.map((v, i) => (i === idx ? { ...v, ...p } : v));
    setVehicleList(list);
  };
  const onPlateChange = (idx: number, plate: string) => {
    const hit = dict.vehicles.find((x) => x.plate.toUpperCase() === plate.trim().toUpperCase());
    const cur = vehicles[idx];
    updateVehicle(
      idx,
      hit
        ? {
            plate,
            icon: cur?.vehicleType ? vehicleIconForType(cur.vehicleType) : hit.icon,
            purpose: hit.purpose || '',
            custodianUnit: hit.custodianUnit || cur?.custodianUnit || '',
            operatingUnit: hit.custodianUnit || cur?.operatingUnit || '',
            note: hit.note,
          }
        : { plate }
    );
  };
  const addDictVehicle = (plate: string, turnOnNeed = false) => {
    const hit = dict.vehicles.find((x) => x.plate === plate);
    if (!hit || vehicles.some((v) => v.plate.toUpperCase() === plate.toUpperCase())) {
      if (turnOnNeed && !value.needVehicle) patch({ needVehicle: true });
      return;
    }
    const emptyIdx = vehicles.findIndex((v) => !v.plate.trim());
    const entry = blankVehicle({
      plate: hit.plate,
      icon: hit.icon,
      purpose: hit.purpose || '',
      custodianUnit: hit.custodianUnit,
      operatingUnit: hit.custodianUnit,
      note: hit.note,
    });
    const list = emptyIdx >= 0 ? vehicles.map((v, i) => (i === emptyIdx ? { ...entry, id: v.id } : v)) : [...vehicles, entry];
    onChange({ ...withVehicles(value, list), needVehicle: turnOnNeed ? true : value.needVehicle });
  };

  // ── 常用行程套用 ──
  const applyTemplate = (t: SavedItemTemplate) => {
    const tpl = JSON.parse(JSON.stringify(t.item)) as Partial<ScheduleItem>;
    const tplVehicles = (tpl.vehicleGroups || []).flatMap((g) => g.vehicles || []).map((v) => ({
      ...v,
      id: `veh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    }));
    const merged: ScheduleItem = normalizeForEdit({
      ...value,
      ...tpl,
      id: value.id,
      date: value.date,
      source: value.source,
      createdAt: value.createdAt,
    } as ScheduleItem);
    const next = withVehicles(merged, tplVehicles);
    next.endTime = tpl.endTime || computeEndTime(next.startTime, next.durationMinutes);
    next.durationMinutes = spanMinutes(next.startTime, next.endTime);
    onChange(next);
    showFlash(`已帶入常用行程「${t.name}」，請確認時間與人員`);
  };

  // ── 從「常用儲存」挑選後帶回 ──
  const applyPick = (pick: FavPick) => {
    switch (pick.type) {
      case 'template': {
        const t = (dict.savedItems || []).find((x) => x.id === pick.id);
        if (t) applyTemplate(t);
        break;
      }
      case 'person': {
        const hit = dict.people.find((x) => x.rankName === pick.name);
        if (pick.role === 'convenor') {
          setConvenor({ rankName: pick.name, unit: hit?.unit, phone: hit?.phone });
        } else if (pick.role === 'host') {
          patch({ host: { ...value.host, rankName: pick.name } });
        } else {
          patch({ attendees: Array.from(new Set([...(value.attendees || []), pick.name])) });
        }
        showFlash(`已帶入「${pick.name}」`);
        break;
      }
      case 'vehicle':
        addDictVehicle(pick.plate, true);
        showFlash(`已帶入車號「${pick.plate}」`);
        break;
      case 'location':
        addLocation(pick.value, null);
        showFlash(`已帶入地點「${pick.value}」`);
        break;
      case 'carry':
        patch({ carryItems: Array.from(new Set([...(value.carryItems || []), pick.value])) });
        showFlash(`已帶入「${pick.value}」`);
        break;
      default:
        break;
    }
  };

  useEffect(() => {
    const pick = takePendingPick();
    if (pick) applyPick(pick);
    // 只在表單掛載時處理一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const learnToDict = (f: ScheduleItem) => {
    for (const loc of f.locations) addStringItemToDict('locations', loc);
    if (f.convenor?.rankName) {
      upsertPersonInDict({
        rankName: f.convenor.rankName,
        ...(f.convenor.unit ? { unit: f.convenor.unit } : {}),
        ...(f.convenor.phone ? { phone: f.convenor.phone } : {}),
      });
    }
    for (const v of getVehicles(f)) {
      if (!dict.vehicles.some((d) => d.plate.toUpperCase() === v.plate.toUpperCase())) {
        upsertVehicleInDict({ plate: v.plate, icon: v.icon, purpose: v.purpose || '', custodianUnit: v.custodianUnit });
      }
      for (const name of [v.commander, v.driver]) {
        if (name && !dict.people.some((p) => p.rankName === name)) upsertPersonInDict({ rankName: name });
      }
    }
    for (const c of f.carryItems || []) addStringItemToDict('materialsAndRules', c);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: string[] = [];
    if (!value.title.trim()) errs.push(`請填寫${kind === 'meeting' ? '會議' : '行程'}名稱`);
    if (!value.isTBD && !/^\d{4}$/.test(value.startTime)) errs.push('請填寫開始時間（或勾選「時間待定」）');
    if (!value.isTBD && /^\d{4}$/.test(value.startTime) && /^\d{4}$/.test(value.endTime) && !spanMinutes(value.startTime, value.endTime))
      errs.push('結束時間要晚於開始時間');
    if (value.needVehicle && vehicles.some(hasDupCrew)) errs.push('車長與駕駛不能是同一人');
    setErrors(errs);
    if (errs.length) {
      document.getElementById(`${uid}-errors`)?.focus();
      return;
    }
    const f = finalizeItem(value);
    setSubmitting(true);
    try {
      await onSubmit(f);
      if (autoLearn) learnToDict(f);
    } finally {
      setSubmitting(false);
    }
  };

  // 只用「常用儲存」裡自己存的資料做輸入提示（不放內建快選）
  const people = dict.people.map((p) => p.rankName);
  const locLabels = getSmartLocationLabels(value.locations);
  const campSpots = Array.from(
    new Set(
      dict.locations
        .map((l) => {
          const m = campRe ? l.match(campRe) : null;
          if (m) return m[1] === camp ? l.slice(m[0].length).trim() : '';
          return camp === '' ? l : '';
        })
        .filter(Boolean)
    )
  );
  const carrySuggestions = getCarryOptions(dict);
  // 派車「集合點／前往」：這筆已填地點＋常用地點都可選，也可手動輸入
  const allLocSuggestions = Array.from(new Set([...value.locations, ...dict.locations]));
  const locOpts = allLocSuggestions.map((l) => ({ value: l }));
  const peopleOpts = dict.people.map((p) => ({ value: p.rankName, label: p.unit ? `${p.rankName}（${p.unit}）` : p.rankName }));
  const plateOpts = dict.vehicles.map((d) => ({
    value: d.plate,
    label: `${d.plate}${d.custodianUnit ? `（${d.custodianUnit}）` : ''}`,
  }));
  const typeOpts = (dict.vehicleTypes || []).map((t) => ({ value: t }));
  const mainLocOpts = dict.locations
    .filter((l) => !camp || l.startsWith(`${camp}－`))
    .map((l) => ({ value: l }));
  const timeOrderBad =
    !value.isTBD && /^\d{4}$/.test(value.startTime) && /^\d{4}$/.test(value.endTime) && !spanMinutes(value.startTime, value.endTime);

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
      <datalist id={`${uid}-people`}>
        {people.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <datalist id={`${uid}-spots`}>
        {campSpots.map((sp) => (
          <option key={sp} value={sp} />
        ))}
      </datalist>
      <datalist id={`${uid}-carry`}>
        {carrySuggestions.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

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

        {onOpenFavorites && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 ring-1 ring-amber-200">
            <p className="text-xs font-semibold text-amber-900">要套用常用行程，或新增下拉選單的人員、車輛、地點、物品？</p>
            <button
              type="button"
              onClick={onOpenFavorites}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border-2 border-amber-400 bg-white px-4 text-sm font-extrabold text-amber-900 hover:bg-amber-100"
            >
              <Star className="h-4 w-4" aria-hidden="true" />＋常用
            </button>
          </div>
        )}
      </section>

      {/* 1 時間（起訖） */}
      <FieldCard num={1} label="時間（起訖）">
        <div className="grid grid-cols-2 gap-2 sm:max-w-md">
          <div>
            <label htmlFor={`${uid}-start`} className="mb-1 block text-xs font-bold text-slate-600">
              開始 <span className="text-red-600">*</span>
            </label>
            <input
              id={`${uid}-start`}
              type="time"
              step={300}
              disabled={value.isTBD}
              value={hhmmToInput(value.startTime)}
              onChange={(e) => patch({ startTime: inputToHhmm(e.target.value) })}
              className={`${inputCls} font-mono disabled:bg-slate-100 disabled:text-slate-400`}
            />
          </div>
          <div>
            <label htmlFor={`${uid}-end`} className="mb-1 block text-xs font-bold text-slate-600">
              結束（選填）
            </label>
            <input
              id={`${uid}-end`}
              type="time"
              step={300}
              disabled={value.isTBD}
              value={hhmmToInput(value.endTime)}
              onChange={(e) => patch({ endTime: inputToHhmm(e.target.value) })}
              aria-invalid={Boolean(timeOrderBad) || undefined}
              aria-describedby={timeOrderBad ? `${uid}-time-err` : undefined}
              className={`${inputCls} font-mono disabled:bg-slate-100 disabled:text-slate-400`}
            />
          </div>
        </div>
        {timeOrderBad && (
          <p id={`${uid}-time-err`} role="alert" className="text-sm font-bold text-red-700">
            ⚠️ 結束時間要晚於開始時間
          </p>
        )}
        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-bold text-slate-700">
          <input
            type="checkbox"
            checked={value.isTBD}
            onChange={(e) => patch({ isTBD: e.target.checked })}
            className="h-5 w-5 accent-emerald-600"
          />
          時間待定
        </label>
      </FieldCard>

      {/* 2 地點 */}
      <FieldCard
        num={2}
        label="地點"
        hint={
          campOptions.length > 0
            ? '可先選營區，再填營區內的精準位置；不選營區就直接自填完整地點。'
            : '直接填完整地點。營區下拉選項請到「常用儲存 → 下拉選項」設定。'
        }
      >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_1fr_auto]">
          <div>
            <label htmlFor={`${uid}-camp`} className="visually-hidden">
              營區
            </label>
            <select
              id={`${uid}-camp`}
              value={camp}
              onChange={(e) => setCamp(e.target.value)}
              className={`${inputCls} font-bold`}
            >
              <option value="">（不選營區）</option>
              {campOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-spot`} className="visually-hidden">
              精準位置
            </label>
            <input
              id={`${uid}-spot`}
              type="text"
              value={spot}
              onChange={(e) => setSpot(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isImeComposing(e)) {
                  e.preventDefault();
                  addLocation(spot);
                }
              }}
              enterKeyHint="done"
              list={`${uid}-spots`}
              autoComplete="off"
              placeholder={camp ? '例：甲棟前集合場' : '例：某某車站前站'}
              className={inputCls}
            />
          </div>
          <button type="button" onClick={() => addLocation(spot)} className={addBtnCls}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            加入
          </button>
        </div>

        <AddSelect
          id={`${uid}-loc-pick`}
          label={camp ? `＋ 從「${camp}」常用地點加入…` : '＋ 從常用地點加入…'}
          options={mainLocOpts}
          exclude={value.locations}
          onAdd={(l) => addLocation(l, null)}
        />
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
        <DictSelect
          id={`${uid}-host`}
          value={value.host?.rankName || ''}
          options={peopleOpts}
          onChange={(n) => patch({ host: { ...value.host, rankName: n } })}
          placeholder="例：營長（沒有可留空）"
          listName="常用儲存 → 人員"
        />
      </FieldCard>

      {/* 4 承辦人 */}
      <FieldCard num={4} label="承辦人">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_9rem_11rem]">
          <div>
            <label htmlFor={`${uid}-conv`} className="mb-1 block text-xs font-bold text-slate-600">
              級職姓名
            </label>
            <DictSelect
              id={`${uid}-conv`}
              value={value.convenor?.rankName || ''}
              options={peopleOpts}
              onChange={onConvenorName}
              placeholder="例：中尉王小明"
              listName="常用儲存 → 人員"
            />
          </div>
          <div>
            <label htmlFor={`${uid}-conv-unit`} className="mb-1 block text-xs font-bold text-slate-600">
              單位
            </label>
            <select
              id={`${uid}-conv-unit`}
              value={value.convenor?.unit || ''}
              onChange={(e) => setConvenor({ unit: e.target.value || undefined })}
              className={inputCls}
            >
              <option value="">（不填）</option>
              {withCurrent(unitOptions, value.convenor?.unit).map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-conv-phone`} className="mb-1 block text-xs font-bold text-slate-600">
              電話（選填）
            </label>
            <input
              id={`${uid}-conv-phone`}
              type="tel"
              inputMode="tel"
              autoComplete="off"
              value={value.convenor?.phone || ''}
              onChange={(e) => setConvenor({ phone: e.target.value || undefined })}
              placeholder="0912-345-678"
              className={`${inputCls} font-mono`}
            />
          </div>
        </div>
      </FieldCard>

      {/* 5 與會人員 */}
      <FieldCard num={5} label="與會人員" htmlFor={`${uid}-att`} hint="可一次輸入多位，用「、」分隔。">
        <TagInput
          id={`${uid}-att`}
          values={value.attendees || []}
          onChange={(next) => patch({ attendees: next })}
          placeholder="例：各單位主管、上士李大華"
          listId={`${uid}-people`}
          suggestions={people}
        />
      </FieldCard>

      {/* 6 攜帶物品 */}
      <FieldCard num={6} label="攜帶物品" htmlFor={`${uid}-carry`} hint="可一次輸入多項，用「、」分隔。">
        <TagInput
          id={`${uid}-carry`}
          values={value.carryItems || []}
          onChange={(next) => patch({ carryItems: next })}
          placeholder="例：筆記本、會議資料"
          listId={`${uid}-carry`}
          suggestions={carrySuggestions}
        />
      </FieldCard>

      {/* 7 是否需要派車 */}
      <FieldCard num={7} label="是否需要派車">
        <fieldset>
          <legend className="visually-hidden">是否需要派車</legend>
          <div className="grid grid-cols-2 gap-2">
            {[
              { v: false, label: '不需要' },
              { v: true, label: '🚗 需要派車' },
            ].map((opt) => {
              const active = Boolean(value.needVehicle) === opt.v;
              return (
                <label
                  key={String(opt.v)}
                  className={`flex min-h-[52px] cursor-pointer items-center justify-center rounded-xl border-2 text-base font-extrabold ${
                    active
                      ? 'border-emerald-700 bg-emerald-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name={`${uid}-veh`}
                    checked={active}
                    onChange={() => {
                      if (opt.v && vehicles.length === 0) {
                        onChange({ ...withVehicles(value, [blankVehicle()]), needVehicle: true });
                      } else {
                        patch({ needVehicle: opt.v });
                      }
                    }}
                    className="visually-hidden"
                  />
                  {opt.label}
                </label>
              );
            })}
          </div>
        </fieldset>

        {value.needVehicle && (
          <div className="space-y-2.5">
            {vehicles.map((v, idx) => {
              const dup = hasDupCrew(v);
              return (
                <div key={v.id} className="space-y-2 rounded-xl border border-slate-300 bg-slate-50 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-extrabold text-slate-800">第 {idx + 1} 台車</span>
                    <button
                      type="button"
                      onClick={() => setVehicleList(vehicles.filter((_, i) => i !== idx))}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-2 text-sm font-bold text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      移除
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <label htmlFor={`${v.id}-plate`} className="mb-1 block text-xs font-bold text-slate-600">
                        車號
                      </label>
                      <DictSelect
                        id={`${v.id}-plate`}
                        value={v.plate}
                        options={plateOpts}
                        exclude={vehicles.filter((_, i) => i !== idx).map((x) => x.plate)}
                        onChange={(pl) => onPlateChange(idx, pl)}
                        placeholder="例：AB-1234"
                        emptyLabel="（選車號）"
                        mono
                        upper
                        listName="常用儲存 → 車輛"
                      />
                    </div>
                    <div>
                      <label htmlFor={`${v.id}-type`} className="mb-1 block text-xs font-bold text-slate-600">
                        車型（選填）
                      </label>
                      <DictSelect
                        id={`${v.id}-type`}
                        value={v.vehicleType || ''}
                        options={typeOpts}
                        onChange={(t) => updateVehicle(idx, { vehicleType: t, icon: vehicleIconForType(t) })}
                        placeholder="例：小客車"
                        listName="常用儲存 → 車輛"
                      />
                    </div>
                    <div>
                      <label htmlFor={`${v.id}-unit`} className="mb-1 block text-xs font-bold text-slate-600">
                        管理單位
                      </label>
                      <select
                        id={`${v.id}-unit`}
                        value={v.custodianUnit || ''}
                        onChange={(e) =>
                          updateVehicle(idx, { custodianUnit: e.target.value, operatingUnit: e.target.value })
                        }
                        className={inputCls}
                      >
                        <option value="">（不填）</option>
                        {withCurrent(unitOptions, v.custodianUnit).map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor={`${v.id}-cmd`} className="mb-1 block text-xs font-bold text-slate-600">
                        車長（選填）
                      </label>
                      <DictSelect
                        id={`${v.id}-cmd`}
                        value={v.commander}
                        options={peopleOpts}
                        exclude={[v.driver]}
                        onChange={(n) => updateVehicle(idx, { commander: n })}
                        invalid={dup}
                        describedBy={dup ? `${v.id}-dup` : undefined}
                        listName="常用儲存 → 人員"
                      />
                    </div>
                    <div>
                      <label htmlFor={`${v.id}-drv`} className="mb-1 block text-xs font-bold text-slate-600">
                        駕駛（選填）
                      </label>
                      <DictSelect
                        id={`${v.id}-drv`}
                        value={v.driver}
                        options={peopleOpts}
                        exclude={[v.commander]}
                        onChange={(n) => updateVehicle(idx, { driver: n })}
                        invalid={dup}
                        describedBy={dup ? `${v.id}-dup` : undefined}
                        listName="常用儲存 → 人員"
                      />
                    </div>
                    <div>
                      <label htmlFor={`${v.id}-asm`} className="mb-1 block text-xs font-bold text-slate-600">
                        🚩集合點（選填）
                      </label>
                      <DictSelect
                        id={`${v.id}-asm`}
                        value={v.assemblyPoint || ''}
                        options={locOpts}
                        exclude={[v.destination || '']}
                        onChange={(l) => updateVehicle(idx, { assemblyPoint: l })}
                        placeholder="例：甲棟前集合場"
                        listName="常用儲存 → 地點"
                      />
                    </div>
                    <div>
                      <label htmlFor={`${v.id}-dest`} className="mb-1 block text-xs font-bold text-slate-600">
                        ➡️ 前往地點（選填）
                      </label>
                      <DictSelect
                        id={`${v.id}-dest`}
                        value={v.destination || ''}
                        options={locOpts}
                        exclude={[v.assemblyPoint || '']}
                        onChange={(l) => updateVehicle(idx, { destination: l })}
                        placeholder="例：某某賣場"
                        listName="常用儲存 → 地點"
                      />
                    </div>
                  </div>
                  {dup && (
                    <p id={`${v.id}-dup`} role="alert" className="text-sm font-bold text-red-700">
                      ⚠️ 車長與駕駛不能是同一人
                    </p>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => setVehicleList([...vehicles, blankVehicle()])}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border-2 border-dashed border-slate-400 px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              再加一台車
            </button>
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
        <button
          type="button"
          onClick={() => setShowPreview((v) => !v)}
          aria-expanded={showPreview}
          className="flex min-h-[44px] w-full items-center justify-between text-left text-sm font-extrabold text-emerald-950"
        >
          📱 LINE 訊息預覽（統一格式）
          {showPreview ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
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
      <div className={`sticky z-10 space-y-2 ${inModal ? 'bottom-0' : 'bottom-[4.75rem] md:bottom-3'} rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-elevated backdrop-blur`}>
        <label className="flex min-h-[40px] cursor-pointer items-center gap-2 text-xs font-bold text-slate-600">
          <input
            type="checkbox"
            checked={autoLearn}
            onChange={(e) => setAutoLearn(e.target.checked)}
            className="h-4 w-4 accent-emerald-600"
          />
          儲存時自動把新的地點、人員、車輛記到「常用」
        </label>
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
  onSave: (finalItem: ScheduleItem) => Promise<void>;
  onOpenFavorites?: (draft: ScheduleItem) => void;
}> = ({ open, initialItem, dayItems, title, submitLabel = '💾 儲存', onClose, onSave, onOpenFavorites }) => {
  const [draft, setDraft] = useState<ScheduleItem | null>(null);

  useEffect(() => {
    setDraft(initialItem ? normalizeForEdit(initialItem) : null);
  }, [initialItem]);

  return (
    <ModalDialog open={open} onClose={onClose} title={title} maxWidthClass="w-full max-w-2xl">
      {draft && (
        <UnifiedEditorForm
          value={draft}
          onChange={setDraft}
          dayItems={dayItems}
          submitLabel={submitLabel}
          onSubmit={async (f) => {
            await onSave(f);
            onClose();
          }}
          onCancel={onClose}
          inModal
          onOpenFavorites={onOpenFavorites ? () => onOpenFavorites(draft) : undefined}
        />
      )}
    </ModalDialog>
  );
};
