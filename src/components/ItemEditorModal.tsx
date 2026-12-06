import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  FileEdit,
  MessageSquareText,
  Minus,
  Plus,
  ShieldAlert,
  Star,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  CAMP_AREA_PREFIXES,
  CATEGORY_OPTIONS,
  COMPANY_UNITS,
  createDefaultGuardShiftGroup,
  createEmptyManpower,
  DEFAULT_DOCUMENTS,
  DEFAULT_TOOLS,
  DEFAULT_UNIFORMS,
  DEFAULT_VIPS,
  EXTRA_NOTE_ICONS,
  LOCATION_GROUPS,
  UNIT_LIST,
} from '../data/defaultSeeds';
import {
  addStringItemToDict,
  getPersonalDictionary,
  subscribePersonalDictionary,
  upsertPersonInDict,
  upsertVehicleInDict,
} from '../services/personalDictService';
import type {
  ContactPerson,
  PersonalDictionary,
  ScenarioSnippet,
  ScheduleItem,
  VehicleEntry,
} from '../types/schedule';
import {
  formatTaiwanPhone,
  isIMESafeEnter,
  splitAndParsePeople,
  splitAndParseVehicles,
  splitBatchTokens,
} from '../utils/batchSplitter';
import {
  calculateUnitManpowerWaterLevel,
  checkCandidateConflicts,
} from '../utils/conflictEngine';
import { formatSingleItemToLine } from '../utils/lineFormatter';
import { parseLineScheduleText } from '../utils/lineParser';
import { ConflictBanner } from './ConflictBanner';
import { ModalDialog } from './ModalDialog';

export function createBlankScheduleItem(
  date: string,
  source: ScheduleItem['source'] = 'submit_page'
): ScheduleItem {
  const now = Date.now();
  return {
    id: `item-${now}-${Math.random().toString(36).slice(2, 8)}`,
    date,
    reviewStatus: source === 'submit_page' ? 'pending' : 'approved',
    isEnabled: true,
    isRoutineBase: false,
    source,
    categoryIcon: '📋',
    startTime: '0830',
    endTime: '1100',
    isTBD: false,
    sortOrder: 0,
    title: '',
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
    extraNotes: [],
    attachmentImages: [],
    createdAt: now,
    updatedAt: now,
  };
}

async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('讀取圖片失敗'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('解析圖片失敗'));
      img.onload = () => {
        const maxWidth = 900;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.76));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

interface ItemEditorFormProps {
  value: ScheduleItem;
  onChange: (next: ScheduleItem) => void;
  existingDayItems: ScheduleItem[];
  snippets?: ScenarioSnippet[];
  onDeleteCustomSnippet?: (snippetId: string) => void;
  isAdminMode?: boolean;
  requireConflictAckOnError?: boolean;
  submitLabel?: string;
  onSubmit: (finalItem: ScheduleItem) => Promise<void> | void;
  onCancel?: () => void;
}

const QUICK_START_TIMES = ['0600', '0730', '0800', '0830', '0900', '1050', '1330', '1400', '1600', '1830', '1900'];

