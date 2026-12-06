import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  FileEdit,
  MessageSquareText,
  Minus,
  Plus,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  CAMP_AREA_PREFIXES,
  CAMP_SUB_LOCATIONS,
  CATEGORY_OPTIONS,
  COMPANY_UNITS,
  createDefaultGuardShiftGroup,
  createEmptyManpower,
  DEFAULT_DOCUMENTS,
  DEFAULT_TOOLS,
  DEFAULT_UNIFORMS,
  DEFAULT_VIPS,
  EXTRA_NOTE_ICONS,
  UNIT_LIST,
  type CampAreaPrefix,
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
  splitBatchTokens,
} from '../utils/batchSplitter';
import {
  calculateUnitManpowerWaterLevel,
  checkCandidateConflicts,
  normalizePersonKey,
} from '../utils/conflictEngine';
import {
  formatSingleItemToLine,
  getSmartLocationLabels,
  splitCampPrefix,
} from '../utils/lineFormatter';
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

function buildCanonicalLocation(area: CampAreaPrefix, rawSpot: string): string {
  const clean = rawSpot.trim();
  if (!clean) return '';
  if (/^(南埔營區|復興北營區|大埔營區|內灣營區|營外地區)\s*[－\-—:：]/.test(clean)) {
    return clean.replace(/\s*[－\-—:：]\s*/, '－');
  }
  if (clean.includes('應變中心')) return clean;
  return `${area}－${clean}`;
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

const QUICK_START_TIMES = ['0600', '0730', '0800', '0830', '0900', '1050', '1330', '1400', '1600', '1830'];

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

  // 收合控制：秉持「填空在上、快選收斂在後」，避免滿版按鈕造成視覺負擔
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteRaw, setPasteRaw] = useState('');
  const [showAllIcons, setShowAllIcons] = useState(false);
  const [showVipPicker, setShowVipPicker] = useState(false);
  const [openQuickPickers, setOpenQuickPickers] = useState<Record<string, boolean>>({});

  // 定點集合模式：先選營區 -> 填空精準地點 -> 下方該營區快選
  const [selectedCamp, setSelectedCamp] = useState<CampAreaPrefix | '個人詞庫'>('南埔營區');
  const [venueSpotInput, setVenueSpotInput] = useState('');

  // 起訖路線模式（🟢 起點 ➡️ 🔴 訖點 雙框直覺操作）
  const [originCamp, setOriginCamp] = useState<CampAreaPrefix>('南埔營區');
  const [originSpotInput, setOriginSpotInput] = useState('');
  const [showOriginQuick, setShowOriginQuick] = useState(false);

  const [destCamp, setDestCamp] = useState<CampAreaPrefix>('營外地區');
  const [destSpotInput, setDestSpotInput] = useState('');
  const [showDestQuick, setShowDestQuick] = useState(false);

  const [extraStopCamp, setExtraStopCamp] = useState<CampAreaPrefix>('營外地區');
  const [extraStopInput, setExtraStopInput] = useState('');
  const [showExtraStopAdder, setShowExtraStopAdder] = useState(false);

  // 其他填空輸入框狀態
  const [vipCustomInput, setVipCustomInput] = useState('');
  const [namedUnitTarget, setNamedUnitTarget] = useState<string>('砲二連');
  const [namedBatchInput, setNamedBatchInput] = useState('');
  const [docInput, setDocInput] = useState('');
  const [toolInput, setToolInput] = useState('');
  const [uniformInput, setUniformInput] = useState('');
  const [noteIcon, setNoteIcon] = useState<string>('⚠️');
  const [noteText, setNoteText] = useState('');

  // LINE 即時預覽設定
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

  // 當切換為起訖路線或載入範本時，同步將 locations[0], locations[1] 映射至起訖輸入框
  useEffect(() => {
    if (value.routeMode === 'route') {
      const first = value.locations[0] || '';
      const second = value.locations[1] || '';
      if (first) {
        const parsed1 = splitCampPrefix(first);
        if (CAMP_AREA_PREFIXES.includes(parsed1.prefix as CampAreaPrefix)) {
          setOriginCamp(parsed1.prefix as CampAreaPrefix);
        }
        setOriginSpotInput(parsed1.spot);
      } else {
        setOriginSpotInput('');
      }
      if (second) {
        const parsed2 = splitCampPrefix(second);
        if (CAMP_AREA_PREFIXES.includes(parsed2.prefix as CampAreaPrefix)) {
          setDestCamp(parsed2.prefix as CampAreaPrefix);
        }
        setDestSpotInput(parsed2.spot);
      } else {
        setDestSpotInput('');
      }
    }
  }, [value.id, value.routeMode]);

  const toggleQuickSection = (key: string) => {
    setOpenQuickPickers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toastDict = (msg: string) => {
    setSavedToast(msg);
    setTimeout(() => setSavedToast((prev) => (prev === msg ? '' : prev)), 2200);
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

  // 更新起訖路線的起點 (index 0) 或訖點 (index 1)
  const syncRouteEndpoints = (
    nextOriginCamp: CampAreaPrefix,
    nextOriginSpot: string,
    nextDestCamp: CampAreaPrefix,
    nextDestSpot: string
  ) => {
    const startLoc = buildCanonicalLocation(nextOriginCamp, nextOriginSpot);
    const endLoc = buildCanonicalLocation(nextDestCamp, nextDestSpot);
    const extraStops = value.locations.slice(2);
    const nextLocs = [startLoc, endLoc, ...extraStops].filter(Boolean);
    updateField('locations', nextLocs);
  };

  const handleAddVenueLocations = () => {
    const tokens = splitBatchTokens(venueSpotInput);
    if (!tokens.length) return;
    const area: CampAreaPrefix = selectedCamp === '個人詞庫' ? '南埔營區' : selectedCamp;
    const formatted = tokens.map((t) => buildCanonicalLocation(area, t)).filter(Boolean);
    updateField('locations', Array.from(new Set([...value.locations, ...formatted])));
    setVenueSpotInput('');
  };

  const handleToggleVenueSubSpot = (spot: string, areaOverride?: CampAreaPrefix) => {
    const full = areaOverride ? buildCanonicalLocation(areaOverride, spot) : spot;
    const exists = value.locations.includes(full);
    updateField(
      'locations',
      exists ? value.locations.filter((x) => x !== full) : [...value.locations, full]
    );
  };

  const handleApplySnippet = (snip: ScenarioSnippet) => {
    const tpl = JSON.parse(JSON.stringify(snip.template)) as Partial<ScheduleItem>;
    const nextRouteMode = tpl.routeMode || 'venue';
    const nextLocs = tpl.locations || [];
    if (nextRouteMode === 'route') {
      const p1 = splitCampPrefix(nextLocs[0] || '');
      const p2 = splitCampPrefix(nextLocs[1] || '');
      if (CAMP_AREA_PREFIXES.includes(p1.prefix as CampAreaPrefix)) {
        setOriginCamp(p1.prefix as CampAreaPrefix);
      }
      setOriginSpotInput(p1.spot);
      if (CAMP_AREA_PREFIXES.includes(p2.prefix as CampAreaPrefix)) {
        setDestCamp(p2.prefix as CampAreaPrefix);
      }
      setDestSpotInput(p2.spot);
    }
    onChange({
      ...value,
      ...tpl,
      id: value.id,
      date: value.date,
      reviewStatus: value.reviewStatus,
      source: value.source,
      reporter: value.reporter,
    });
    setSnippetsOpen(false);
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
      setFormError('請填寫「任務名稱」');
      return;
    }
    if (!value.isTBD && !/^\d{4}$/.test(value.startTime.trim())) {
      setFormError('開始時間請輸入 4 碼時間（例如 0830），或勾選「時間待定」');
      return;
    }

    // 嚴格檢查同一輛車不可由同一人同時當車長又當駕駛
    for (const vg of value.vehicleGroups) {
      for (const v of vg.vehicles) {
        if (
          v.commander.trim() &&
          v.driver.trim() &&
          normalizePersonKey(v.commander) === normalizePersonKey(v.driver)
        ) {
          setFormError(
            `派車錯誤：車號「${v.plate || '未填'}」的車長與駕駛不可為同一人（${v.commander}），沒有人能同時當車長又當駕駛！`
          );
          return;
        }
      }
    }

    if (
      requireConflictAckOnError &&
      errorConflicts.length > 0 &&
      (!value.conflictAck?.acknowledged || !value.conflictAck.reason.trim())
    ) {
      setFormError('目前存在時段撞期！若確認需強制送出（如長官趕場），請勾選下方強制送出並填寫協調說明。');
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

  const smartVenueLabels = useMemo(
    () => getSmartLocationLabels(value.locations),
    [value.locations]
  );

  return (
    <form onSubmit={handleFormSubmit} className="space-y-4">
      {/* 頂部精簡輔助列：預設收合範本與貼上框，不搶占填空視線 */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSnippetsOpen((o) => !o)}
            aria-expanded={snippetsOpen}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-slate-800 ring-1 ring-slate-200 hover:bg-emerald-50"
          >
            <Sparkles className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <span>⚡ 套用常用勤務範本（{snippets.length} 組）</span>
            {snippetsOpen ? (
              <ChevronUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setPasteOpen((o) => !o)}
            aria-expanded={pasteOpen}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-900 hover:bg-indigo-100"
          >
            <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
            📥 貼上 LINE 文字自動填格
          </button>
        </div>

        {snippetsOpen && snippets.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-200 pt-2.5">
            {snippets.map((snip) => (
              <div key={snip.id} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => handleApplySnippet(snip)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 shadow-sm hover:border-emerald-400 hover:bg-emerald-50"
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
          <div className="mt-2.5 space-y-2 rounded-xl border border-indigo-200 bg-white p-3">
            <label htmlFor="single-paste-box" className="block text-xs font-bold text-indigo-950">
              貼上單筆 LINE 勤務文字（自動拆出時間、地點、車號、人員）：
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

      {/* ================= 區塊 1：任務名稱與時間（填空最優先！） ================= */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-extrabold text-slate-900">1. 任務名稱與時段（直接填空）</span>
          <button
            type="button"
            onClick={() => setShowAllIcons((s) => !s)}
            className="min-h-[38px] rounded-xl px-2.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50"
          >
            {showAllIcons ? '收合進階符號' : '＋更多燈號符號'}
          </button>
        </div>

        {/* 第一排：任務名稱直接填寫 */}
        <div>
          <label htmlFor="field-title" className="mb-1 block text-xs font-bold text-slate-700">
            任務名稱 *
          </label>
          <input
            id="field-title"
            type="text"
            value={value.title}
            onChange={(e) => updateField('title', e.target.value)}
            placeholder="請直接輸入任務名稱（例：成功彈庫繳彈作業 ／ 營務會報 ／ 伙食採買）"
            className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-base font-bold text-slate-900"
          />
        </div>

        {/* 第二排：開始／結束時間填空在上 */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-12">
          <div className="col-span-1 sm:col-span-3">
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

          <div className="col-span-1 sm:col-span-3">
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

          <div className="col-span-2 flex flex-wrap items-end gap-4 sm:col-span-6">
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-bold text-slate-700">
              <input
                type="checkbox"
                checked={value.isTBD}
                onChange={(e) => updateField('isTBD', e.target.checked)}
                className="h-4 w-4 accent-emerald-600"
              />
              <span>時間未定</span>
            </label>

            {isAdminMode && (
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-semibold text-slate-600">
                <input
                  type="checkbox"
                  checked={value.isRoutineBase}
                  onChange={(e) => updateField('isRoutineBase', e.target.checked)}
                  className="h-4 w-4 accent-emerald-600"
                />
                <span>固定作息底板</span>
              </label>
            )}
          </div>
        </div>

        {/* 輔助快選在後：常用時間與分類燈號 */}
        <div className="space-y-2 border-t border-slate-100 pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-400">時間快選：</span>
            {QUICK_START_TIMES.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onChange({ ...value, isTBD: false, startTime: t })}
                className={`min-h-[36px] rounded-lg px-2.5 py-1 font-mono text-xs font-bold transition ${
                  !value.isTBD && value.startTime === t
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {visibleCategories.map((c) => {
              const active = value.categoryIcon === c.icon;
              return (
                <button
                  key={c.icon}
                  type="button"
                  onClick={() => updateField('categoryIcon', c.icon)}
                  aria-pressed={active}
                  className={`flex min-h-[44px] items-center justify-center rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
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
        </div>
      </section>

      {/* ================= 區塊 2：先選營區 -> 填空精準地點 -> 快選在後 ================= */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-sm font-extrabold text-slate-900">
              2. 📍 集合地點 ／ 起訖路線（同營區多點自動不重複營區名）
            </span>
            <p className="text-xs text-slate-500">
              第 1 步先選哪個營區（或營外地區）➡️ 第 2 步直接填入精準集合處（也可用下方快選）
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
              📍 定點集合／場地
            </button>
            <button
              type="button"
              onClick={() => {
                const nextMode = 'route' as const;
                const first = value.locations[0] || '';
                const second = value.locations[1] || '';
                if (first) {
                  const p1 = splitCampPrefix(first);
                  if (CAMP_AREA_PREFIXES.includes(p1.prefix as CampAreaPrefix)) {
                    setOriginCamp(p1.prefix as CampAreaPrefix);
                  }
                  setOriginSpotInput(p1.spot);
                }
                if (second) {
                  const p2 = splitCampPrefix(second);
                  if (CAMP_AREA_PREFIXES.includes(p2.prefix as CampAreaPrefix)) {
                    setDestCamp(p2.prefix as CampAreaPrefix);
                  }
                  setDestSpotInput(p2.spot);
                }
                updateField('routeMode', nextMode);
              }}
              className={`min-h-[40px] rounded-lg px-3 py-1 text-xs font-bold transition ${
                value.routeMode === 'route' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              🛣️ 起訖行車路線 (起點➡️訖點)
            </button>
          </div>
        </div>

        {/* ---------- 模式 A：📍 定點集合／場地 ---------- */}
        {value.routeMode === 'venue' ? (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            {/* Step 1: 先選營區／營外／個人詞庫 */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-extrabold text-slate-700">① 先選營區：</span>
              {CAMP_AREA_PREFIXES.map((camp) => (
                <button
                  key={camp}
                  type="button"
                  onClick={() => setSelectedCamp(camp)}
                  className={`min-h-[42px] rounded-xl px-3 py-1.5 text-xs font-extrabold transition ${
                    selectedCamp === camp
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {camp}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSelectedCamp('個人詞庫')}
                className={`min-h-[42px] rounded-xl px-3 py-1.5 text-xs font-extrabold transition ${
                  selectedCamp === '個人詞庫'
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'border border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                }`}
              >
                ⭐ 個人詞庫 ({dict.locations.length})
              </button>
            </div>

            {/* Step 2: 精準地點填空框在最上面！ */}
            {selectedCamp !== '個人詞庫' && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="flex flex-1 items-center overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:ring-2 focus-within:ring-emerald-600">
                  <span className="shrink-0 border-r border-slate-200 bg-emerald-50 px-3 py-2.5 text-xs font-extrabold text-emerald-900">
                    {selectedCamp}－
                  </span>
                  <input
                    id="venue-spot-input"
                    type="text"
                    aria-label="輸入精準集合地點"
                    value={venueSpotInput}
                    onChange={(e) => setVenueSpotInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (isIMESafeEnter(e)) {
                        e.preventDefault();
                        handleAddVenueLocations();
                      }
                    }}
                    placeholder={
                      selectedCamp === '營外地區'
                        ? '② 直接自訂輸入縣市地標與集合點（例：成功彈庫大門哨前、田中火車站東站）'
                        : `② 直接填入${selectedCamp}內哪裡集合（例：營部值日室、砲二連1樓集合場）`
                    }
                    className="min-h-[44px] w-full border-0 px-3 py-2 text-sm font-semibold text-slate-900 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddVenueLocations}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
                >
                  ＋填入地點
                </button>
              </div>
            )}

            {/* Step 3: 該營區精準點位快選放在填空框下方（不重複印營區前綴，清爽好點） */}
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-500">
                {selectedCamp === '個人詞庫'
                  ? '點選個人常用詞庫地點：'
                  : `或直接點選「${selectedCamp}」常用精準位置：`}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {selectedCamp === '個人詞庫' ? (
                  dict.locations.length === 0 ? (
                    <span className="text-xs text-slate-400">
                      個人詞庫尚無儲存地點，可於上方填入後按 ⭐ 收藏
                    </span>
                  ) : (
                    dict.locations.map((savedLoc) => {
                      const active = value.locations.includes(savedLoc);
                      return (
                        <button
                          key={savedLoc}
                          type="button"
                          onClick={() => handleToggleVenueSubSpot(savedLoc)}
                          className={`min-h-[40px] rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                            active
                              ? 'bg-emerald-700 text-white shadow-sm'
                              : 'border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50'
                          }`}
                        >
                          {savedLoc}
                        </button>
                      );
                    })
                  )
                ) : (
                  CAMP_SUB_LOCATIONS[selectedCamp].map((spot) => {
                    const canonical = buildCanonicalLocation(selectedCamp, spot);
                    const active = value.locations.includes(canonical);
                    return (
                      <button
                        key={spot}
                        type="button"
                        onClick={() => handleToggleVenueSubSpot(spot, selectedCamp)}
                        className={`min-h-[40px] rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                          active
                            ? 'bg-emerald-700 text-white shadow-sm'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50'
                        }`}
                      >
                        {spot}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        ) : (
          /* ---------- 模式 B：🛣️ 起訖行車路線（起點 ➡️ 訖點 雙框極簡設計） ---------- */
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {/* 🟢 左框：出發起點 */}
              <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-emerald-950">
                    🟢 出發起點（在哪裡集合上車）
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowOriginQuick((v) => !v)}
                    className="min-h-[34px] rounded-lg bg-white px-2.5 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200"
                  >
                    {showOriginQuick ? '收合快選' : '＋點選常用／詞庫'}
                  </button>
                </div>

                {/* 起點營區選擇 */}
                <div className="flex flex-wrap gap-1">
                  {CAMP_AREA_PREFIXES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setOriginCamp(c);
                        if (originSpotInput.trim()) {
                          syncRouteEndpoints(c, originSpotInput, destCamp, destSpotInput);
                        }
                      }}
                      className={`min-h-[36px] rounded-lg px-2 py-1 text-xs font-bold ${
                        originCamp === c
                          ? 'bg-emerald-700 text-white'
                          : 'bg-white text-slate-700 ring-1 ring-slate-200'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>

                {/* 起點填空框在最上面 */}
                <div className="flex items-center overflow-hidden rounded-xl border border-slate-300 bg-white">
                  <span className="shrink-0 border-r border-slate-200 bg-slate-100 px-2.5 py-2 text-xs font-bold text-slate-700">
                    {originCamp}－
                  </span>
                  <input
                    type="text"
                    aria-label="出發起點精準位置"
                    value={originSpotInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setOriginSpotInput(val);
                      syncRouteEndpoints(originCamp, val, destCamp, destSpotInput);
                    }}
                    placeholder="直接輸入起點（如：二廠停車場、104營舍前）"
                    className="min-h-[44px] w-full border-0 px-2.5 py-2 text-sm font-semibold focus:outline-none"
                  />
                </div>

                {/* 起點快選與個人詞庫（放下面） */}
                {showOriginQuick && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex flex-wrap gap-1">
                      {CAMP_SUB_LOCATIONS[originCamp].slice(0, 8).map((sp) => (
                        <button
                          key={sp}
                          type="button"
                          onClick={() => {
                            setOriginSpotInput(sp);
                            syncRouteEndpoints(originCamp, sp, destCamp, destSpotInput);
                          }}
                          className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-emerald-100"
                        >
                          {sp}
                        </button>
                      ))}
                    </div>
                    {dict.locations.length > 0 && (
                      <div className="flex flex-wrap gap-1 border-t border-emerald-200/60 pt-1.5">
                        <span className="w-full text-[11px] font-bold text-amber-800">⭐ 個人詞庫：</span>
                        {dict.locations.map((dl) => (
                          <button
                            key={dl}
                            type="button"
                            onClick={() => {
                              const p = splitCampPrefix(dl);
                              const nextC = CAMP_AREA_PREFIXES.includes(p.prefix as CampAreaPrefix)
                                ? (p.prefix as CampAreaPrefix)
                                : originCamp;
                              setOriginCamp(nextC);
                              setOriginSpotInput(p.spot);
                              syncRouteEndpoints(nextC, p.spot, destCamp, destSpotInput);
                            }}
                            className="min-h-[36px] rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-950"
                          >
                            {dl}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 🔴 右框：目的訖點 */}
              <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50/40 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-blue-950">
                    🔴 目的訖點（開往哪個營區或營外地標）
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowDestQuick((v) => !v)}
                    className="min-h-[34px] rounded-lg bg-white px-2.5 text-xs font-bold text-blue-700 ring-1 ring-blue-200"
                  >
                    {showDestQuick ? '收合快選' : '＋點選常用／詞庫'}
                  </button>
                </div>

                {/* 訖點營區／營外選擇 */}
                <div className="flex flex-wrap gap-1">
                  {CAMP_AREA_PREFIXES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setDestCamp(c);
                        if (destSpotInput.trim()) {
                          syncRouteEndpoints(originCamp, originSpotInput, c, destSpotInput);
                        }
                      }}
                      className={`min-h-[36px] rounded-lg px-2 py-1 text-xs font-bold ${
                        destCamp === c
                          ? 'bg-blue-700 text-white'
                          : 'bg-white text-slate-700 ring-1 ring-slate-200'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>

                {/* 訖點填空框在最上面（營外可直接自由自訂！） */}
                <div className="flex items-center overflow-hidden rounded-xl border border-slate-300 bg-white">
                  <span className="shrink-0 border-r border-slate-200 bg-slate-100 px-2.5 py-2 text-xs font-bold text-slate-700">
                    {destCamp === originCamp && originSpotInput.trim()
                      ? '(同營區免重印)'
                      : `${destCamp}－`}
                  </span>
                  <input
                    type="text"
                    aria-label="目的訖點精準位置"
                    value={destSpotInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDestSpotInput(val);
                      syncRouteEndpoints(originCamp, originSpotInput, destCamp, val);
                    }}
                    placeholder={
                      destCamp === '營外地區'
                        ? '直接自訂輸入營外目的地（如：成功彈庫大門哨前）'
                        : `直接輸入${destCamp}內目的地`
                    }
                    className="min-h-[44px] w-full border-0 px-2.5 py-2 text-sm font-semibold focus:outline-none"
                  />
                </div>

                {/* 訖點快選與個人詞庫（放下面） */}
                {showDestQuick && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex flex-wrap gap-1">
                      {CAMP_SUB_LOCATIONS[destCamp].map((sp) => (
                        <button
                          key={sp}
                          type="button"
                          onClick={() => {
                            setDestSpotInput(sp);
                            syncRouteEndpoints(originCamp, originSpotInput, destCamp, sp);
                          }}
                          className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-blue-100"
                        >
                          {sp}
                        </button>
                      ))}
                    </div>
                    {dict.locations.length > 0 && (
                      <div className="flex flex-wrap gap-1 border-t border-blue-200/60 pt-1.5">
                        <span className="w-full text-[11px] font-bold text-amber-800">⭐ 個人詞庫：</span>
                        {dict.locations.map((dl) => (
                          <button
                            key={dl}
                            type="button"
                            onClick={() => {
                              const p = splitCampPrefix(dl);
                              const nextC = CAMP_AREA_PREFIXES.includes(p.prefix as CampAreaPrefix)
                                ? (p.prefix as CampAreaPrefix)
                                : destCamp;
                              setDestCamp(nextC);
                              setDestSpotInput(p.spot);
                              syncRouteEndpoints(originCamp, originSpotInput, nextC, p.spot);
                            }}
                            className="min-h-[36px] rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-950"
                          >
                            {dl}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 選填：若有第 3 站以上中途／返程停靠點 */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowExtraStopAdder((v) => !v)}
                className="min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-600 hover:bg-slate-100"
              >
                {showExtraStopAdder ? '收合加站欄' : '＋若有第 3 站中途／返程點再點此新增'}
              </button>
            </div>

            {showExtraStopAdder && (
              <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 sm:flex-row">
                <select
                  aria-label="加站區域"
                  value={extraStopCamp}
                  onChange={(e) => setExtraStopCamp(e.target.value as CampAreaPrefix)}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold"
                >
                  {CAMP_AREA_PREFIXES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={extraStopInput}
                  onChange={(e) => setExtraStopInput(e.target.value)}
                  placeholder="輸入第 3 站地點名稱..."
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!extraStopInput.trim()) return;
                    const loc = buildCanonicalLocation(extraStopCamp, extraStopInput);
                    updateField('locations', [...value.locations, loc]);
                    setExtraStopInput('');
                  }}
                  className="min-h-[44px] rounded-xl bg-slate-900 px-4 text-xs font-bold text-white"
                >
                  加入停靠站
                </button>
              </div>
            )}
          </div>
        )}

        {/* 已選地點／路線結果列（同營區自動省略重複營區名！） */}
        {value.locations.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-emerald-50/70 px-3 py-2 ring-1 ring-emerald-200">
            <span className="text-xs font-extrabold text-emerald-950">
              {value.routeMode === 'route' ? '🛣️ 路線預覽：' : '📍 已選地點：'}
            </span>
            {smartVenueLabels.map((displayLabel, idx) => {
              const rawLoc = value.locations[idx];
              return (
                <React.Fragment key={`${rawLoc}-${idx}`}>
                  {value.routeMode === 'route' && idx > 0 && (
                    <ArrowRight className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  )}
                  <span className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-slate-900 ring-1 ring-emerald-300">
                    <span>{displayLabel}</span>
                    <button
                      type="button"
                      onClick={() => {
                        addStringItemToDict('locations', rawLoc);
                        toastDict(`已將「${rawLoc}」存入個人詞庫`);
                      }}
                      aria-label={`收藏 ${rawLoc} 至個人詞庫`}
                      className="text-amber-500 hover:text-amber-600"
                    >
                      <Star className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next = value.locations.filter((_, i) => i !== idx);
                        updateField('locations', next);
                        if (value.routeMode === 'route') {
                          if (idx === 0) setOriginSpotInput('');
                          if (idx === 1) setDestSpotInput('');
                        }
                      }}
                      aria-label={`移除 ${displayLabel}`}
                      className="text-slate-400 hover:text-red-600"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </span>
                </React.Fragment>
              );
            })}
          </div>
        )}

        {/* 前置集合／報到提醒（選填） */}
        <div className="border-t border-slate-100 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">
              ⏰ 需提早集合報到嗎？（選填，與上方同營區時亦自動免重複營區名）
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
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-900 hover:bg-indigo-100"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新增前置集合提醒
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
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-sm sm:col-span-2"
                  />
                  <input
                    type="text"
                    aria-label="前置集合位置"
                    placeholder="集合處(如:彈藥危機庫房鐵門前)"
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
                    placeholder="找誰報到(可連打電話)"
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
                    aria-label="前置補充說明"
                    placeholder="補充說明(如:清點工具)"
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

      {/* ================= 區塊 3：召集人／主持人與長官（填空在上，快選收合在後） ================= */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <span className="block text-sm font-extrabold text-slate-900">
          3. 👤 召集人／帶隊官與出席長官（選填，填空優先）
        </span>

        {/* 填空框在最上面 */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="field-convenor" className="mb-1 block text-xs font-bold text-slate-700">
              召集人／主責帶隊官（可連打手機號碼自動分離）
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
                placeholder="直接輸入，例：中尉楊華仲 0912345678"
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

          <div>
            <label htmlFor="field-host" className="mb-1 block text-xs font-bold text-slate-700">
              會議主持人（選填）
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
              placeholder="選填，例：營長 或 副營長"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {/* 詞庫快選在後 */}
        {dict.people.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-400">點選帶入召集人：</span>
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
                className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-emerald-50"
              >
                {p.rankName}
              </button>
            ))}
          </div>
        )}

        {/* 出席長官（收合設計，避免無長官勤務還要看滿版按鈕） */}
        <div className="border-t border-slate-100 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-600">🌟 出席長官：</span>
              {value.vips.length === 0 ? (
                <span className="text-xs text-slate-400">無特定長官出席可略過</span>
              ) : (
                value.vips.map((vip) => (
                  <span
                    key={vip}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-950"
                  >
                    🌟 {vip}
                    <button
                      type="button"
                      onClick={() => updateField('vips', value.vips.filter((x) => x !== vip))}
                      aria-label={`移除長官 ${vip}`}
                      className="text-amber-700 hover:text-red-600"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </span>
                ))
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowVipPicker((v) => !v)}
              className="min-h-[38px] rounded-xl border border-amber-200 bg-amber-50 px-3 text-xs font-bold text-amber-900 hover:bg-amber-100"
            >
              {showVipPicker ? '收合長官選單' : '＋新增／快選出席長官'}
            </button>
          </div>

          {showVipPicker && (
            <div className="mt-2.5 space-y-2 rounded-xl border border-amber-200/70 bg-amber-50/30 p-3">
              {/* 填空在上 */}
              <div className="flex gap-2">
                <input
                  id="custom-vip-input"
                  type="text"
                  aria-label="手動填入出席長官職稱"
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
                  placeholder="直接輸入長官職稱（如：旅長、指揮官）按 Enter"
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm"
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
                  加入
                </button>
              </div>

              {/* 快選在後 */}
              <div className="flex flex-wrap gap-1.5">
                {DEFAULT_VIPS.map((vip) => {
                  const active = value.vips.includes(vip);
                  return (
                    <button
                      key={vip}
                      type="button"
                      onClick={() => updateField('vips', toggleArrayItem(value.vips, vip))}
                      className={`min-h-[38px] rounded-xl px-2.5 py-1 text-xs font-bold transition ${
                        active
                          ? 'bg-amber-500 text-slate-950 shadow-sm'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-amber-100'
                      }`}
                    >
                      {vip}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ================= 區塊 4：參加人員／公差（填空在上，快選在後） ================= */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-extrabold text-slate-900">4. 👥 參加人員／公差派遣</span>
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {(
              [
                { id: 'quota', label: '直接文字填入' },
                { id: 'per_unit', label: '分連人數加減' },
                { id: 'named', label: '分連點名' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => updateField('manpower', { ...value.manpower, mode: m.id })}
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
            {/* 填空在最上面 */}
            <input
              type="text"
              aria-label="人員配額文字描述"
              value={value.manpower.quotaText}
              onChange={(e) =>
                updateField('manpower', { ...value.manpower, quotaText: e.target.value })
              }
              placeholder="直接填入參加人員（如：砲二連公差4員、各連軍械士、全營官兵同仁）"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold"
            />
            {/* 快選在下面 */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-400">快速帶入：</span>
              {['全營官兵同仁', '各連派遣2員公差', '各連值星自行掌握', '留守官兵同仁'].map(
                (preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() =>
                      updateField('manpower', { ...value.manpower, quotaText: preset })
                    }
                    className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    {preset}
                  </button>
                )
              )}
            </div>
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
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
            {/* 填空在上 */}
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
                placeholder="直接連打姓名與電話（如：上兵王小明 0912345678；下士林大華）"
                className="min-h-[44px] min-w-[220px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
              <button
                type="button"
                onClick={handleAddNamedPeopleBatch}
                className="min-h-[44px] rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700"
              >
                加入名單
              </button>
            </div>

            {/* 詞庫快選在下 */}
            {dict.people.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-400">詞庫點選：</span>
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
                    className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-emerald-50"
                  >
                    ＋{dp.unit ? `[${dp.unit}] ` : ''}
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
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white px-3 py-1 text-xs font-bold text-slate-800 ring-1 ring-slate-200"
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
            <span className="font-bold text-slate-800">📊 該時段已外派水位：</span>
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

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 font-bold text-slate-700">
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
              <span>含車長駕駛</span>
            </label>

            {isAdminMode && (
              <button
                type="button"
                onClick={() =>
                  updateField('guardShifts', [
                    ...value.guardShifts,
                    createDefaultGuardShiftGroup('彈藥庫夜哨人員'),
                  ])
                }
                className="min-h-[38px] rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-bold text-emerald-900"
              >
                ＋四班夜哨格
              </button>
            )}
          </div>
        </div>

        {value.guardShifts.map((gs, gIdx) => (
          <div
            key={gs.id}
            className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3"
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
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2.5 text-xs font-bold text-red-600 hover:bg-red-50"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                移除夜哨組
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
      </section>

      {/* ================= 區塊 5：🚗 派車雙軌資訊（修復車長修改、防車長駕駛同人、支援移除分組） ================= */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-sm font-extrabold text-slate-900">
              5. 🚗 派車資訊（無派車免填）
            </span>
            <p className="text-xs text-slate-500">
              車長與駕駛獨立點選修改，系統自動鎖定防止同一人兼任車長與駕駛
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => handleAddBlankVehicle(0)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
            >
              <Truck className="h-3.5 w-3.5" aria-hidden="true" />
              ＋新增派車
            </button>
            <button
              type="button"
              onClick={() =>
                updateField('vehicleGroups', [
                  ...value.vehicleGroups,
                  {
                    id: `vg-${Date.now()}`,
                    groupTitle: '',
                    displayStyle: 'multiline',
                    vehicles: [
                      {
                        id: `ve-${Date.now()}-1`,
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
                  },
                ])
              }
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              ＋新增車隊子分組
            </button>
          </div>
        </div>

        {/* 尚未新增派車時，點保管車號也可一鍵開啟並帶入 */}
        {value.vehicleGroups.length === 0 && dict.vehicles.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-xs font-semibold text-slate-400">點選保管車號直接派車：</span>
            {dict.vehicles.map((dv) => (
              <button
                key={dv.plate}
                type="button"
                onClick={() => {
                  updateField('vehicleGroups', [
                    {
                      id: `vg-${Date.now()}`,
                      groupTitle: '',
                      displayStyle: 'multiline',
                      vehicles: [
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
                    },
                  ]);
                }}
                className="min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-bold text-slate-700 hover:bg-emerald-50"
              >
                {dv.icon} {dv.plate}（{dv.custodianUnit}保管）
              </button>
            ))}
          </div>
        )}

        {value.vehicleGroups.map((vg, gIdx) => (
          <div
            key={vg.id}
            className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3"
          >
            {/* 車隊子分組標題列 ＋ 明確的「🗑️ 移除此分組」按鈕！ */}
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
                placeholder="車隊子分組標題（單一車隊免填，多梯次可填如：第1梯成功彈庫）"
                className="min-h-[42px] min-w-[200px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold sm:text-sm"
              />
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleAddBlankVehicle(gIdx)}
                  className="min-h-[42px] rounded-xl bg-white px-3 text-xs font-bold text-emerald-700 ring-1 ring-emerald-300 hover:bg-emerald-50"
                >
                  ＋本組加車
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateField(
                      'vehicleGroups',
                      value.vehicleGroups.filter((_, i) => i !== gIdx)
                    )
                  }
                  className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-bold text-red-700 hover:bg-red-100"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  移除此分組
                </button>
              </div>
            </div>

            {vg.vehicles.map((v, vIdx) => {
              const patchVehicle = (patch: Partial<VehicleEntry>) => {
                const nextGroups = [...value.vehicleGroups];
                const nextVehicles = [...vg.vehicles];
                nextVehicles[vIdx] = { ...v, ...patch };
                nextGroups[gIdx] = { ...vg, vehicles: nextVehicles };
                updateField('vehicleGroups', nextGroups);
              };

              const cmdKey = normalizePersonKey(v.commander);
              const drvKey = normalizePersonKey(v.driver);
              const isSameCrewError = Boolean(cmdKey && drvKey && cmdKey === drvKey);

              return (
                <div
                  key={v.id}
                  className={`space-y-3 rounded-xl border bg-white p-3 shadow-sm ${
                    isSameCrewError ? 'border-red-400 ring-2 ring-red-200' : 'border-slate-200'
                  }`}
                >
                  {/* 第一排：車號與保管/執行單位（填空在上） */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-12">
                    <select
                      aria-label="車種圖示"
                      value={v.icon}
                      onChange={(e) => patchVehicle({ icon: e.target.value as '🚗' | '🚛' })}
                      className="min-h-[44px] rounded-lg border border-slate-300 px-2 text-sm sm:col-span-2"
                    >
                      <option value="🚛">🚛 大貨/中戰</option>
                      <option value="🚗">🚗 輕型車</option>
                    </select>
                    <input
                      type="text"
                      aria-label="軍車車號"
                      placeholder="填入車號(如 軍3-24146)"
                      value={v.plate}
                      onChange={(e) => patchVehicle({ plate: e.target.value.toUpperCase() })}
                      className="min-h-[44px] rounded-lg border border-slate-300 px-2.5 font-mono text-sm font-bold sm:col-span-3"
                    />
                    <input
                      type="text"
                      aria-label="派車任務用途(選填)"
                      placeholder="用途(選填,如採買車)"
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

                  {/* 車號快選在後（點一下直接替換本車車號與保管單位） */}
                  {dict.vehicles.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 text-xs">
                      <span className="font-semibold text-slate-400">點選換車號：</span>
                      {dict.vehicles.map((dv) => (
                        <button
                          key={dv.plate}
                          type="button"
                          onClick={() =>
                            patchVehicle({
                              plate: dv.plate,
                              icon: dv.icon,
                              custodianUnit: dv.custodianUnit,
                              purpose: v.purpose || dv.purpose || '',
                              note: v.note || dv.note || '',
                            })
                          }
                          className={`min-h-[34px] rounded-lg border px-2 py-0.5 font-mono text-xs font-bold ${
                            v.plate === dv.plate
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50'
                          }`}
                        >
                          {dv.plate}({dv.custodianUnit})
                        </button>
                      ))}
                    </div>
                  )}

                  {/* 第二排：車長與駕駛獨立分欄！填空在上，各自專屬快選在下，嚴禁同人兼任 */}
                  <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-2.5 md:grid-cols-2">
                    {/* 左欄：當趟車長 */}
                    <div className="space-y-1.5 rounded-xl bg-slate-50/80 p-2.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-extrabold text-slate-800">
                          🎖️ 當趟車長（填空在上，下方可隨時改選）
                        </label>
                        {v.commander && (
                          <button
                            type="button"
                            onClick={() =>
                              patchVehicle({ commander: '', commanderPhone: undefined })
                            }
                            className="text-xs font-bold text-slate-400 hover:text-red-600"
                          >
                            清空車長
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        aria-label="當趟車長級職姓名與電話"
                        placeholder="直接輸入車長姓名（可連打電話）"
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
                          patchVehicle({
                            commander: name,
                            commanderPhone: tel || (name ? v.commanderPhone : undefined),
                          });
                        }}
                        className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-semibold"
                      />
                      {dict.people.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {dict.people.slice(0, 8).map((p) => {
                            const pKey = normalizePersonKey(p.rankName);
                            const isSelectedCmd = Boolean(cmdKey && pKey === cmdKey);
                            const isAlreadyDriver = Boolean(drvKey && pKey === drvKey);
                            return (
                              <button
                                key={p.rankName}
                                type="button"
                                disabled={isAlreadyDriver}
                                onClick={() =>
                                  patchVehicle({
                                    commander: p.rankName,
                                    commanderPhone: p.phone,
                                  })
                                }
                                className={`min-h-[34px] rounded-lg px-2 py-0.5 text-xs font-bold transition ${
                                  isAlreadyDriver
                                    ? 'cursor-not-allowed bg-slate-200 text-slate-400 line-through'
                                    : isSelectedCmd
                                      ? 'bg-emerald-600 text-white shadow-sm'
                                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50'
                                }`}
                              >
                                {p.rankName}
                                {isAlreadyDriver ? '(已任駕駛)' : ''}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 右欄：當趟駕駛 */}
                    <div className="space-y-1.5 rounded-xl bg-slate-50/80 p-2.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-extrabold text-slate-800">
                          🛞 當趟駕駛（不可與車長同一人）
                        </label>
                        {v.driver && (
                          <button
                            type="button"
                            onClick={() => patchVehicle({ driver: '', driverPhone: undefined })}
                            className="text-xs font-bold text-slate-400 hover:text-red-600"
                          >
                            清空駕駛
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        aria-label="當趟駕駛級職姓名與電話"
                        placeholder="直接輸入駕駛姓名（可連打電話）"
                        value={
                          v.driver ? `${v.driver}${v.driverPhone ? ` ${v.driverPhone}` : ''}` : ''
                        }
                        onChange={(e) => {
                          const raw = e.target.value;
                          const tel = formatTaiwanPhone(raw);
                          const name = tel
                            ? raw.replace(/(09\d{2})[-\s]?(\d{3})[-\s]?(\d{3})/, '').trim()
                            : raw;
                          patchVehicle({
                            driver: name,
                            driverPhone: tel || (name ? v.driverPhone : undefined),
                          });
                        }}
                        className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-semibold"
                      />
                      {dict.people.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {dict.people.slice(0, 8).map((p) => {
                            const pKey = normalizePersonKey(p.rankName);
                            const isSelectedDrv = Boolean(drvKey && pKey === drvKey);
                            const isAlreadyCommander = Boolean(cmdKey && pKey === cmdKey);
                            return (
                              <button
                                key={p.rankName}
                                type="button"
                                disabled={isAlreadyCommander}
                                onClick={() =>
                                  patchVehicle({
                                    driver: p.rankName,
                                    driverPhone: p.phone,
                                  })
                                }
                                className={`min-h-[34px] rounded-lg px-2 py-0.5 text-xs font-bold transition ${
                                  isAlreadyCommander
                                    ? 'cursor-not-allowed bg-slate-200 text-slate-400 line-through'
                                    : isSelectedDrv
                                      ? 'bg-blue-600 text-white shadow-sm'
                                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-blue-50'
                                }`}
                              >
                                {p.rankName}
                                {isAlreadyCommander ? '(已任車長)' : ''}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {isSameCrewError && (
                    <div role="alert" className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-extrabold text-red-700">
                      ❌ 車長與駕駛重複為「{v.commander}」！沒有人能同時當車長又當駕駛，請修改其中一欄。
                    </div>
                  )}

                  {/* 第三排：彈性備註與收藏／刪車按鈕 */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <input
                      type="text"
                      aria-label="車輛彈性備註"
                      placeholder="車輛彈性備註（選填，如：3.5T中戰／附尾門升降）"
                      value={v.note || ''}
                      onChange={(e) => patchVehicle({ note: e.target.value })}
                      className="min-h-[40px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs focus:bg-white"
                    />
                    <div className="flex items-center gap-1">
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
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
                        >
                          <Star className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                          存車號詞庫
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const remainingVehicles = vg.vehicles.filter((_, i) => i !== vIdx);
                          if (remainingVehicles.length === 0 && !vg.groupTitle.trim()) {
                            updateField(
                              'vehicleGroups',
                              value.vehicleGroups.filter((_, i) => i !== gIdx)
                            );
                          } else {
                            const nextGroups = [...value.vehicleGroups];
                            nextGroups[gIdx] = { ...vg, vehicles: remainingVehicles };
                            updateField('vehicleGroups', nextGroups);
                          }
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 text-xs font-bold text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        刪除此車
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </section>

      {/* ================= 區塊 6：資料・工具・服裝・律定（全部改為「填空在上，快選收合在後」） ================= */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <span className="block text-sm font-extrabold text-slate-900">
          6. 🛠️ 工具器材・👕 服裝・📄 資料・⚠️ 補充律定（選填，直接填空最快）
        </span>

        {/* 1) 工具器材：填空在上，快選收合在後 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="tool-input-box" className="text-xs font-bold text-slate-700">
              🛠️ 攜帶工具器材與負責連隊
            </label>
            <button
              type="button"
              onClick={() => toggleQuickSection('tools')}
              className="text-xs font-bold text-emerald-700 hover:underline"
            >
              {openQuickPickers.tools ? '收合常用工具' : '＋點選常用工具／詞庫'}
            </button>
          </div>
          <div className="flex gap-2">
            <input
              id="tool-input-box"
              type="text"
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
              placeholder="直接填入（例：割草機*2台(砲二連)；貝殼桌*1張）按 Enter"
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 text-sm"
            />
            <button
              type="button"
              onClick={() => {
                if (!toolInput.trim()) return;
                const added = splitBatchTokens(toolInput);
                updateField('tools', Array.from(new Set([...value.tools, ...added])));
                setToolInput('');
              }}
              className="min-h-[44px] rounded-xl bg-slate-800 px-3.5 text-xs font-bold text-white"
            >
              加入
            </button>
          </div>
          {value.tools.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {value.tools.map((t) => (
                <span
                  key={t}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-orange-50 px-2.5 py-1 text-xs font-bold text-orange-950 ring-1 ring-orange-200"
                >
                  🛠️ {t}
                  <button
                    type="button"
                    onClick={() => {
                      addStringItemToDict('materialsAndRules', t);
                      toastDict(`已將「${t}」存入個人詞庫`);
                    }}
                    aria-label={`收藏 ${t}`}
                    className="text-amber-500"
                  >
                    <Star className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateField('tools', value.tools.filter((x) => x !== t))}
                    aria-label={`移除 ${t}`}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          )}
          {openQuickPickers.tools && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {Array.from(new Set([...DEFAULT_TOOLS, ...dict.materialsAndRules])).map((t) => {
                const active = value.tools.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => updateField('tools', toggleArrayItem(value.tools, t))}
                    className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-semibold ${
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
          )}
        </div>

        {/* 2) 服裝規定：填空在上，快選收合在後 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="uniform-input-box" className="text-xs font-bold text-slate-700">
              👕 服裝與配件規定
            </label>
            <button
              type="button"
              onClick={() => toggleQuickSection('uniforms')}
              className="text-xs font-bold text-emerald-700 hover:underline"
            >
              {openQuickPickers.uniforms ? '收合常用服裝' : '＋點選常用服裝'}
            </button>
          </div>
          <div className="flex gap-2">
            <input
              id="uniform-input-box"
              type="text"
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
              placeholder="直接填入服裝規定（例：著迷彩服、鋼盔、S腰帶）按 Enter"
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
              className="min-h-[44px] rounded-xl bg-slate-800 px-3.5 text-xs font-bold text-white"
            >
              加入
            </button>
          </div>
          {value.uniforms.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {value.uniforms.map((u) => (
                <span
                  key={u}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-teal-50 px-2.5 py-1 text-xs font-bold text-teal-950 ring-1 ring-teal-200"
                >
                  👕 {u}
                  <button
                    type="button"
                    onClick={() => updateField('uniforms', value.uniforms.filter((x) => x !== u))}
                    aria-label={`移除 ${u}`}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          )}
          {openQuickPickers.uniforms && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {Array.from(new Set([...DEFAULT_UNIFORMS, ...dict.uniforms])).map((u) => {
                const active = value.uniforms.includes(u);
                return (
                  <button
                    key={u}
                    type="button"
                    onClick={() => updateField('uniforms', toggleArrayItem(value.uniforms, u))}
                    className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-semibold ${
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
          )}
        </div>

        {/* 3) 攜帶資料：填空在上，快選收合在後 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="doc-input-box" className="text-xs font-bold text-slate-700">
              📄 攜帶資料簿冊
            </label>
            <button
              type="button"
              onClick={() => toggleQuickSection('docs')}
              className="text-xs font-bold text-emerald-700 hover:underline"
            >
              {openQuickPickers.docs ? '收合常用簿冊' : '＋點選常用簿冊'}
            </button>
          </div>
          <div className="flex gap-2">
            <input
              id="doc-input-box"
              type="text"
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
              placeholder="直接填入攜帶資料（例：派車單及車歷簿、械彈清點簿）按 Enter"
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
              className="min-h-[44px] rounded-xl bg-slate-800 px-3.5 text-xs font-bold text-white"
            >
              加入
            </button>
          </div>
          {value.documents.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {value.documents.map((d) => (
                <span
                  key={d}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-950 ring-1 ring-sky-200"
                >
                  📄 {d}
                  <button
                    type="button"
                    onClick={() =>
                      updateField('documents', value.documents.filter((x) => x !== d))
                    }
                    aria-label={`移除 ${d}`}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          )}
          {openQuickPickers.docs && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {DEFAULT_DOCUMENTS.map((d) => {
                const active = value.documents.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => updateField('documents', toggleArrayItem(value.documents, d))}
                    className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-semibold ${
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
          )}
        </div>

        {/* 4) 補充律定事項 */}
        <div className="space-y-2">
          <label htmlFor="note-input-box" className="block text-xs font-bold text-slate-700">
            ⚠️ 補充律定事項與安全叮嚀
          </label>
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
              id="note-input-box"
              type="text"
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
              placeholder="直接填入注意事項（例：0820前完成簽到入座，手機置於養機場）"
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <span className="text-xs font-bold text-slate-600">
            🖼️ 附加上傳示意圖（交管位置／安檢配置，選填）
          </span>
          <label className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100">
            <Camera className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <span>上傳照片或配置圖</span>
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
      </section>

      {/* 區塊 7：終極逃生門（純文字自由覆寫模式） */}
      <section className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-950 sm:text-sm">
            <FileEdit className="h-4 w-4 text-indigo-600" aria-hidden="true" />
            <span>✍️ 特殊格式自由編輯（直接手打整段 LINE 文字，仍依開始時間排序）</span>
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
            className="min-h-[40px] rounded-xl border border-indigo-300 bg-white px-3 py-1.5 text-xs font-bold text-indigo-900 hover:bg-indigo-100"
          >
            {value.rawTextOverride !== undefined ? '切回一般欄位模式' : '開啟自由手打模式'}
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

      {/* ================= 區塊 8：💬 行程表 LINE 訊息版即時預覽 ================= */}
      <section className="space-y-2.5 rounded-2xl border-2 border-emerald-500/70 bg-[#0f172a] p-4 text-white shadow-elevated">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquareText className="h-5 w-5 text-emerald-400" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-extrabold text-white sm:text-base">
                💬 行程表 LINE 訊息版即時預覽（送出後長這樣）
              </h2>
              <p className="text-xs text-slate-300">
                同營區多點已自動省略重複營區名稱，可直接核對熟悉的 LINE 工管表格式：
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
              placeholder="必填說明：例如「營長先後趕場出席前15分鐘」、「已協調共用會議室」"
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
      subtitle="填空優先、快選輔助；同營區自動精簡地點、車長駕駛防重疊"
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
