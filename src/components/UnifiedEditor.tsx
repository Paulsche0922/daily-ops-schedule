import React, { useEffect, useId, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Plus, Star, Trash2, X } from 'lucide-react';
import {
  CAMP_AREA_PREFIXES,
  CAMP_SUB_LOCATIONS,
  DEFAULT_DOCUMENTS,
  UNIT_LIST,
  type CampAreaPrefix,
} from '../data/defaultSeeds';
import {
  addStringItemToDict,
  getPersonalDictionary,
  subscribePersonalDictionary,
  upsertPersonInDict,
  upsertSavedItem,
  upsertVehicleInDict,
} from '../services/personalDictService';
import type { ItemKind, PersonalDictionary, SavedItemTemplate, ScheduleItem, VehicleEntry } from '../types/schedule';
import { checkCandidateConflicts, normalizePersonKey } from '../utils/conflictEngine';
import { formatSingleItemToLine, getSmartLocationLabels } from '../utils/lineFormatter';
import {
  computeEndTime,
  formatDuration,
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
const chipCls =
  'inline-flex min-h-[40px] items-center gap-1 rounded-full border border-slate-300 bg-slate-50 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 active:bg-slate-200';
const addBtnCls =
  'inline-flex min-h-[48px] shrink-0 items-center gap-1 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white hover:bg-slate-800';

const CAMP_PREFIX_RE = /^(南埔營區|復興北營區|大埔營區|內灣營區|營外地區)\s*[－\-—:：]/;
const HOST_PRESETS = ['營長', '副營長', '營輔導長', '參謀主任', '參謀長', '政戰主任', '各連連長', '砲測副指揮官'];
const ATTENDEE_PRESETS = ['各連連長', '各連輔導長', '各連士官長', '各連值星官', '營部參謀', '全營官兵'];
const TIME_PRESETS = ['0800', '0830', '0900', '1000', '1330', '1400'];
const DURATION_PRESETS: { label: string; mins: number }[] = [
  { label: '30分', mins: 30 },
  { label: '1小時', mins: 60 },
  { label: '1.5小時', mins: 90 },
  { label: '2小時', mins: 120 },
  { label: '3小時', mins: 180 },
  { label: '半天', mins: 240 },
  { label: '全天', mins: 480 },
];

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
    custodianUnit: '營部連',
    operatingUnit: '營部連',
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
    endTime: v.isTBD ? '' : computeEndTime(v.startTime, v.durationMinutes),
    host: host ? { ...v.host, rankName: host } : undefined,
    convenor: convenorName ? { ...v.convenor, rankName: convenorName } : undefined,
    vips: host ? [host] : [],
    attendees: v.attendees ?? [],
    carryItems: v.carryItems ?? [],
    documents: [],
    tools: [],
    uniforms: [],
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
      durationMinutes: f.durationMinutes,
      routeMode: f.routeMode,
      locations: f.locations,
      host: f.host,
      convenor: f.convenor,
      attendees: f.attendees,
      carryItems: f.carryItems,
      needVehicle: f.needVehicle,
      vehicleGroups: f.vehicleGroups,
    },
  };
}

// ───────────────────────── 小元件 ─────────────────────────
const FieldCard: React.FC<{
  num: number;
  label: string;
  htmlFor?: string;
  hint?: string;
  children: React.ReactNode;
}> = ({ num, label, htmlFor, hint, children }) => (
  <section className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
    <div className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 font-mono text-sm font-bold text-white"
      >
        {num}
      </span>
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

const QuickChips: React.FC<{
  title?: string;
  options: string[];
  onPick: (v: string) => void;
  render?: (v: string) => React.ReactNode;
  limit?: number;
}> = ({ title = '快選', options, onPick, render, limit = 6 }) => {
  const [showAll, setShowAll] = useState(false);
  if (options.length === 0) return null;
  const shown = showAll ? options : options.slice(0, limit);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs font-bold text-slate-500">{title}：</span>
      {shown.map((opt) => (
        <button key={opt} type="button" onClick={() => onPick(opt)} className={chipCls}>
          {render ? render(opt) : opt}
        </button>
      ))}
      {options.length > limit && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
          className="min-h-[40px] px-2 text-xs font-bold text-emerald-700 underline"
        >
          {showAll ? '收合' : `更多（+${options.length - limit}）`}
        </button>
      )}
    </div>
  );
};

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
  suggestions: string[];
}> = ({ id, values, onChange, placeholder, suggestions }) => {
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
          placeholder={placeholder}
          className={inputCls}
        />
        <button type="button" onClick={() => add()} className={addBtnCls}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          加入
        </button>
      </div>
      <TagList values={values} onRemove={(i) => onChange(values.filter((_, idx) => idx !== i))} />
      <QuickChips
        options={suggestions.filter((s) => !values.includes(s))}
        onPick={(v) => onChange([...values, v])}
      />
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
}