export const ItemEditorForm: React.FC<ItemEditorFormProps> = ({
  value,
  onChange,
  existingDayItems,
  snippets = [],
  onDeleteCustomSnippet,
  isAdminMode = false,
  requireConflictAckOnError = false,
  submitLabel = '儲存行程',
  onSubmit,
  onCancel,
}) => {
  const [dict, setDict] = useState<PersonalDictionary>(() => getPersonalDictionary());
  const [showAllIcons, setShowAllIcons] = useState(false);
  const [locGroupTab, setLocGroupTab] = useState<
    '南埔營區(精準點位)' | '各基地營區點位' | '營外地區(精準地標)' | '個人詞庫'
  >('南埔營區(精準點位)');
  const [locAreaPrefix, setLocAreaPrefix] = useState<string>('南埔營區');
  const [locBatchInput, setLocBatchInput] = useState('');
  const [vipCustomInput, setVipCustomInput] = useState('');
  const [namedUnitTarget, setNamedUnitTarget] = useState<string>('砲二連');
  const [namedBatchInput, setNamedBatchInput] = useState('');
  const [vehicleQuickInput, setVehicleQuickInput] = useState('');
  const [docInput, setDocInput] = useState('');
  const [toolInput, setToolInput] = useState('');
  const [uniformInput, setUniformInput] = useState('');
  const [noteIcon, setNoteIcon] = useState<string>('⚠️');
  const [noteText, setNoteText] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteRaw, setPasteRaw] = useState('');
  const [previewStyle, setPreviewStyle] = useState<'detailed' | 'classic'>('detailed');
  const [previewIncludePhone, setPreviewIncludePhone] = useState(true);
  const [copiedLivePreview, setCopiedLivePreview] = useState(false);
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [savedToast, setSavedToast] = useState('');

  useEffect(() => {
    setDict(getPersonalDictionary());
    return subscribePersonalDictionary(() => setDict(getPersonalDictionary()));
  }, []);

  const toastDict = (msg: string) => {
    setSavedToast(msg);
    setTimeout(() => setSavedToast((prev) => (prev === msg ? '' : prev)), 2000);
  };

  const liveConflicts = useMemo(
    () => checkCandidateConflicts(value, existingDayItems),
    [value, existingDayItems]
  );

  const errorConflicts = useMemo(
    () => liveConflicts.filter((c) => c.severity === 'error'),
    [liveConflicts]
  );

  const waterLevels = useMemo(
    () =>
      calculateUnitManpowerWaterLevel(
        existingDayItems,
        value.startTime,
        value.endTime,
        value.id
      ),
    [existingDayItems, value.startTime, value.endTime, value.id]
  );

  const liveLinePreviewText = useMemo(
    () =>
      formatSingleItemToLine(value, {
        style: previewStyle,
        includePhone: previewIncludePhone,
        compact: false,
      }),
    [value, previewStyle, previewIncludePhone]
  );

  const updateField = <K extends keyof ScheduleItem>(key: K, fieldVal: ScheduleItem[K]) => {
    if (formError) setFormError('');
    onChange({ ...value, [key]: fieldVal });
  };

  const handleApplySnippet = (snip: ScenarioSnippet) => {
    const tpl = JSON.parse(JSON.stringify(snip.template)) as Partial<ScheduleItem>;
    onChange({
      ...value,
      ...tpl,
      id: value.id,
      date: value.date,
      reviewStatus: value.reviewStatus,
      source: value.source,
      reporter: value.reporter,
    });
  };

  const handleSmartSinglePaste = () => {
    const raw = pasteRaw.trim();
    if (!raw) return;

    const firstLine = raw.split('\n')[0].trim();
    const normalizedText = /^\d{4}/.test(firstLine)
      ? `📋${raw}`
      : /^(◾️|▪️|🔴|🟥|🍚|🔰|❇️|📋|📌|⏰|🌙)/u.test(firstLine)
        ? raw
        : `📋${value.startTime || '0830'} ${raw}`;

    const parsed = parseLineScheduleText(normalizedText, value.date);
    if (parsed.items.length > 0) {
      const first = parsed.items[0];
      onChange({
        ...value,
        categoryIcon: first.categoryIcon,
        startTime: first.startTime || value.startTime,
        endTime: first.endTime,
        title: first.title,
        routeMode: first.routeMode,
        locations: first.locations.length ? first.locations : value.locations,
        preTimes: first.preTimes.length ? first.preTimes : value.preTimes,
        vips: first.vips.length ? first.vips : value.vips,
        host: first.host || value.host,
        convenor: first.convenor || value.convenor,
        manpower: first.manpower,
        guardShifts: first.guardShifts.length ? first.guardShifts : value.guardShifts,
        vehicleGroups: first.vehicleGroups.length ? first.vehicleGroups : value.vehicleGroups,
        documents: first.documents.length ? first.documents : value.documents,
        tools: first.tools.length ? first.tools : value.tools,
        uniforms: first.uniforms.length ? first.uniforms : value.uniforms,
        extraNotes: first.extraNotes.length ? first.extraNotes : value.extraNotes,
      });
      setPasteRaw('');
      setPasteOpen(false);
    }
  };

  const toggleArrayItem = (arr: string[], item: string): string[] =>
    arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item];

  const handleAddLocationsBatch = () => {
    const rawTokens = splitBatchTokens(locBatchInput);
    if (!rawTokens.length) return;
    const formatted = rawTokens.map((t) => {
      if (/營區|營外|應變中心/.test(t)) return t;
      return `${locAreaPrefix}－${t}`;
    });
    const merged = Array.from(new Set([...value.locations, ...formatted]));
    updateField('locations', merged);
    setLocBatchInput('');
  };

  const handleAddNamedPeopleBatch = () => {
    const people = splitAndParsePeople(namedBatchInput, namedUnitTarget);
    if (!people.length) return;
    const currentUnitList = value.manpower.namedByUnit[namedUnitTarget] || [];
    updateField('manpower', {
      ...value.manpower,
      mode: 'named',
      namedByUnit: {
        ...value.manpower.namedByUnit,
        [namedUnitTarget]: [...currentUnitList, ...people],
      },
    });
    setNamedBatchInput('');
  };

  const ensureFirstVehicleGroup = () => {
    if (value.vehicleGroups.length > 0) return value.vehicleGroups;
    return [
      {
        id: `vg-${Date.now()}`,
        groupTitle: '',
        displayStyle: 'multiline' as const,
        vehicles: [],
      },
    ];
  };

  const handleQuickAddVehicles = () => {
    const parsed = splitAndParseVehicles(vehicleQuickInput);
    if (!parsed.length) return;
    const groups = [...ensureFirstVehicleGroup()];
    const newEntries: VehicleEntry[] = parsed.map((pv) => ({
      id: `ve-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      icon: pv.icon,
      plate: pv.plate,
      purpose: pv.purpose,
      custodianUnit: pv.custodianUnit,
      operatingUnit: value.reporter?.unit || pv.custodianUnit,
      commander: '',
      driver: '',
      note: pv.note,
    }));
    groups[0] = {
      ...groups[0],
      vehicles: [...groups[0].vehicles, ...newEntries],
    };
    updateField('vehicleGroups', groups);
    setVehicleQuickInput('');
  };

  const handleAddBlankVehicle = (groupIndex = 0) => {
    const groups = [...ensureFirstVehicleGroup()];
    groups[groupIndex] = {
      ...groups[groupIndex],
      vehicles: [
        ...groups[groupIndex].vehicles,
        {
          id: `ve-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          icon: '🚛',
          plate: '',
          purpose: '',
          custodianUnit: '營部連',
          operatingUnit: value.reporter?.unit || '營部連',
          commander: '',
          driver: '',
          note: '',
        },
      ],
    };
    updateField('vehicleGroups', groups);
  };

  const handleUploadImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const compressed: string[] = [];
    for (const f of files.slice(0, 4)) {
      const dataUrl = await compressImageFile(f);
      compressed.push(dataUrl);
    }
    updateField('attachmentImages', [...value.attachmentImages, ...compressed]);
    e.target.value = '';
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.title.trim() && !value.rawTextOverride?.trim()) {
      setFormError('請填寫「任務名稱」（或使用上方情境快選一鍵帶入）');
      return;
    }
    if (!value.isTBD && !/^\d{4}$/.test(value.startTime.trim())) {
      setFormError('開始時間請輸入 4 碼軍用時間（例如 0830），或勾選「時間待定」');
      return;
    }
    if (
      requireConflictAckOnError &&
      errorConflicts.length > 0 &&
      (!value.conflictAck?.acknowledged || !value.conflictAck.reason.trim())
    ) {
      setFormError('目前存在重疊撞期！若確認需強制送出（如長官趕場），請勾選下方強制送出並填寫協調說明。');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(value);
    } finally {
      setSubmitting(false);
    }
  };

  const visibleCategories = showAllIcons
    ? CATEGORY_OPTIONS
    : CATEGORY_OPTIONS.filter((c) => c.isPrimary || c.icon === value.categoryIcon);

  return (
    <form onSubmit={handleFormSubmit} className="space-y-5">
      {/* 頂部快選範本列 ＋ 貼上文字自動填格 */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
            ⚡ 常用勤務情境一鍵快選（點選自動填格）
          </span>
          <button
            type="button"
            onClick={() => setPasteOpen((o) => !o)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-900 hover:bg-indigo-100"
          >
            <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
            📥 貼上文字自動填格
          </button>
        </div>

        {snippets.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {snippets.map((snip) => (
              <div key={snip.id} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => handleApplySnippet(snip)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 shadow-sm transition hover:border-emerald-400 hover:bg-emerald-50"
                >
                  <span>{snip.icon}</span>
                  <span>{snip.name}</span>
                </button>
                {snip.isCustom && onDeleteCustomSnippet && (
                  <button
                    type="button"
                    onClick={() => onDeleteCustomSnippet(snip.id)}
                    aria-label={`刪除自訂範本 ${snip.name}`}
                    className="-ml-1 inline-flex min-h-[44px] min-w-[32px] items-center justify-center text-slate-400 hover:text-red-600"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {pasteOpen && (
          <div className="mt-3 space-y-2 rounded-xl border border-indigo-200 bg-white p-3">
            <label htmlFor="single-paste-box" className="block text-xs font-bold text-indigo-950">
              貼上 LINE 群組傳來的單筆勤務訊息（自動拆出時間、地點、車號、人員）：
            </label>
            <textarea
              id="single-paste-box"
              rows={3}
              value={pasteRaw}
              onChange={(e) => setPasteRaw(e.target.value)}
              placeholder="例：0830-1100 伙食採買勤務➡️南美崙餐廳&#10;車號：軍3-24142 採買車｜車長：上士陳智駿｜駕駛：中士趙緯襦"
              className="w-full rounded-xl border border-slate-300 p-2.5 text-sm"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleSmartSinglePaste}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
              >
                解析並填入表單
              </button>
            </div>
          </div>
        )}
      </div>

      {savedToast && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900"
        >
          ⭐ {savedToast}
        </div>
      )}

      {/* 即時防撞雷達橫幅 */}
      <ConflictBanner issues={liveConflicts} compact />

      {/* 區塊 1：燈號、時間與標題 */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-extrabold text-slate-900">1. 勤務燈號、時段與任務名稱</span>
          <button
            type="button"
            onClick={() => setShowAllIcons((s) => !s)}
            className="min-h-[44px] rounded-xl px-2.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50"
          >
            {showAllIcons ? '收合進階圖示' : '＋展開用餐／五查／傳統符號'}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {visibleCategories.map((c) => {
            const active = value.categoryIcon === c.icon;
            return (
              <button
                key={c.icon}
                type="button"
                onClick={() => updateField('categoryIcon', c.icon)}
                aria-pressed={active}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition sm:text-sm ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span>{c.label}</span>
              </button>
            );
          })}
        </div>

        {/* 快速起點時間膠囊 */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-slate-500">常用起點：</span>
          {QUICK_START_TIMES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                onChange({ ...value, isTBD: false, startTime: t });
              }}
              className={`min-h-[44px] rounded-xl px-2.5 py-1 font-mono text-xs font-bold transition ${
                !value.isTBD && value.startTime === t
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-3">
            <label htmlFor="field-start-time" className="mb-1 block text-xs font-bold text-slate-700">
              開始時間 (4碼) *
            </label>
            <input
              id="field-start-time"
              type="text"
              inputMode="numeric"
              maxLength={4}
              disabled={value.isTBD}
              value={value.startTime}
              onChange={(e) => updateField('startTime', e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="0830"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-base font-bold disabled:bg-slate-100"
            />
          </div>

          <div className="sm:col-span-3">
            <label htmlFor="field-end-time" className="mb-1 block text-xs font-bold text-slate-700">
              結束時間 (選填)
            </label>
            <input
              id="field-end-time"
              type="text"
              inputMode="numeric"
              maxLength={4}
              disabled={value.isTBD}
              value={value.endTime}
              onChange={(e) => updateField('endTime', e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="1100"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-base font-bold disabled:bg-slate-100"
            />
          </div>

          <div className="flex flex-wrap items-end gap-4 sm:col-span-6">
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-bold text-slate-700">
              <input
                type="checkbox"
                checked={value.isTBD}
                onChange={(e) => updateField('isTBD', e.target.checked)}
                className="h-4 w-4 accent-emerald-600"
              />
              <span>時間未定（排入待定區）</span>
            </label>

            {isAdminMode && (
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-semibold text-slate-600">
                <input
                  type="checkbox"
                  checked={value.isRoutineBase}
                  onChange={(e) => updateField('isRoutineBase', e.target.checked)}
                  className="h-4 w-4 accent-emerald-600"
                />
                <span>固定例行作息底板</span>
              </label>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="field-title" className="mb-1 block text-xs font-bold text-slate-700">
            任務名稱 *
          </label>
          <input
            id="field-title"
            type="text"
            value={value.title}
            onChange={(e) => updateField('title', e.target.value)}
            placeholder="例：成功彈庫空殼及實彈繳彈作業 ／ 101會議室營務會報"
            className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-base font-bold text-slate-900"
          />
        </div>
      </section>

      {/* 區塊 2：精準集合地點／行車路線與前置報到 */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-sm font-extrabold text-slate-900">
              2. 📍 精準集合地點／行車路線與前置報到
            </span>
            <p className="text-xs text-slate-500">
              營區廣大，請務必標明「XX營區／營外地區＋哪棟建築門口或集合區」，避免官兵找不到集合點
            </p>
          </div>
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => updateField('routeMode', 'venue')}
              className={`min-h-[40px] rounded-lg px-3 py-1 text-xs font-bold transition ${
                value.routeMode === 'venue' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              📍 單點／多點場地
            </button>
            <button
              type="button"
              onClick={() => updateField('routeMode', 'route')}
              className={`min-h-[40px] rounded-lg px-3 py-1 text-xs font-bold transition ${
                value.routeMode === 'route' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              🛣️ 起訖路線 (A➡️B)
            </button>
          </div>
        </div>

        {/* 駐地／各基地營區／營外地區／個人詞庫快選 */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-100 pb-2">
          {(
            [
              '南埔營區(精準點位)',
              '各基地營區點位',
              '營外地區(精準地標)',
              '個人詞庫',
            ] as const
          ).map((tabName) => (
            <button
              key={tabName}
              type="button"
              onClick={() => setLocGroupTab(tabName)}
              className={`min-h-[44px] rounded-xl px-3 py-1.5 text-xs font-bold ${
                locGroupTab === tabName
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {tabName}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(locGroupTab === '個人詞庫' ? dict.locations : LOCATION_GROUPS[locGroupTab]).map((loc) => {
            const selected = value.locations.includes(loc);
            return (
              <button
                key={loc}
                type="button"
                onClick={() => updateField('locations', toggleArrayItem(value.locations, loc))}
                className={`min-h-[44px] rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                  selected
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {loc}
              </button>
            );
          })}
        </div>

        {/* 營區／營外地區 ＋ 詳細建築地標組裝器 */}
        <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-extrabold text-emerald-950">
              🎯 自訂精準地點（先選營區／營外，再填建築樓層或集合門口）：
            </span>
            {CAMP_AREA_PREFIXES.map((prefix) => (
              <button
                key={prefix}
                type="button"
                onClick={() => setLocAreaPrefix(prefix)}
                className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-bold ${
                  locAreaPrefix === prefix
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'bg-white text-slate-700 ring-1 ring-slate-300'
                }`}
              >
                {prefix}－
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="loc-batch-input" className="visually-hidden">
              精準集合地點細部說明
            </label>
            <input
              id="loc-batch-input"
              type="text"
              value={locBatchInput}
              onChange={(e) => setLocBatchInput(e.target.value)}
              onBlur={handleAddLocationsBatch}
              onKeyDown={(e) => {
                if (isIMESafeEnter(e)) {
                  e.preventDefault();
                  handleAddLocationsBatch();
                }
              }}
              placeholder={`將自動冠上「${locAreaPrefix}－」：請填寫明確位置（如：砲二連1樓中山室門口、彰化高鐵站東側臨停區）`}
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            />
            <button
              type="button"
              onClick={handleAddLocationsBatch}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              組合加入精準地點
            </button>
          </div>
        </div>

        {value.locations.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-500">已選順序：</span>
              {value.locations.map((loc, idx) => {
                const lacksCampPrefix = !/營區|營外|應變中心/.test(loc);
                return (
                  <span
                    key={`${loc}-${idx}`}
                    className={`inline-flex min-h-[44px] flex-wrap items-center gap-1.5 rounded-xl px-3 py-1 text-xs font-bold ring-1 ${
                      lacksCampPrefix
                        ? 'bg-amber-50 text-amber-950 ring-amber-300'
                        : 'bg-emerald-50 text-emerald-950 ring-emerald-200'
                    }`}
                  >
                    <span>
                      {value.routeMode === 'route' && idx > 0 ? `➡️ ${loc}` : loc}
                    </span>
                    {lacksCampPrefix && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = [...value.locations];
                          next[idx] = `${locAreaPrefix}－${loc}`;
                          updateField('locations', next);
                        }}
                        className="rounded bg-amber-200/80 px-1.5 py-0.5 text-[11px] font-extrabold text-amber-950 hover:bg-amber-300"
                      >
                        ＋補冠「{locAreaPrefix}－」
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        addStringItemToDict('locations', loc);
                        toastDict(`已將「${loc}」存入常用精準地點詞庫`);
                      }}
                      aria-label={`將 ${loc} 存入個人詞庫`}
                      className="text-amber-500 hover:text-amber-600"
                    >
                      <Star className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateField(
                          'locations',
                          value.locations.filter((_, i) => i !== idx)
                        )
                      }
                      aria-label={`移除地點 ${loc}`}
                      className="text-slate-400 hover:text-red-600"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* 前置報到時間 (preTimes) */}
        <div className="border-t border-slate-100 pt-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700">
              ⏰ 前置集合／報到提醒（選填，如 0720 於「南埔營區－彈藥危機庫房鐵門前」向陳嘉瑋報到）
            </span>
            <button
              type="button"
              onClick={() =>
                updateField('preTimes', [
                  ...value.preTimes,
                  {
                    id: `pt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    timeStr: '',
                    location: '',
                    reportTo: '',
                    phone: '',
                    freeText: '',
                  },
                ])
              }
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-900 hover:bg-indigo-100"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新增前置提醒
            </button>
          </div>

          {value.preTimes.length > 0 && (
            <div className="mt-2 space-y-2">
              {value.preTimes.map((pt, idx) => (
                <div
                  key={pt.id}
                  className="grid grid-cols-1 gap-2 rounded-xl border border-indigo-100 bg-indigo-50/40 p-2.5 sm:grid-cols-12"
                >
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    aria-label="前置四碼時間"
                    placeholder="時間如 0720"
                    value={pt.timeStr}
                    onChange={(e) => {
                      const next = [...value.preTimes];
                      next[idx] = { ...pt, timeStr: e.target.value.replace(/\D/g, '').slice(0, 4) };
                      updateField('preTimes', next);
                    }}
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-mono sm:col-span-2"
                  />
                  <input
                    type="text"
                    aria-label="前置精準集合地點"
                    placeholder="精準集合點(如:南埔營區－危機庫房鐵門前)"
                    value={pt.location || ''}
                    onChange={(e) => {
                      const next = [...value.preTimes];
                      next[idx] = { ...pt, location: e.target.value };
                      updateField('preTimes', next);
                    }}
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm sm:col-span-3"
                  />
                  <input
                    type="text"
                    aria-label="報到聯絡人與電話"
                    placeholder="聯絡人(可連打電話)"
                    value={pt.reportTo || ''}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const tel = formatTaiwanPhone(raw);
                      const cleanName = tel
                        ? raw.replace(/(09\d{2})[-\s]?(\d{3})[-\s]?(\d{3})/, '').trim()
                        : raw;
                      const next = [...value.preTimes];
                      next[idx] = {
                        ...pt,
                        reportTo: cleanName,
                        phone: tel || pt.phone,
                      };
                      updateField('preTimes', next);
                    }}
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm sm:col-span-3"
                  />
                  <input
                    type="text"
                    aria-label="前置彈性說明"
                    placeholder="補充說明(如專車抵達前30分)"
                    value={pt.freeText}
                    onChange={(e) => {
                      const next = [...value.preTimes];
                      next[idx] = { ...pt, freeText: e.target.value };
                      updateField('preTimes', next);
                    }}
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm sm:col-span-3"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateField(
                        'preTimes',
                        value.preTimes.filter((_, i) => i !== idx)
                      )
                    }
                    aria-label="刪除此筆前置提醒"
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg text-red-600 hover:bg-red-50 sm:col-span-1"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 區塊 3：出席長官九宮格與召集人 */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <span className="block text-sm font-extrabold text-slate-900">
          3. 🌟 出席長官九宮格與主持人／召集人
        </span>

        <div className="flex flex-wrap gap-1.5">
          {DEFAULT_VIPS.map((vip) => {
            const active = value.vips.includes(vip);
            return (
              <button
                key={vip}
                type="button"
                onClick={() => updateField('vips', toggleArrayItem(value.vips, vip))}
                className={`min-h-[44px] rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                  active
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                🌟 {vip}
              </button>
            );
          })}
        </div>

        <div className="flex gap-2">
          <label htmlFor="custom-vip-input" className="visually-hidden">
            新增其他出席長官職稱
          </label>
          <input
            id="custom-vip-input"
            type="text"
            value={vipCustomInput}
            onChange={(e) => setVipCustomInput(e.target.value)}
            onKeyDown={(e) => {
              if (isIMESafeEnter(e) && vipCustomInput.trim()) {
                e.preventDefault();
                updateField(
                  'vips',
                  Array.from(new Set([...value.vips, ...splitBatchTokens(vipCustomInput)]))
                );
                setVipCustomInput('');
              }
            }}
            placeholder="新增其他上級長官（如：旅長、指揮官）"
            className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
          />
          <button
            type="button"
            onClick={() => {
              if (!vipCustomInput.trim()) return;
              updateField(
                'vips',
                Array.from(new Set([...value.vips, ...splitBatchTokens(vipCustomInput)]))
              );
              setVipCustomInput('');
            }}
            className="min-h-[44px] rounded-xl bg-slate-800 px-3.5 text-xs font-bold text-white"
          >
            加入長官
          </button>
        </div>

        {/* 個人詞庫常派人員快選帶入召集人 */}
        {dict.people.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-xs font-semibold text-slate-500">詞庫快選帶入召集人：</span>
            {dict.people.slice(0, 8).map((p) => (
              <button
                key={p.rankName}
                type="button"
                onClick={() =>
                  updateField('convenor', {
                    rankName: p.rankName,
                    unit: p.unit,
                    phone: p.phone,
                    rolePrefix: value.convenor?.rolePrefix || '召集人：',
                  })
                }
                className="min-h-[44px] rounded-xl border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
              >
                {p.rankName}
                {p.phone ? ` (${p.phone.slice(0, 4)}...)` : ''}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="field-host" className="mb-1 block text-xs font-bold text-slate-700">
              主持人（選填，支援連打電話自動分離）
            </label>
            <input
              id="field-host"
              type="text"
              value={
                value.host?.rankName
                  ? `${value.host.rankName}${value.host.phone ? ` ${value.host.phone}` : ''}`
                  : ''
              }
              onChange={(e) => {
                const raw = e.target.value;
                if (!raw.trim()) {
                  updateField('host', undefined);
                  return;
                }
                const tel = formatTaiwanPhone(raw);
                const rankName = tel
                  ? raw.replace(/(09\d{2})[-\s]?(\d{3})[-\s]?(\d{3})/, '').trim()
                  : raw.trim();
                updateField('host', {
                  rankName,
                  phone: tel || value.host?.phone,
                  rolePrefix: '主持人：',
                });
              }}
              placeholder="例：副營長 或 少校林志豪 0912345678"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="field-convenor" className="mb-1 block text-xs font-bold text-slate-700">
              召集人／主責帶隊官（選填，自動萃取電話）
            </label>
            <div className="flex gap-1.5">
              <input
                id="field-convenor"
                type="text"
                value={
                  value.convenor?.rankName
                    ? `${value.convenor.rankName}${value.convenor.phone ? ` ${value.convenor.phone}` : ''}`
                    : ''
                }
                onChange={(e) => {
                  const raw = e.target.value;
                  if (!raw.trim()) {
                    updateField('convenor', undefined);
                    return;
                  }
                  const tel = formatTaiwanPhone(raw);
                  const rankName = tel
                    ? raw.replace(/(09\d{2})[-\s]?(\d{3})[-\s]?(\d{3})/, '').trim()
                    : raw.trim();
                  updateField('convenor', {
                    rankName,
                    unit: value.convenor?.unit || value.reporter?.unit,
                    phone: tel,
                    rolePrefix: value.convenor?.rolePrefix || '召集人：',
                  });
                }}
                placeholder="例：中尉楊華仲 0912345678"
                className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              {value.convenor?.rankName && (
                <button
                  type="button"
                  onClick={() => {
                    if (value.convenor) {
                      upsertPersonInDict(value.convenor);
                      toastDict(`已將「${value.convenor.rankName}」存入個人詞庫`);
                    }
                  }}
                  aria-label="將召集人存入常用詞庫"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-600 hover:bg-amber-100"
                >
                  <Star className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 區塊 4：公差兵力模式、連隊抽調水位與衛哨四班 */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-extrabold text-slate-900">4. 參加人員／公差派遣與夜哨編組</span>
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {(
              [
                { id: 'quota', label: '文字配額' },
                { id: 'per_unit', label: '分連人數' },
                { id: 'named', label: '分連點名' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() =>
                  updateField('manpower', { ...value.manpower, mode: m.id })
                }
                className={`min-h-[40px] rounded-lg px-3 py-1 text-xs font-bold transition ${
                  value.manpower.mode === m.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {value.manpower.mode === 'quota' && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {['全營官兵同仁', '各連派遣2員公差', '各連值星自行掌握', '留守官兵同仁'].map(
                (preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() =>
                      updateField('manpower', { ...value.manpower, quotaText: preset })
                    }
                    className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    {preset}
                  </button>
                )
              )}
            </div>
            <input
              type="text"
              aria-label="人員配額文字描述"
              value={value.manpower.quotaText}
              onChange={(e) =>
                updateField('manpower', { ...value.manpower, quotaText: e.target.value })
              }
              placeholder="輸入參加對象說明，如：各連軍械士及值星官"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        )}

        {value.manpower.mode === 'per_unit' && (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {COMPANY_UNITS.map((unit) => {
              const count = value.manpower.unitCounts[unit] || 0;
              return (
                <div
                  key={unit}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-center"
                >
                  <div className="text-xs font-extrabold text-slate-800">{unit}</div>
                  <div className="mt-1.5 flex items-center justify-center gap-2">
                    <button
                      type="button"
                      aria-label={`減少 ${unit} 公差人數`}
                      onClick={() =>
                        updateField('manpower', {
                          ...value.manpower,
                          unitCounts: {
                            ...value.manpower.unitCounts,
                            [unit]: Math.max(0, count - 1),
                          },
                        })
                      }
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-800 hover:bg-slate-100"
                    >
                      <Minus className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span className="w-8 font-mono text-base font-extrabold text-slate-900">
                      {count}
                    </span>
                    <button
                      type="button"
                      aria-label={`增加 ${unit} 公差人數`}
                      onClick={() =>
                        updateField('manpower', {
                          ...value.manpower,
                          unitCounts: {
                            ...value.manpower.unitCounts,
                            [unit]: count + 1,
                          },
                        })
                      }
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {value.manpower.mode === 'named' && (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="選擇點名連隊"
                value={namedUnitTarget}
                onChange={(e) => setNamedUnitTarget(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold"
              >
                {UNIT_LIST.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="一框連打人員姓名與電話"
                value={namedBatchInput}
                onChange={(e) => setNamedBatchInput(e.target.value)}
                onBlur={handleAddNamedPeopleBatch}
                onKeyDown={(e) => {
                  if (isIMESafeEnter(e)) {
                    e.preventDefault();
                    handleAddNamedPeopleBatch();
                  }
                }}
                placeholder="一框連打：上兵賴清德 0912345678；下士韓國瑜、少尉蔡英文"
                className="min-h-[44px] min-w-[220px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
              <button
                type="button"
                onClick={handleAddNamedPeopleBatch}
                className="min-h-[44px] rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700"
              >
                拆分加入
              </button>
            </div>

            {dict.people.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {dict.people.map((dp) => (
                  <button
                    key={dp.rankName}
                    type="button"
                    onClick={() => {
                      const targetU = dp.unit || namedUnitTarget;
                      const list = value.manpower.namedByUnit[targetU] || [];
                      if (list.some((x) => x.rankName === dp.rankName)) return;
                      updateField('manpower', {
                        ...value.manpower,
                        namedByUnit: {
                          ...value.manpower.namedByUnit,
                          [targetU]: [...list, dp],
                        },
                      });
                    }}
                    className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-emerald-50"
                  >
                    ＋ {dp.unit ? `[${dp.unit}] ` : ''}
                    {dp.rankName}
                  </button>
                ))}
              </div>
            )}

            {Object.entries(value.manpower.namedByUnit).map(([u, list]) => {
              if (!list || list.length === 0) return null;
              return (
                <div key={u} className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-slate-900 px-2 py-0.5 text-xs font-bold text-white">
                    {u}
                  </span>
                  {list.map((person: ContactPerson, pIdx: number) => (
                    <span
                      key={`${person.rankName}-${pIdx}`}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white px-3 py-1 text-xs font-bold text-slate-800 ring-1 ring-slate-200"
                    >
                      <span>{person.rankName}</span>
                      {person.phone && (
                        <span className="font-mono text-emerald-700">📞{person.phone}</span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          upsertPersonInDict({ ...person, unit: u });
                          toastDict(`已將「${person.rankName}」存入個人詞庫`);
                        }}
                        aria-label={`收藏 ${person.rankName} 至個人詞庫`}
                        className="text-amber-500 hover:text-amber-600"
                      >
                        <Star className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const nextList = list.filter((_, i) => i !== pIdx);
                          updateField('manpower', {
                            ...value.manpower,
                            namedByUnit: {
                              ...value.manpower.namedByUnit,
                              [u]: nextList,
                            },
                          });
                        }}
                        aria-label={`移除 ${person.rankName}`}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-600">
            <span className="font-bold text-slate-800">📊 該時段各連已外派公差水位：</span>
            {COMPANY_UNITS.map((u) => (
              <span
                key={u}
                className={`rounded-lg px-2 py-0.5 font-mono font-bold ${
                  (waterLevels[u] || 0) >= 6
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-white text-slate-700 ring-1 ring-slate-200'
                }`}
              >
                {u} {waterLevels[u] || 0}員
              </span>
            ))}
          </div>

          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 font-bold text-slate-700">
            <input
              type="checkbox"
              checked={value.manpower.includeVehicleCrew}
              onChange={(e) =>
                updateField('manpower', {
                  ...value.manpower,
                  includeVehicleCrew: e.target.checked,
                })
              }
              className="h-4 w-4 accent-emerald-600"
            />
            <span>附加「（包含車長駕駛）」</span>
          </label>
        </div>

        {/* 衛哨四班快填區 */}
        <div className="border-t border-slate-100 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700">
              🔰 衛哨／夜哨四班輪值表（如彈藥庫夜哨、安全士官）
            </span>
            <button
              type="button"
              onClick={() =>
                updateField('guardShifts', [
                  ...value.guardShifts,
                  createDefaultGuardShiftGroup('彈藥庫夜哨人員'),
                ])
              }
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新增四班衛哨格
            </button>
          </div>

          {value.guardShifts.map((gs, gIdx) => (
            <div
              key={gs.id}
              className="mt-2 space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  aria-label="衛哨編組標題"
                  value={gs.shiftTitle}
                  onChange={(e) => {
                    const next = [...value.guardShifts];
                    next[gIdx] = { ...gs, shiftTitle: e.target.value };
                    updateField('guardShifts', next);
                  }}
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm font-bold"
                />
                <button
                  type="button"
                  onClick={() =>
                    updateField(
                      'guardShifts',
                      value.guardShifts.filter((_, i) => i !== gIdx)
                    )
                  }
                  aria-label="刪除衛哨編組"
                  className="min-h-[44px] min-w-[44px] rounded-lg text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="mx-auto h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {gs.slots.map((slot, sIdx) => (
                  <div key={slot.period}>
                    <label className="mb-0.5 block font-mono text-xs font-bold text-emerald-800">
                      {slot.period} 班
                    </label>
                    <input
                      type="text"
                      value={slot.person}
                      onChange={(e) => {
                        const next = [...value.guardShifts];
                        const slots = [...gs.slots];
                        slots[sIdx] = { ...slot, person: e.target.value };
                        next[gIdx] = { ...gs, slots };
                        updateField('guardShifts', next);
                      }}
                      placeholder="如：一兵游泓哲"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 區塊 5：派車雙軌編組（出車保管單位 vs 開車執行單位） */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-extrabold text-slate-900">
            5. 🚗 派車雙軌資訊（出車保管單位 vs 開車執行單位）
          </span>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => handleAddBlankVehicle(0)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
            >
              <Truck className="h-3.5 w-3.5" aria-hidden="true" />
              ＋新增派車明細
            </button>
            <button
              type="button"
              onClick={() =>
                updateField('vehicleGroups', [
                  ...value.vehicleGroups,
                  {
                    id: `vg-${Date.now()}`,
                    groupTitle: '子任務車隊（如：成功彈庫）',
                    displayStyle: 'multiline',
                    vehicles: [],
                  },
                ])
              }
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              ＋車隊子分組
            </button>
          </div>
        </div>

        {/* 個人詞庫常用保管車一鍵帶入（僅帶入車號＋保管單位，當趟車長駕駛彈性選填） */}
        {dict.vehicles.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-500">保管車號快選：</span>
            {dict.vehicles.map((dv) => {
              const extraLabel = [dv.purpose, dv.note].filter(Boolean).join('・');
              return (
                <button
                  key={dv.plate}
                  type="button"
                  onClick={() => {
                    const groups = [...ensureFirstVehicleGroup()];
                    groups[0] = {
                      ...groups[0],
                      vehicles: [
                        ...groups[0].vehicles,
                        {
                          id: `ve-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                          icon: dv.icon,
                          plate: dv.plate,
                          purpose: dv.purpose || '',
                          custodianUnit: dv.custodianUnit,
                          operatingUnit: value.reporter?.unit || dv.custodianUnit,
                          commander: '',
                          driver: '',
                          note: dv.note || '',
                        },
                      ],
                    };
                    updateField('vehicleGroups', groups);
                  }}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-bold text-slate-800 hover:bg-emerald-50"
                >
                  {dv.icon} {dv.plate}｜{dv.custodianUnit}保管
                  {extraLabel ? `（${extraLabel}）` : ''}
                </button>
              );
            })}
          </div>
        )}

        {/* 車號連打快速解析框 */}
        <div className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="veh-quick-input" className="visually-hidden">
            車號連打快速解析
          </label>
          <input
            id="veh-quick-input"
            type="text"
            value={vehicleQuickInput}
            onChange={(e) => setVehicleQuickInput(e.target.value)}
            onKeyDown={(e) => {
              if (isIMESafeEnter(e)) {
                e.preventDefault();
                handleQuickAddVehicles();
              }
            }}
            placeholder="連打快填：軍3-24146 營部連；軍3-24142 砲一連（只需車號＋保管單位，用途可選填）"
            className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={handleQuickAddVehicles}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-slate-100 px-3.5 text-xs font-bold text-slate-800 hover:bg-slate-200"
          >
            解析車號加入
          </button>
        </div>

        {value.vehicleGroups.map((vg, gIdx) => (
          <div
            key={vg.id}
            className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                aria-label="車隊分組標題"
                value={vg.groupTitle}
                onChange={(e) => {
                  const next = [...value.vehicleGroups];
                  next[gIdx] = { ...vg, groupTitle: e.target.value };
                  updateField('vehicleGroups', next);
                }}
                placeholder="車隊分組標題（無分組可留空，例：營外地區－成功彈庫車隊）"
                className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold sm:text-sm"
              />
              <button
                type="button"
                onClick={() => handleAddBlankVehicle(gIdx)}
                className="min-h-[44px] rounded-xl bg-white px-3 text-xs font-bold text-emerald-700 ring-1 ring-emerald-300"
              >
                ＋本組加車
              </button>
            </div>

            {vg.vehicles.map((v, vIdx) => {
              const patchVehicle = (patch: Partial<VehicleEntry>) => {
                const nextGroups = [...value.vehicleGroups];
                const nextVehicles = [...vg.vehicles];
                nextVehicles[vIdx] = { ...v, ...patch };
                nextGroups[gIdx] = { ...vg, vehicles: nextVehicles };
                updateField('vehicleGroups', nextGroups);
              };

              return (
                <div
                  key={v.id}
                  className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
                >
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-12">
                    <select
                      aria-label="車種圖示"
                      value={v.icon}
                      onChange={(e) => patchVehicle({ icon: e.target.value as '🚗' | '🚛' })}
                      className="min-h-[44px] rounded-lg border border-slate-300 px-2 text-sm sm:col-span-2"
                    >
                      <option value="🚗">🚗 輕型車</option>
                      <option value="🚛">🚛 大貨/中戰</option>
                    </select>
                    <input
                      type="text"
                      aria-label="軍車車號"
                      placeholder="車號(軍3-24146)"
                      value={v.plate}
                      onChange={(e) => patchVehicle({ plate: e.target.value.toUpperCase() })}
                      className="min-h-[44px] rounded-lg border border-slate-300 px-2.5 font-mono text-sm font-bold sm:col-span-3"
                    />
                    <input
                      type="text"
                      aria-label="派車任務用途(選填)"
                      placeholder="當趟用途(選填,如採買車)"
                      value={v.purpose}
                      onChange={(e) => patchVehicle({ purpose: e.target.value })}
                      className="min-h-[44px] rounded-lg border border-slate-300 px-2.5 text-sm sm:col-span-3"
                    />
                    <select
                      aria-label="出車保管單位"
                      value={v.custodianUnit}
                      onChange={(e) => patchVehicle({ custodianUnit: e.target.value })}
                      className="min-h-[44px] rounded-lg border border-amber-300 bg-amber-50/50 px-2 text-xs font-bold text-amber-950 sm:col-span-2"
                    >
                      {UNIT_LIST.map((u) => (
                        <option key={u} value={u}>
                          保管：{u}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="開車執行單位"
                      value={v.operatingUnit}
                      onChange={(e) => patchVehicle({ operatingUnit: e.target.value })}
                      className="min-h-[44px] rounded-lg border border-blue-300 bg-blue-50/50 px-2 text-xs font-bold text-blue-950 sm:col-span-2"
                    >
                      {UNIT_LIST.map((u) => (
                        <option key={u} value={u}>
                          執行：{u}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* 當趟車長／駕駛彈性填寫 ＋ 常派人員一鍵點入 */}
                  {dict.people.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 text-xs">
                      <span className="text-slate-400">點選帶入當趟車長／駕駛：</span>
                      {dict.people.slice(0, 6).map((p) => (
                        <button
                          key={p.rankName}
                          type="button"
                          onClick={() => {
                            if (!v.commander) {
                              patchVehicle({ commander: p.rankName, commanderPhone: p.phone });
                            } else {
                              patchVehicle({ driver: p.rankName, driverPhone: p.phone });
                            }
                          }}
                          className="min-h-[34px] rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-emerald-50"
                        >
                          ＋{p.rankName}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <input
                      type="text"
                      aria-label="當趟車長級職姓名與電話"
                      placeholder="當趟車長(選填，可連打電話)"
                      value={
                        v.commander
                          ? `${v.commander}${v.commanderPhone ? ` ${v.commanderPhone}` : ''}`
                          : ''
                      }
                      onChange={(e) => {
                        const raw = e.target.value;
                        const tel = formatTaiwanPhone(raw);
                        const name = tel
                          ? raw.replace(/(09\d{2})[-\s]?(\d{3})[-\s]?(\d{3})/, '').trim()
                          : raw;
                        patchVehicle({ commander: name, commanderPhone: tel || v.commanderPhone });
                      }}
                      className="min-h-[44px] rounded-lg border border-slate-300 px-2.5 text-sm sm:col-span-4"
                    />
                    <input
                      type="text"
                      aria-label="當趟駕駛級職姓名與電話"
                      placeholder="當趟駕駛(選填，可連打電話)"
                      value={
                        v.driver ? `${v.driver}${v.driverPhone ? ` ${v.driverPhone}` : ''}` : ''
                      }
                      onChange={(e) => {
                        const raw = e.target.value;
                        const tel = formatTaiwanPhone(raw);
                        const name = tel
                          ? raw.replace(/(09\d{2})[-\s]?(\d{3})[-\s]?(\d{3})/, '').trim()
                          : raw;
                        patchVehicle({ driver: name, driverPhone: tel || v.driverPhone });
                      }}
                      className="min-h-[44px] rounded-lg border border-slate-300 px-2.5 text-sm sm:col-span-4"
                    />
                    <input
                      type="text"
                      aria-label="車輛彈性備註"
                      placeholder="彈性備註(選填，如3.5T/第2梯)"
                      value={v.note || ''}
                      onChange={(e) => patchVehicle({ note: e.target.value })}
                      className="min-h-[44px] rounded-lg border border-slate-300 px-2.5 text-sm sm:col-span-2"
                    />
                    <div className="flex items-center justify-end gap-1 sm:col-span-2">
                      {v.plate && (
                        <button
                          type="button"
                          onClick={() => {
                            upsertVehicleInDict({
                              plate: v.plate,
                              icon: v.icon,
                              purpose: '',
                              custodianUnit: v.custodianUnit,
                              note: v.note,
                            });
                            toastDict(`已將「${v.plate}（${v.custodianUnit}保管）」存入詞庫（不綁人名）`);
                          }}
                          aria-label={`將車號 ${v.plate} 與保管單位存入詞庫`}
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-amber-500 hover:bg-amber-50"
                        >
                          <Star className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const nextGroups = [...value.vehicleGroups];
                          nextGroups[gIdx] = {
                            ...vg,
                            vehicles: vg.vehicles.filter((_, i) => i !== vIdx),
                          };
                          updateField('vehicleGroups', nextGroups);
                        }}
                        aria-label="刪除此輛派車"
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </section>

      {/* 區塊 6：攜帶資料、器材工具、服裝、律定事項與配置附圖 */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <span className="block text-sm font-extrabold text-slate-900">
          6. 📄 資料・🛠️ 工具・👕 服裝・⚠️ 律定與交管附圖
        </span>

        {/* 攜帶資料 */}
        <div className="space-y-1.5">
          <div className="text-xs font-bold text-slate-700">📄 攜帶資料簿冊</div>
          <div className="flex flex-wrap gap-1.5">
            {DEFAULT_DOCUMENTS.map((d) => {
              const active = value.documents.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => updateField('documents', toggleArrayItem(value.documents, d))}
                  className={`min-h-[44px] rounded-xl px-2.5 py-1 text-xs font-bold ${
                    active
                      ? 'bg-sky-600 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  {d}
                </button>
              );
            })}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              aria-label="自訂攜帶資料連打"
              value={docInput}
              onChange={(e) => setDocInput(e.target.value)}
              onKeyDown={(e) => {
                if (isIMESafeEnter(e) && docInput.trim()) {
                  e.preventDefault();
                  updateField(
                    'documents',
                    Array.from(new Set([...value.documents, ...splitBatchTokens(docInput)]))
                  );
                  setDocInput('');
                }
              }}
              placeholder="連打其他攜帶資料..."
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 text-sm"
            />
            <button
              type="button"
              onClick={() => {
                if (!docInput.trim()) return;
                updateField(
                  'documents',
                  Array.from(new Set([...value.documents, ...splitBatchTokens(docInput)]))
                );
                setDocInput('');
              }}
              className="min-h-[44px] rounded-xl bg-slate-800 px-3 text-xs font-bold text-white"
            >
              加入
            </button>
          </div>
        </div>

        {/* 工具器材 */}
        <div className="space-y-1.5">
          <div className="text-xs font-bold text-slate-700">🛠️ 攜帶工具器材與負責連隊</div>
          <div className="flex flex-wrap gap-1.5">
            {Array.from(new Set([...DEFAULT_TOOLS, ...dict.materialsAndRules])).map((t) => {
              const active = value.tools.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => updateField('tools', toggleArrayItem(value.tools, t))}
                  className={`min-h-[44px] rounded-xl px-2.5 py-1 text-xs font-bold ${
                    active
                      ? 'bg-orange-600 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  {t}
                </button>
              );
            })}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              aria-label="自訂器材工具連打"
              value={toolInput}
              onChange={(e) => setToolInput(e.target.value)}
              onKeyDown={(e) => {
                if (isIMESafeEnter(e) && toolInput.trim()) {
                  e.preventDefault();
                  const added = splitBatchTokens(toolInput);
                  updateField('tools', Array.from(new Set([...value.tools, ...added])));
                  setToolInput('');
                }
              }}
              placeholder="例：割草機*2台(砲二連負責)；貝殼桌*1張(砲二連)"
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 text-sm"
            />
            <button
              type="button"
              onClick={() => {
                if (!toolInput.trim()) return;
                const added = splitBatchTokens(toolInput);
                added.forEach((a) => addStringItemToDict('materialsAndRules', a));
                updateField('tools', Array.from(new Set([...value.tools, ...added])));
                setToolInput('');
                toastDict('已加入工具並同步存入常用詞庫');
              }}
              className="min-h-[44px] rounded-xl bg-slate-800 px-3 text-xs font-bold text-white"
            >
              加入＋存詞庫
            </button>
          </div>
        </div>

        {/* 服裝配件 */}
        <div className="space-y-1.5">
          <div className="text-xs font-bold text-slate-700">👕 服裝與配件規定</div>
          <div className="flex flex-wrap gap-1.5">
            {Array.from(new Set([...DEFAULT_UNIFORMS, ...dict.uniforms])).map((u) => {
              const active = value.uniforms.includes(u);
              return (
                <button
                  key={u}
                  type="button"
                  onClick={() => updateField('uniforms', toggleArrayItem(value.uniforms, u))}
                  className={`min-h-[44px] rounded-xl px-2.5 py-1 text-xs font-bold ${
                    active
                      ? 'bg-teal-600 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  {u}
                </button>
              );
            })}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              aria-label="自訂服裝配件連打"
              value={uniformInput}
              onChange={(e) => setUniformInput(e.target.value)}
              onKeyDown={(e) => {
                if (isIMESafeEnter(e) && uniformInput.trim()) {
                  e.preventDefault();
                  updateField(
                    'uniforms',
                    Array.from(new Set([...value.uniforms, ...splitBatchTokens(uniformInput)]))
                  );
                  setUniformInput('');
                }
              }}
              placeholder="新增其他服裝配件..."
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 text-sm"
            />
            <button
              type="button"
              onClick={() => {
                if (!uniformInput.trim()) return;
                updateField(
                  'uniforms',
                  Array.from(new Set([...value.uniforms, ...splitBatchTokens(uniformInput)]))
                );
                setUniformInput('');
              }}
              className="min-h-[44px] rounded-xl bg-slate-800 px-3 text-xs font-bold text-white"
            >
              加入
            </button>
          </div>
        </div>

        {/* 律定事項 */}
        <div className="space-y-2">
          <div className="text-xs font-bold text-slate-700">⚠️ 補充律定事項與安全叮嚀</div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <select
              aria-label="律定事項圖示"
              value={noteIcon}
              onChange={(e) => setNoteIcon(e.target.value)}
              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-2.5 text-sm"
            >
              {EXTRA_NOTE_ICONS.map((ic) => (
                <option key={ic} value={ic}>
                  {ic} 提醒符號
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="律定事項內容"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              onKeyDown={(e) => {
                if (isIMESafeEnter(e) && noteText.trim()) {
                  e.preventDefault();
                  updateField('extraNotes', [
                    ...value.extraNotes,
                    { icon: noteIcon, text: noteText.trim() },
                  ]);
                  setNoteText('');
                }
              }}
              placeholder="例：0820前完成簽到入座，手機置於養機場"
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 text-sm"
            />
            <button
              type="button"
              onClick={() => {
                if (!noteText.trim()) return;
                updateField('extraNotes', [
                  ...value.extraNotes,
                  { icon: noteIcon, text: noteText.trim() },
                ]);
                setNoteText('');
              }}
              className="min-h-[44px] rounded-xl bg-slate-800 px-4 text-xs font-bold text-white"
            >
              新增律定
            </button>
          </div>

          {value.extraNotes.length > 0 && (
            <div className="space-y-1.5">
              {value.extraNotes.map((n, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-medium text-slate-800 ring-1 ring-amber-200"
                >
                  <span>
                    {n.icon} {n.text}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateField(
                        'extraNotes',
                        value.extraNotes.filter((_, i) => i !== idx)
                      )
                    }
                    aria-label="刪除此條律定"
                    className="min-h-[36px] min-w-[36px] text-slate-400 hover:text-red-600"
                  >
                    <X className="mx-auto h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 交管圖／車隊排列／安檢配置圖上傳 */}
        <div className="space-y-2 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700">
              🖼️ 附加上傳示意圖（交管位置圖／車隊排列／安檢站配置，自動壓縮）
            </span>
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100">
              <Camera className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              <span>選擇手機照片或配置圖</span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleUploadImages}
                className="visually-hidden"
              />
            </label>
          </div>

          {value.attachmentImages.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {value.attachmentImages.map((src, idx) => (
                <div
                  key={idx}
                  className="relative overflow-hidden rounded-xl border border-slate-200"
                >
                  <img src={src} alt={`已上傳示意圖 ${idx + 1}`} className="h-20 w-24 object-cover" />
                  <button
                    type="button"
                    onClick={() =>
                      updateField(
                        'attachmentImages',
                        value.attachmentImages.filter((_, i) => i !== idx)
                      )
                    }
                    aria-label={`移除附圖 ${idx + 1}`}
                    className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-slate-900/80 text-white hover:bg-red-600"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 區塊 7：終極逃生門（純文字自由覆寫模式） */}
      <section className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-950 sm:text-sm">
            <FileEdit className="h-4 w-4 text-indigo-600" aria-hidden="true" />
            <span>✍️ 終極逃生門：純文字自由覆寫模式（仍依上方開始時間自動排序）</span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (value.rawTextOverride !== undefined) {
                updateField('rawTextOverride', undefined);
              } else {
                const currentRendered = formatSingleItemToLine(
                  { ...value, rawTextOverride: undefined },
                  { style: 'detailed', includePhone: false, compact: false }
                );
                updateField('rawTextOverride', currentRendered);
              }
            }}
            className="min-h-[44px] rounded-xl border border-indigo-300 bg-white px-3 py-1.5 text-xs font-bold text-indigo-900 hover:bg-indigo-100"
          >
            {value.rawTextOverride !== undefined ? '關閉純文字覆寫（恢復結構化）' : '開啟自由文字編輯'}
          </button>
        </div>

        {value.rawTextOverride !== undefined && (
          <textarea
            rows={5}
            aria-label="純文字自由覆寫內容"
            value={value.rawTextOverride}
            onChange={(e) => updateField('rawTextOverride', e.target.value)}
            className="mt-2.5 w-full rounded-xl border border-indigo-300 bg-white p-3 font-mono text-sm text-slate-900"
          />
        )}
      </section>

      {/* 區塊 8：💬 行程表 LINE 訊息版即時預覽（讓習慣看 LINE 文字的官兵邊選邊核對） */}
      <section className="space-y-2.5 rounded-2xl border-2 border-emerald-500/70 bg-[#0f172a] p-4 text-white shadow-elevated">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquareText className="h-5 w-5 text-emerald-400" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-extrabold text-white sm:text-base">
                💬 行程表 LINE 訊息版即時預覽（所見即所得）
              </h2>
              <p className="text-xs text-slate-300">
                上方點選的時間、精準地點、公差與車號，送出後在 LINE 工管表就會長這樣：
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-slate-800 px-2.5 py-1 font-bold text-slate-200">
              <input
                type="checkbox"
                checked={previewIncludePhone}
                onChange={(e) => setPreviewIncludePhone(e.target.checked)}
                className="h-3.5 w-3.5 accent-emerald-500"
              />
              <span>📞 含電話</span>
            </label>
            <button
              type="button"
              onClick={() =>
                setPreviewStyle((s) => (s === 'detailed' ? 'classic' : 'detailed'))
              }
              className="min-h-[38px] rounded-lg bg-slate-800 px-2.5 py-1 font-bold text-emerald-300 hover:bg-slate-700"
            >
              {previewStyle === 'detailed' ? '切換傳統精簡版' : '切換標準詳細版'}
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(liveLinePreviewText);
                  setCopiedLivePreview(true);
                  setTimeout(() => setCopiedLivePreview(false), 2000);
                } catch {
                  // ignore
                }
              }}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 font-bold text-white hover:bg-emerald-500"
            >
              {copiedLivePreview ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>已複製</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>複製此段 LINE 文字</span>
                </>
              )}
            </button>
          </div>
        </div>

        <pre className="whitespace-pre-wrap rounded-xl border border-slate-700 bg-white p-3.5 font-sans text-sm leading-relaxed text-slate-900">
          {liveLinePreviewText}
        </pre>
      </section>

      {/* 填報端撞期強制送出確認區 */}
      {requireConflictAckOnError && errorConflicts.length > 0 && (
        <div className="space-y-2 rounded-2xl border-2 border-red-300 bg-red-50 p-4">
          <div className="flex items-center gap-2 text-sm font-extrabold text-red-900">
            <ShieldAlert className="h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
            <span>偵測到時段重疊撞期！建議先微調時間，或勾選下方說明後強制送審：</span>
          </div>
          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-bold text-red-950">
            <input
              type="checkbox"
              checked={Boolean(value.conflictAck?.acknowledged)}
              onChange={(e) =>
                updateField('conflictAck', {
                  acknowledged: e.target.checked,
                  reason: value.conflictAck?.reason || '',
                })
              }
              className="h-4 w-4 accent-red-600"
            />
            <span>我已知悉撞期狀況，仍需強制送出此筆待審單</span>
          </label>
          {value.conflictAck?.acknowledged && (
            <input
              type="text"
              aria-label="強制送出撞期協調說明"
              value={value.conflictAck.reason}
              onChange={(e) =>
                updateField('conflictAck', {
                  acknowledged: true,
                  reason: e.target.value,
                })
              }
              placeholder="必填說明：例如「營長先後趕場出席前15分鐘」、「已與營部連協調共用101會議室」"
              className="min-h-[44px] w-full rounded-xl border border-red-300 bg-white px-3 py-2 text-sm"
            />
          )}
        </div>
      )}

      {formError && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-bold text-red-800"
        >
          ⚠️ {formError}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-100"
          >
            取消
          </button>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-base font-extrabold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
        >
          <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          <span>{submitting ? '處理中...' : submitLabel}</span>
        </button>
      </div>
    </form>
  );
};

interface ItemEditorModalProps {
  open: boolean;
  initialItem: ScheduleItem | null;
  existingDayItems: ScheduleItem[];
  snippets: ScenarioSnippet[];
  isAdminMode?: boolean;
  title?: string;
  submitLabel?: string;
  onClose: () => void;
  onSave: (item: ScheduleItem) => Promise<void> | void;
}

export const ItemEditorModal: React.FC<ItemEditorModalProps> = ({
  open,
  initialItem,
  existingDayItems,
  snippets,
  isAdminMode = true,
  title = '✏️ 新增／編輯勤務行程卡',
  submitLabel = '儲存變更',
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<ScheduleItem>(() =>
    initialItem || createBlankScheduleItem(new Date().toISOString().slice(0, 10), 'admin')
  );

  useEffect(() => {
    if (initialItem) {
      setDraft(JSON.parse(JSON.stringify(initialItem)) as ScheduleItem);
    }
  }, [initialItem, open]);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={title}
      subtitle="支援情境快選、詞庫點選、連打自動拆電話、派車雙軌與即時撞期檢查"
      maxWidthClass="w-full max-w-4xl"
      allowLightDismiss={false}
    >
      <ItemEditorForm
        value={draft}
        onChange={setDraft}
        existingDayItems={existingDayItems}
        snippets={snippets}
        isAdminMode={isAdminMode}
        submitLabel={submitLabel}
        onCancel={onClose}
        onSubmit={async (finalItem) => {
          await onSave(finalItem);
          onClose();
        }}
      />
    </ModalDialog>
  );
};