export const UnifiedEditorForm: React.FC<UnifiedEditorFormProps> = ({
  value,
  onChange,
  dayItems,
  submitLabel,
  onSubmit,
  onCancel,
  inModal = false,
}) => {
  const uid = useId();
  const [dict, setDict] = useState<PersonalDictionary>(() => getPersonalDictionary());
  const [camp, setCamp] = useState<CampAreaPrefix>('南埔營區');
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
    next.endTime = next.isTBD ? '' : computeEndTime(next.startTime, next.durationMinutes);
    onChange(next);
  };

  const showFlash = (msg: string) => {
    setFlash(msg);
    window.setTimeout(() => setFlash(''), 2400);
  };

  // ── 地點 ──
  const addLocation = (raw: string, forceCamp?: CampAreaPrefix | null) => {
    const clean = raw.trim();
    if (!clean) return;
    const prefix = forceCamp === null ? '' : (forceCamp ?? camp);
    const canonical = CAMP_PREFIX_RE.test(clean)
      ? clean.replace(/\s*[－\-—:：]\s*/, '－')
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
    updateVehicle(
      idx,
      hit
        ? {
            plate,
            icon: hit.icon,
            purpose: hit.purpose || '',
            custodianUnit: hit.custodianUnit,
            operatingUnit: hit.custodianUnit,
            note: hit.note,
          }
        : { plate }
    );
  };
  const addDictVehicle = (plate: string) => {
    const hit = dict.vehicles.find((x) => x.plate === plate);
    if (!hit || vehicles.some((v) => v.plate.toUpperCase() === plate.toUpperCase())) return;
    const emptyIdx = vehicles.findIndex((v) => !v.plate.trim());
    const entry = blankVehicle({
      plate: hit.plate,
      icon: hit.icon,
      purpose: hit.purpose || '',
      custodianUnit: hit.custodianUnit,
      operatingUnit: hit.custodianUnit,
      note: hit.note,
    });
    if (emptyIdx >= 0) {
      setVehicleList(vehicles.map((v, i) => (i === emptyIdx ? { ...entry, id: v.id } : v)));
    } else {
      setVehicleList([...vehicles, entry]);
    }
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
    next.endTime = computeEndTime(next.startTime, next.durationMinutes);
    onChange(next);
    showFlash(`已帶入常用行程「${t.name}」，請確認時間與人員`);
  };

  const handleSaveFavorite = () => {
    if (!value.title.trim()) {
      setErrors(['請先填寫名稱，才能存成常用行程']);
      return;
    }
    upsertSavedItem(buildSavedTemplate(value));
    showFlash(`⭐ 已存成常用行程「${value.title.trim()}」`);
  };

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

  const people = dict.people.map((p) => p.rankName);
  const savedItems = dict.savedItems || [];
  const campSpots = CAMP_SUB_LOCATIONS[camp] || [];
  const locLabels = getSmartLocationLabels(value.locations);
  const carrySuggestions = Array.from(new Set([...dict.materialsAndRules, ...DEFAULT_DOCUMENTS, ...dict.uniforms]));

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
      <datalist id={`${uid}-vehicles`}>
        {dict.vehicles.map((v) => (
          <option key={v.plate} value={v.plate}>{`${v.custodianUnit}保管`}</option>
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
            placeholder={kind === 'meeting' ? '例：營務會報、演訓協調會' : '例：成功彈庫繳彈、環境整理'}
            className={inputCls}
          />
        </div>

        {savedItems.length > 0 && (
          <QuickChips
            title="⭐ 套用常用行程"
            options={savedItems.map((s) => s.id)}
            render={(id) => savedItems.find((s) => s.id === id)?.name}
            onPick={(id) => {
              const t = savedItems.find((s) => s.id === id);
              if (t) applyTemplate(t);
            }}
            limit={4}
          />
        )}
      </section>

      {/* 1 時間 */}
      <FieldCard num={1} label="時間" htmlFor={`${uid}-start`}>
        <div className="flex flex-wrap items-center gap-3">
          <input
            id={`${uid}-start`}
            type="time"
            step={300}
            disabled={value.isTBD}
            value={hhmmToInput(value.startTime)}
            onChange={(e) => patch({ startTime: inputToHhmm(e.target.value) })}
            className={`${inputCls} max-w-[11rem] font-mono disabled:bg-slate-100 disabled:text-slate-400`}
          />
          <label className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 text-sm font-bold text-slate-700">
            <input
              type="checkbox"
              checked={value.isTBD}
              onChange={(e) => patch({ isTBD: e.target.checked })}
              className="h-5 w-5 accent-emerald-600"
            />
            時間待定
          </label>
          {!value.isTBD && finalPreview.endTime && (
            <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-sm font-bold text-slate-700">
              {value.startTime}-{finalPreview.endTime}
            </span>
          )}
        </div>
        {!value.isTBD && (
          <QuickChips options={TIME_PRESETS} onPick={(t) => patch({ startTime: t })} />
        )}
      </FieldCard>

      {/* 2 地點 */}
      <FieldCard num={2} label="地點" hint="先選營區，再填營區內的精準位置；營外地點直接選「營外地區」自填。">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_1fr_auto]">
          <div>
            <label htmlFor={`${uid}-camp`} className="visually-hidden">
              營區
            </label>
            <select
              id={`${uid}-camp`}
              value={camp}
              onChange={(e) => setCamp(e.target.value as CampAreaPrefix)}
              className={`${inputCls} font-bold`}
            >
              {CAMP_AREA_PREFIXES.map((c) => (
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
              placeholder={camp === '營外地區' ? '例：新竹火車站前站' : '例：104營舍前集合場'}
              className={inputCls}
            />
          </div>
          <button type="button" onClick={() => addLocation(spot)} className={addBtnCls}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            加入
          </button>
        </div>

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

        <QuickChips
          title={`${camp}快選`}
          options={campSpots.filter((s) => !value.locations.includes(`${camp}－${s}`))}
          onPick={(s) => addLocation(s)}
        />
        <QuickChips
          title="常用地點"
          options={dict.locations.filter((l) => !value.locations.includes(l))}
          onPick={(l) => addLocation(l, null)}
          limit={4}
        />
      </FieldCard>

      {/* 3 主持長官 */}
      <FieldCard num={3} label="主持長官" htmlFor={`${uid}-host`}>
        <input
          id={`${uid}-host`}
          type="text"
          value={value.host?.rankName || ''}
          onChange={(e) => patch({ host: { ...value.host, rankName: e.target.value } })}
          placeholder="例：營長（沒有可留空）"
          className={inputCls}
        />
        <QuickChips
          options={HOST_PRESETS}
          onPick={(h) => patch({ host: { ...value.host, rankName: h } })}
        />
      </FieldCard>

      {/* 4 承辦人 */}
      <FieldCard num={4} label="承辦人">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_9rem_11rem]">
          <div>
            <label htmlFor={`${uid}-conv`} className="mb-1 block text-xs font-bold text-slate-600">
              級職姓名
            </label>
            <input
              id={`${uid}-conv`}
              type="text"
              list={`${uid}-people`}
              value={value.convenor?.rankName || ''}
              onChange={(e) => onConvenorName(e.target.value)}
              placeholder="例：中尉楊華仲"
              className={inputCls}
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
              {UNIT_LIST.map((u) => (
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
        <QuickChips
          title="常用人員"
          options={people}
          onPick={(name) => {
            const hit = dict.people.find((x) => x.rankName === name);
            setConvenor({ rankName: name, unit: hit?.unit, phone: hit?.phone });
          }}
          limit={4}
        />
      </FieldCard>

      {/* 5 與會人員 */}
      <FieldCard num={5} label="與會人員" htmlFor={`${uid}-att`} hint="可一次輸入多位，用「、」分隔。">
        <TagInput
          id={`${uid}-att`}
          values={value.attendees || []}
          onChange={(next) => patch({ attendees: next })}
          placeholder="例：各連連長、上士陳嘉瑋"
          suggestions={Array.from(new Set([...ATTENDEE_PRESETS, ...people]))}
        />
      </FieldCard>

      {/* 6 攜帶物品 */}
      <FieldCard num={6} label="攜帶物品" htmlFor={`${uid}-carry`} hint="可一次輸入多項，用「、」分隔。">
        <TagInput
          id={`${uid}-carry`}
          values={value.carryItems || []}
          onChange={(next) => patch({ carryItems: next })}
          placeholder="例：筆記本、會議資料"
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
                      <input
                        id={`${v.id}-plate`}
                        type="text"
                        list={`${uid}-vehicles`}
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                        value={v.plate}
                        onChange={(e) => onPlateChange(idx, e.target.value)}
                        placeholder="例：軍3-24146"
                        className={`${inputCls} font-mono`}
                      />
                    </div>
                    <div>
                      <label htmlFor={`${v.id}-unit`} className="mb-1 block text-xs font-bold text-slate-600">
                        保管單位
                      </label>
                      <select
                        id={`${v.id}-unit`}
                        value={v.custodianUnit}
                        onChange={(e) =>
                          updateVehicle(idx, { custodianUnit: e.target.value, operatingUnit: e.target.value })
                        }
                        className={inputCls}
                      >
                        {UNIT_LIST.map((u) => (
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
                      <input
                        id={`${v.id}-cmd`}
                        type="text"
                        list={`${uid}-people`}
                        value={v.commander}
                        onChange={(e) => updateVehicle(idx, { commander: e.target.value })}
                        aria-invalid={dup || undefined}
                        aria-describedby={dup ? `${v.id}-dup` : undefined}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label htmlFor={`${v.id}-drv`} className="mb-1 block text-xs font-bold text-slate-600">
                        駕駛（選填）
                      </label>
                      <input
                        id={`${v.id}-drv`}
                        type="text"
                        list={`${uid}-people`}
                        value={v.driver}
                        onChange={(e) => updateVehicle(idx, { driver: e.target.value })}
                        aria-invalid={dup || undefined}
                        aria-describedby={dup ? `${v.id}-dup` : undefined}
                        className={inputCls}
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
            <QuickChips
              title="常用車輛"
              options={dict.vehicles
                .map((d) => d.plate)
                .filter((p) => !vehicles.some((v) => v.plate.toUpperCase() === p.toUpperCase()))}
              render={(p) => {
                const d = dict.vehicles.find((x) => x.plate === p);
                return `${d?.icon || '🚗'}${p}（${d?.custodianUnit || ''}）`;
              }}
              onPick={addDictVehicle}
              limit={4}
            />
          </div>
        )}
      </FieldCard>

      {/* 8 持續時間 */}
      <FieldCard num={8} label="持續時間" htmlFor={`${uid}-dur`}>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id={`${uid}-dur`}
            type="number"
            inputMode="decimal"
            min={0}
            max={24}
            step={0.5}
            value={value.durationMinutes ? Number((value.durationMinutes / 60).toFixed(2)) : ''}
            onChange={(e) => {
              const h = parseFloat(e.target.value);
              patch({ durationMinutes: Number.isFinite(h) && h > 0 ? Math.round(h * 60) : undefined });
            }}
            placeholder="例：1.5"
            className={`${inputCls} max-w-[8rem] font-mono`}
          />
          <span className="text-sm font-bold text-slate-700">小時</span>
          {value.durationMinutes ? (
            <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-sm font-bold text-slate-700">
              ＝ {formatDuration(value.durationMinutes)}
              {!value.isTBD && finalPreview.endTime ? `，約 ${finalPreview.endTime} 結束` : ''}
            </span>
          ) : null}
        </div>
        <QuickChips
          options={DURATION_PRESETS.map((d) => d.label)}
          onPick={(label) => patch({ durationMinutes: DURATION_PRESETS.find((d) => d.label === label)?.mins })}
          limit={7}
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
          <button
            type="button"
            onClick={handleSaveFavorite}
            className="inline-flex min-h-[52px] items-center gap-1.5 rounded-xl border-2 border-amber-300 bg-amber-50 px-4 text-sm font-extrabold text-amber-900 hover:bg-amber-100"
          >
            <Star className="h-4 w-4" aria-hidden="true" />
            存成常用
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
}> = ({ open, initialItem, dayItems, title, submitLabel = '💾 儲存', onClose, onSave }) => {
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
        />
      )}
    </ModalDialog>
  );
};
