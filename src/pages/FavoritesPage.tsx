import { templateToScheduledItem } from '../utils/templateToScheduledItem';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import {
  ArrowLeft,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  FileEdit,
  FolderOpen,
  KeyRound,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Share2,
  Smartphone,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { buildSavedTemplate, UnifiedEditorModal } from '../components/UnifiedEditor';
import {
  claimTransferShortCode,
  createTransferShortCode,
  isSixDigitCode,
  revokeTransferShortCode,
} from '../services/dictTransferService';
import {
  dismissLatestDictUndo,
  exportDictionaryBackupJson,
  exportDictionaryCompressedCode,
  findLegacyDefaults,
  formatDictionarySummary,
  getAreas,
  getCarryCatalog,
  getDictUndoCount,
  getLatestDictUndo,
  getPersonalDictionary,
  getSpots,
  getUnitOptions,
  importCarry,
  importGroups,
  importPeople,
  importPlaces,
  importSavedItems,
  importVehicles,
  isVehicleComplete,
  looksLikeBackupCode,
  movePersonToGroup,
  parseDictionaryBackupCodeAsync,
  removeArea,
  removeCarry,
  removeGroupFromDict,
  removeLegacyDefaults,
  removePersonFromDict,
  removeSavedItem,
  removeSavedItems,
  removeSpot,
  removeVehicleFromDict,
  restorePersonalDictionaryAsync,
  sortSavedTemplates,
  subscribePersonalDictionary,
  summarizeDictionary,
  undoLastDictDelete,
  upsertSavedItem,
  type BackupParseResult,
  type DictUndoEntry,
} from '../services/personalDictService';
import { batchSaveDayItems, subscribeDailySchedule } from '../services/storageService';
import type { PersonalDictionary, SavedItemTemplate, ScheduleItem } from '../types/schedule';
import { copyText, downloadText, shareText } from '../utils/clipboard';
import {
  looksLikeGroupEntry,
  parseCarryPaste,
  parseGroupsPaste,
  parsePeoplePaste,
  parsePlacesPaste,
  parseVehiclesPaste,
  type PasteResult,
} from '../utils/dictPaste';
import { takeFavTargetDate, type FavReturn } from '../utils/favBridge';
import { parseSavedItemsPaste } from '../utils/savedItemPaste';
import { createBlankUnifiedItem, KIND_META, nextSortOrder, vehicleStatusOf } from '../utils/unified';
import { detectRoleTiersFromTexts, ROLE_BADGE_META, stripScheduleEmojis } from '../utils/roleBadge';

type Tab = 'people' | 'vehicles' | 'locations' | 'carry' | 'items';

const delBtnCls =
  'inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-sm font-bold text-red-700 hover:bg-red-50';

/**
 * 📋 貼上新增：先給清楚的固定格式與範例，使用者可以一鍵帶入／複製範例改成自己的內容再存入。
 * 若使用者誤把「換手機備份碼（OPS-DICT-V1/V2:...）」貼進此框，自動偵測並提供一鍵還原。
 */
function PasteBox<T>({
  id,
  label,
  formatRule,
  required,
  ruleNote,
  example,
  placeholder,
  parse,
  renderRow,
  onSave,
}: {
  id: string;
  label: string;
  formatRule: string;
  required: string;
  ruleNote: string;
  example: string;
  placeholder?: string;
  parse: (text: string) => PasteResult<T>;
  renderRow: (row: T) => React.ReactNode;
  onSave: (rows: T[]) => string;
}) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const isBackupPaste = useMemo(() => looksLikeBackupCode(text), [text]);
  const [backupPreview, setBackupPreview] = useState<BackupParseResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!isBackupPaste) {
      setBackupPreview(null);
      return;
    }
    void parseDictionaryBackupCodeAsync(text).then((res) => {
      if (!cancelled) setBackupPreview(res);
    });
    return () => {
      cancelled = true;
    };
  }, [isBackupPaste, text]);

  const result = text.trim() && !isBackupPaste ? parse(text) : { ok: [] as T[], bad: [] };

  const pasteFromClipboard = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) {
        setText((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n${t}` : t));
        setMsg('');
      }
    } catch {
      setMsg('無法讀取剪貼簿，請在輸入框裡長按「貼上」');
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
      <div className="space-y-2">
        <label htmlFor={id} className="block text-base font-extrabold text-slate-900">
          📋 貼上新增{label}
        </label>

        {/* 格式說明卡片 */}
        <div id={`${id}-hint`} className="space-y-2 rounded-xl bg-sky-50 p-3 ring-1 ring-sky-200">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="rounded-md bg-sky-700 px-2 py-0.5 text-xs font-extrabold text-white">固定格式</span>
            <span className="font-mono text-sm font-extrabold text-sky-950 sm:text-base">{formatRule}</span>
          </div>
          <p className="text-xs leading-relaxed text-slate-700">
            <strong className="text-red-700">必填：{required}</strong>。{ruleNote}
          </p>
          <div className="rounded-lg bg-white p-2.5 ring-1 ring-sky-100">
            <p className="mb-1 text-xs font-bold text-slate-500">範例（直接照這個格式改字就好）：</p>
            <pre className="whitespace-pre-wrap font-mono text-sm leading-relaxed text-slate-900">{example}</pre>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setText(example);
                setMsg('已帶入範例，把範例文字改成你的資料後，按下方「存入常用」');
                document.getElementById(id)?.focus();
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-sky-700 px-3.5 text-sm font-extrabold text-white hover:bg-sky-800"
            >
              <FileEdit className="h-4 w-4" aria-hidden="true" />
              套用範例直接改
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await copyText(example);
                setMsg(ok ? '已複製範例，可在記事本／LINE 改好再貼回來' : '複製失敗');
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-sky-300 bg-white px-3.5 text-sm font-bold text-sky-900 hover:bg-sky-100"
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              複製範例
            </button>
          </div>
        </div>
      </div>

      <textarea
        id={id}
        rows={5}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setMsg('');
        }}
        aria-describedby={`${id}-hint ${id}-status`}
        spellCheck={false}
        placeholder={placeholder || `一行一筆，照格式「${formatRule}」貼上或輸入…`}
        className="min-h-[120px] w-full rounded-xl border border-slate-400 bg-white p-3 text-base leading-relaxed text-slate-900 placeholder:text-slate-400"
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={pasteFromClipboard}
          className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800 hover:bg-slate-50"
        >
          <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
          從剪貼簿貼上
        </button>
        {text && (
          <button
            type="button"
            onClick={() => {
              setText('');
              setMsg('');
            }}
            className="min-h-[44px] rounded-xl px-3 text-sm font-bold text-slate-600 hover:bg-slate-100"
          >
            清空
          </button>
        )}
      </div>

      {/* 若使用者把「換手機備份碼」直接貼進這個欄位，直接提供一鍵還原 */}
      {isBackupPaste && backupPreview && (
        <div
          className={`space-y-2.5 rounded-xl border-2 p-3.5 ${
            backupPreview.ok
              ? 'border-emerald-400 bg-emerald-50 text-emerald-950'
              : 'border-red-300 bg-red-50 text-red-950'
          }`}
        >
          {backupPreview.ok ? (
            <>
              <p className="text-sm font-extrabold">
                📲 偵測到「換手機備份碼」！內含：{formatDictionarySummary(backupPreview.summary)}
              </p>
              <button
                type="button"
                onClick={async () => {
                  const res = await restorePersonalDictionaryAsync(text, 'merge');
                  if (res.ok) {
                    setText('');
                    setMsg(`✅ 已成功還原常用資料！目前本機${formatDictionarySummary(res.after)}`);
                  } else {
                    setMsg(`❌ ${res.error}`);
                  }
                }}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-base font-extrabold text-white hover:bg-emerald-700 sm:w-auto"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                立即還原全部常用資料
              </button>
            </>
          ) : (
            <p className="text-sm font-extrabold">❌ {backupPreview.error}</p>
          )}
        </div>
      )}

      {text.trim() !== '' && !isBackupPaste && (
        <div className="space-y-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
          <p className="text-sm font-extrabold text-emerald-800">✅ 可存入 {result.ok.length} 筆</p>
          {result.ok.length > 0 && (
            <ul className="max-h-56 space-y-1 overflow-y-auto text-sm">
              {result.ok.map((r, i) => (
                <li key={i} className="rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-emerald-100">
                  {renderRow(r)}
                </li>
              ))}
            </ul>
          )}
          {result.bad.length > 0 && (
            <>
              <p className="text-sm font-extrabold text-amber-800">⚠️ 未存入 {result.bad.length} 行（請照上方格式修改後再存）</p>
              <ul className="space-y-1 text-sm text-amber-950">
                {result.bad.map((b, i) => (
                  <li key={i} className="rounded-lg bg-amber-50 px-2.5 py-1.5 ring-1 ring-amber-200">
                    <span className="font-bold">{b.reason}</span>：{b.line}
                  </li>
                ))}
              </ul>
            </>
          )}
          <button
            type="button"
            disabled={result.ok.length === 0}
            onClick={() => {
              const m = onSave(result.ok);
              setMsg(m);
              setText(result.bad.map((b) => b.line).join('\n'));
            }}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-1 rounded-xl bg-emerald-600 px-4 text-base font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50 sm:w-auto"
          >
            💾 存入常用（{result.ok.length} 筆）
          </button>
        </div>
      )}
      <p id={`${id}-status`} role="status" className="min-h-[1.25rem] text-sm font-bold text-emerald-700">
        {msg}
      </p>
    </div>
  );
}

const ListRow: React.FC<{
  children: React.ReactNode;
  onDelete: () => void;
  onEdit?: () => void;
  label: string;
  checked?: boolean;
  onToggleCheck?: () => void;
}> = ({ children, onDelete, onEdit, label, checked, onToggleCheck }) => (
  <li
    className={`rounded-xl border bg-white px-3 py-2 transition ${
      checked ? 'border-emerald-500 bg-emerald-50/40 ring-1 ring-emerald-300' : 'border-slate-200'
    }`}
  >
    <div className="flex items-start justify-between gap-2">
      {onToggleCheck && (
        <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-slate-50 ring-1 ring-slate-300 hover:bg-emerald-50">
          <input
            type="checkbox"
            checked={Boolean(checked)}
            onChange={onToggleCheck}
            aria-label={`勾選常用行程「${label}」`}
            className="h-5 w-5 cursor-pointer accent-emerald-600"
          />
        </label>
      )}
      <div
        onClick={onToggleCheck}
        className={`min-w-0 flex-1 break-words py-0.5 text-sm ${onToggleCheck ? 'cursor-pointer select-none' : ''}`}
      >
        {children}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            aria-label={`編輯 ${label}`}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2.5 text-sm font-bold text-slate-700 hover:bg-slate-100"
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            編輯
          </button>
        )}
        <button type="button" onClick={onDelete} aria-label={`刪除 ${label}`} className={delBtnCls}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          刪除
        </button>
      </div>
    </div>
  </li>
);

const SavedHeader: React.FC<{ title: string; count: number }> = ({ title, count }) => (
  <h2 className="flex items-baseline justify-between text-base font-extrabold text-slate-900">
    {title}
    <span className="text-xs font-bold text-slate-500">共 {count} 筆</span>
  </h2>
);

const Empty: React.FC<{ text: string }> = ({ text }) => (
  <p className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center text-sm text-slate-500">{text}</p>
);

const SAVED_ITEM_LINE_EXAMPLE = [
  '⬛️ 0750-0820 體重與專案檢測',
  '地點：醫務室辦公室',
  '主持長官：少校張大明',
  '承辦人：甲單位 中尉王小明',
  '與會人員：A1、A2、A3組人員',
  '攜帶物品：攜帶錄影器與腳架*1',
  '',
  '⬛️ 0600 部隊起床',
].join('\n');

function templateToEditableItem(tpl: SavedItemTemplate): ScheduleItem {
  const base = createBlankUnifiedItem('2000-01-01', tpl.item.kind ?? 'task');
  const vehicleGroups = tpl.item.vehicleGroups || [];
  const vehicleStatus = vehicleStatusOf({
    needVehicle: tpl.item.needVehicle,
    vehicleStatus: tpl.item.vehicleStatus,
    vehicleGroups,
  });
  return {
    ...base,
    ...tpl.item,
    id: tpl.id,
    title: tpl.item.title || tpl.name,
    isTBD: !tpl.item.startTime,
    locations: tpl.item.locations || [],
    attendees: tpl.item.attendees || [],
    carryItems: tpl.item.carryItems || [],
    vehicleGroups,
    needVehicle: vehicleStatus !== 'none',
    vehicleStatus,
    remark: tpl.item.remark || '',
  };
}



interface FavoritesPageProps {
  /** 從新增頁或工管表按「從常用行程多選上表」進來 */
  pickFor?: FavReturn | null;
  defaultTargetDate?: string;
  onBack?: () => void;
  onBatchScheduled?: (targetDate: string, count: number) => void;
}

export const FavoritesPage: React.FC<FavoritesPageProps> = ({
  pickFor = null,
  defaultTargetDate,
  onBack,
  onBatchScheduled,
}) => {
  const todayStr = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const tomorrowStr = useMemo(() => dayjs().add(1, 'day').format('YYYY-MM-DD'), []);
  const [dict, setDict] = useState<PersonalDictionary>(() => getPersonalDictionary());
  const [latestUndo, setLatestUndo] = useState<DictUndoEntry | null>(() => getLatestDictUndo());
  const [undoCount, setUndoCount] = useState<number>(() => getDictUndoCount());
  const [tab, setTab] = useState<Tab>(() => (pickFor ? 'items' : 'people'));
  const picking = Boolean(pickFor);
  const [msg, setMsg] = useState('');
  const [legacyConfirm, setLegacyConfirm] = useState(false);

  // 常用行程：依時間排序＋多選直接排上工管表
  const sortedSavedItems = useMemo(() => sortSavedTemplates(dict.savedItems || []), [dict.savedItems]);
  const [scheduleDate, setScheduleDate] = useState<string>(
    () => takeFavTargetDate() || defaultTargetDate || todayStr
  );
  const [selectedTplIds, setSelectedTplIds] = useState<Set<string>>(() => new Set());
  const [schedulingBatch, setSchedulingBatch] = useState(false);
  const selectAllTplRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const validIds = new Set(sortedSavedItems.map((t) => t.id));
    setSelectedTplIds((prev) => {
      const next = new Set(Array.from(prev).filter((id) => validIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [sortedSavedItems]);

  useEffect(() => {
    const el = selectAllTplRef.current;
    if (!el) return;
    const total = sortedSavedItems.length;
    const count = selectedTplIds.size;
    el.indeterminate = count > 0 && count < total;
  }, [selectedTplIds, sortedSavedItems.length]);

  const toggleTplSelect = (id: string) => {
    setSelectedTplIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllTpls = () => {
    if (selectedTplIds.size === sortedSavedItems.length) {
      setSelectedTplIds(new Set());
    } else {
      setSelectedTplIds(new Set(sortedSavedItems.map((t) => t.id)));
    }
  };

  const handleBatchScheduleToDate = async () => {
    const pickedTpls = sortedSavedItems.filter((t) => selectedTplIds.has(t.id));
    if (pickedTpls.length === 0 || !/^\d{4}-\d{2}-\d{2}$/.test(scheduleDate)) return;
    setSchedulingBatch(true);
    try {
      const existingItems = await new Promise<ScheduleItem[]>((resolve) => {
        let unsub: (() => void) | null = null;
        let done = false;
        unsub = subscribeDailySchedule(scheduleDate, (_doc, list) => {
          if (done) return;
          done = true;
          window.setTimeout(() => {
            unsub?.();
            resolve(list);
          }, 0);
        });
      });
      const baseSort = nextSortOrder(existingItems);
      const now = Date.now();
      const toInsert = pickedTpls.map((tpl, idx) =>
        templateToScheduledItem(tpl, scheduleDate, baseSort + idx * 10, now + idx)
      );
      await batchSaveDayItems(scheduleDate, toInsert);
      setSelectedTplIds(new Set());
      flash(`✅ 已將 ${toInsert.length} 筆常用行程依時間排入 ${dayjs(scheduleDate).format('MM/DD')} 工管表`);
      onBatchScheduled?.(scheduleDate, toInsert.length);
    } catch {
      flash('❌ 排入工管表失敗，請檢查網路後再試一次');
    } finally {
      setSchedulingBatch(false);
    }
  };

  // 常用行程：單筆表單新增／編輯（不綁日期、不寫入任何工管表）
  const [editingTpl, setEditingTpl] = useState<{
    templateId: string | null;
    item: ScheduleItem;
    modalTitle: string;
  } | null>(null);

  // 換手機／跨裝置移轉狀態
  const [backupOpen, setBackupOpen] = useState(false);
  const [generatingShort, setGeneratingShort] = useState(false);
  const [activeShortCode, setActiveShortCode] = useState<{
    code: string;
    formattedCode: string;
    summaryText: string;
  } | null>(null);
  const [copiedShort, setCopiedShort] = useState(false);
  const [claimCodeInput, setClaimCodeInput] = useState('');
  const [claimingShort, setClaimingShort] = useState(false);
  const [confirmOverwriteShort, setConfirmOverwriteShort] = useState(false);

  // 離線短備份碼／備份檔狀態
  const [compressedCode, setCompressedCode] = useState('');
  const [showExportBox, setShowExportBox] = useState(false);
  const [copiedBackup, setCopiedBackup] = useState(false);
  const [importCode, setImportCode] = useState('');
  const [importPreview, setImportPreview] = useState<BackupParseResult | null>(null);
  const [confirmOverwriteText, setConfirmOverwriteText] = useState(false);

  const [backupFeedback, setBackupFeedback] = useState<{
    tone: 'success' | 'warn' | 'error';
    text: string;
  } | null>(null);

  const backupPanelRef = useRef<HTMLDetailsElement>(null);
  const exportCodeRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(
    () =>
      subscribePersonalDictionary(() => {
        setDict(getPersonalDictionary());
        setLatestUndo(getLatestDictUndo());
        setUndoCount(getDictUndoCount());
      }),
    []
  );

  // 非同步即時預覽貼上的 V2 / V1 / JSON 備份碼
  useEffect(() => {
    let cancelled = false;
    const raw = importCode.trim();
    if (!raw || isSixDigitCode(raw)) {
      setImportPreview(null);
      return;
    }
    void parseDictionaryBackupCodeAsync(raw).then((res) => {
      if (!cancelled) setImportPreview(res);
    });
    return () => {
      cancelled = true;
    };
  }, [importCode]);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(''), 2600);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        const el = e.target as HTMLElement | null;
        if (
          el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable)
        ) {
          return;
        }
        if (getDictUndoCount() > 0) {
          e.preventDefault();
          const restored = undoLastDictDelete();
          if (restored) flash(`✅ 已回復${restored.label}`);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const areas = getAreas(dict);
  const carry = getCarryCatalog(dict);
  const units = getUnitOptions(dict);
  const groups = dict.groups || [];
  const spotCount = dict.locations.filter((l) => l.includes('－')).length;
  const localSummary = useMemo(() => summarizeDictionary(dict), [dict]);

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'people', label: '👤 人員', count: dict.people.length + groups.length },
    { id: 'vehicles', label: '🚗 車輛', count: dict.vehicles.length },
    { id: 'locations', label: '📍 地點', count: areas.length + spotCount },
    { id: 'carry', label: '🎒 物品', count: carry.length },
    { id: 'items', label: '⭐ 常用行程', count: dict.savedItems?.length || 0 },
  ];
  const legacy = findLegacyDefaults(dict);
  const resultText = (r: { added: number; updated: number }) =>
    `已存入：新增 ${r.added} 筆${r.updated ? `、更新 ${r.updated} 筆` : ''}`;

  const jumpToBackupPanel = () => {
    setBackupOpen(true);
    window.setTimeout(() => {
      backupPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  // ── 方式 A：6 碼雲端移轉短碼 ──
  const handleGenerateShortCode = async () => {
    setGeneratingShort(true);
    setBackupFeedback(null);
    try {
      const res = await createTransferShortCode(dict);
      if (!res.ok) {
        setBackupFeedback({ tone: 'warn', text: `⚠️ ${res.error}` });
        return;
      }
      setActiveShortCode({
        code: res.code,
        formattedCode: res.formattedCode,
        summaryText: res.summaryText,
      });
      const copied = await copyText(res.code);
      if (copied) {
        setCopiedShort(true);
        window.setTimeout(() => setCopiedShort(false), 2500);
      }
      setBackupFeedback({
        tone: 'success',
        text: `⚡ 已產生 6 碼移轉碼「${res.formattedCode}」${copied ? '（已自動複製）' : ''}！到新手機輸入這 6 碼即可一次載入（${res.summaryText}），領取後雲端暫存會自動銷毀。`,
      });
    } finally {
      setGeneratingShort(false);
    }
  };

  const handleRevokeShortCode = async () => {
    if (!activeShortCode) return;
    const old = activeShortCode.formattedCode;
    await revokeTransferShortCode(activeShortCode.code);
    setActiveShortCode(null);
    setBackupFeedback({
      tone: 'success',
      text: `🗑 已立即作廢並刪除移轉碼「${old}」的雲端暫存。`,
    });
  };

  const handleClaimShortCode = async (mode: 'merge' | 'overwrite') => {
    setClaimingShort(true);
    setConfirmOverwriteShort(false);
    setBackupFeedback(null);
    try {
      const res = await claimTransferShortCode(claimCodeInput, mode);
      if (!res.ok) {
        setBackupFeedback({ tone: 'error', text: `❌ ${res.error}` });
        return;
      }
      setClaimCodeInput('');
      const actionLabel = mode === 'overwrite' ? '完整覆蓋還原' : '合併還原';
      const shredNote = res.deletedFromCloud ? '（雲端暫存已自動銷毀）' : '';
      const doneText = `✅ ${actionLabel}成功！已領取（${formatDictionarySummary(res.imported)}），目前本機${formatDictionarySummary(res.after)}${shredNote}。`;
      setBackupFeedback({ tone: 'success', text: doneText });
      flash(`✅ 已領取還原常用資料（${formatDictionarySummary(res.after)}）`);
    } finally {
      setClaimingShort(false);
    }
  };

  // ── 方式 B：離線高壓縮短備份碼（OPS-DICT-V2:）與 JSON 備份檔 ──
  const handleCopyCompressedBackup = async () => {
    if (localSummary.total === 0) {
      setBackupFeedback({
        tone: 'warn',
        text: '⚠️ 目前這個瀏覽器裡沒有任何常用資料（0 筆），請先建立常用資料後再備份。',
      });
      return;
    }
    const code = await exportDictionaryCompressedCode(dict);
    setCompressedCode(code);
    const ok = await copyText(code);
    setShowExportBox(true);
    if (ok) {
      setCopiedBackup(true);
      window.setTimeout(() => setCopiedBackup(false), 2500);
      setBackupFeedback({
        tone: 'success',
        text: `✅ 已複製壓縮短備份碼（僅 ${code.length} 字，含${formatDictionarySummary(localSummary)}）！`,
      });
    } else {
      setBackupFeedback({
        tone: 'warn',
        text: '⚠️ 此瀏覽器限制自動複製，已展開下方壓縮備份碼文字框，請全選複製。',
      });
      window.setTimeout(() => {
        exportCodeRef.current?.focus();
        exportCodeRef.current?.select();
      }, 60);
    }
  };

  const handleShareCompressedBackup = async () => {
    if (localSummary.total === 0) {
      setBackupFeedback({
        tone: 'warn',
        text: '⚠️ 目前這個瀏覽器裡沒有任何常用資料（0 筆），無法分享空備份。',
      });
      return;
    }
    const code = await exportDictionaryCompressedCode(dict);
    setCompressedCode(code);
    const r = await shareText('每日工管表－常用儲存短備份碼', code);
    if (r === 'shared') {
      setBackupFeedback({
        tone: 'success',
        text: `✅ 已開啟系統分享（${formatDictionarySummary(localSummary)}）。`,
      });
    } else if (r === 'copied') {
      setShowExportBox(true);
      setBackupFeedback({
        tone: 'success',
        text: `✅ 此裝置不支援直接分享，已改為複製壓縮短備份碼（${formatDictionarySummary(localSummary)}）！`,
      });
    }
  };

  const handleDownloadBackupFile = () => {
    if (localSummary.total === 0) {
      setBackupFeedback({
        tone: 'warn',
        text: '⚠️ 目前這個瀏覽器裡沒有任何常用資料（0 筆），無法下載空備份檔。',
      });
      return;
    }
    const filename = `常用儲存備份_${dayjs().format('YYYY-MM-DD')}.json`;
    downloadText(filename, exportDictionaryBackupJson(dict), 'application/json;charset=utf-8');
    setBackupFeedback({
      tone: 'success',
      text: `💾 已下載備份檔「${filename}」（${formatDictionarySummary(localSummary)}），傳到新手機後按「選擇備份檔還原」即可直接匯入（不用開檔全選複製）。`,
    });
  };

  const executeTextRestore = async (raw: string, mode: 'merge' | 'overwrite') => {
    setConfirmOverwriteText(false);
    // 若使用者把 6 碼數字貼進備份碼框，也貼心自動走 6 碼領取流程
    if (isSixDigitCode(raw)) {
      const claimRes = await claimTransferShortCode(raw, mode);
      if (!claimRes.ok) {
        setBackupFeedback({ tone: 'error', text: `❌ ${claimRes.error}` });
        return;
      }
      setImportCode('');
      setBackupFeedback({
        tone: 'success',
        text: `✅ 已透過 6 碼移轉碼還原！目前本機${formatDictionarySummary(claimRes.after)}。`,
      });
      return;
    }

    const res = await restorePersonalDictionaryAsync(raw, mode);
    if (!res.ok) {
      setBackupFeedback({ tone: 'error', text: `❌ ${res.error}` });
      return;
    }
    if (res.imported.total === 0) {
      setBackupFeedback({
        tone: 'warn',
        text: '⚠️ 這組備份碼裡面是空的（0 筆資料）！請回原本有資料的裝置重新產生。',
      });
      return;
    }
    setImportCode('');
    const actionLabel = mode === 'overwrite' ? '完整覆蓋還原' : '合併還原';
    const doneText = `✅ ${actionLabel}成功！已載入備份（${formatDictionarySummary(res.imported)}），目前本機${formatDictionarySummary(res.after)}。`;
    setBackupFeedback({ tone: 'success', text: doneText });
    flash(`✅ 已還原常用資料（${formatDictionarySummary(res.after)}）`);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const content = await file.text();
      const preview = await parseDictionaryBackupCodeAsync(content);
      if (!preview.ok) {
        setBackupFeedback({ tone: 'error', text: `❌ 備份檔讀取失敗：${preview.error}` });
        return;
      }
      await executeTextRestore(content, 'merge');
    } catch {
      setBackupFeedback({ tone: 'error', text: '❌ 無法讀取選擇的檔案，請確認檔案格式為 .json 或 .txt。' });
    }
  };

  return (
    <div className="space-y-3 pb-28 md:pb-10">
      {(picking || latestUndo) && (
        <div className="sticky top-[3.6rem] z-20 space-y-2">
          {picking && (
            <section
              aria-label="挑選常用行程"
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 shadow-card"
            >
              <p className="text-sm font-extrabold text-amber-950">
                勾選要排入的常用行程（可單選或多選），按「直接上行程」即可依時間一次排入工管表！
              </p>
              <button
                type="button"
                onClick={onBack}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                {pickFor === 'add' ? '返回新增頁' : '返回工管表'}
              </button>
            </section>
          )}
          {latestUndo && (
            <div
              role="region"
              aria-label="回復剛刪除常用資料"
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 text-amber-950 shadow-card"
            >
              <p className="text-sm font-extrabold">
                ↩ 已刪除{latestUndo.label}
                {undoCount > 1 && <span className="ml-1 text-xs font-bold text-amber-800">（可連續回復 {undoCount} 步）</span>}
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const restored = undoLastDictDelete();
                    if (restored) flash(`✅ 已回復${restored.label}`);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-extrabold text-white hover:bg-slate-800"
                >
                  <Undo2 className="h-4 w-4" aria-hidden="true" />
                  回復刪除
                </button>
                <button
                  type="button"
                  onClick={() => dismissLatestDictUndo()}
                  aria-label="關閉回復提示"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">⭐ 常用儲存</h1>
          <button
            type="button"
            onClick={jumpToBackupPanel}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 text-sm font-extrabold text-emerald-900 hover:bg-emerald-100"
          >
            <Smartphone className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            📲 6 碼輕省移轉／備份
          </button>
        </div>
        <p className="mt-1 text-sm text-slate-600">
          五大常用分類（含<strong>常用行程</strong>）都支援「<strong>套用範例直接改</strong>」整批貼上建立，<strong>不需綁日期、不會動到工管表</strong>；換裝置用 <strong>6 碼短碼</strong> 一秒搬完。
        </p>
        <div role="group" aria-label="常用分類" className="mt-3 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`min-h-[48px] rounded-xl px-2 text-sm font-bold ${
                tab === t.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.label}
              <span className="ml-1 font-mono text-xs opacity-75">{t.count}</span>
            </button>
          ))}
        </div>
        <p role="status" className="mt-2 min-h-[1.25rem] text-sm font-bold text-emerald-700">
          {msg}
        </p>
      </section>

      {/* 舊版內建範例（只在本機還有時顯示） */}
      {legacy.total > 0 && (
        <section aria-label="清除舊內建範例" className="space-y-2 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-amber-950">
          <p className="text-sm font-extrabold">🧹 這支手機還留著 {legacy.total} 筆舊版內建範例</p>
          <p className="text-xs">
            是舊版第一次開啟時自動放進來的示範資料。清除只影響這支手機，你自己新增的資料不會被刪。
          </p>
          {legacyConfirm ? (
            <>
              <ul className="list-disc space-y-0.5 pl-5 text-sm">
                {legacy.people.length > 0 && <li>人員：{legacy.people.join('、')}</li>}
                {legacy.vehicles.length > 0 && <li>車輛：{legacy.vehicles.join('、')}</li>}
                {legacy.locations.length > 0 && <li>地點：{legacy.locations.join('、')}</li>}
                {legacy.carry.length > 0 && <li>物品：{legacy.carry.join('、')}</li>}
                {legacy.savedItems.length > 0 && <li>行程：{legacy.savedItems.join('、')}</li>}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const n = removeLegacyDefaults();
                    setLegacyConfirm(false);
                    flash(`已清除 ${n} 筆舊內建範例`);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-red-600 px-4 text-sm font-extrabold text-white hover:bg-red-700"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  確認清除以上 {legacy.total} 筆
                </button>
                <button
                  type="button"
                  onClick={() => setLegacyConfirm(false)}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700"
                >
                  取消
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setLegacyConfirm(true)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border-2 border-amber-400 bg-white px-4 text-sm font-extrabold text-amber-900 hover:bg-amber-100"
            >
              🧹 清除舊內建範例
            </button>
          )}
        </section>
      )}

      {/* 人員：分成「區塊 1 個人名單」與「區塊 2 團體／公差」 */}
      {tab === 'people' && (
        <div className="space-y-4">
          {/* 區塊 1：個人名單 */}
          <section aria-label="個人名單" className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="space-y-0.5">
              <h2 className="text-base font-extrabold text-slate-900">👤 區塊 1：個人名單（有寫姓名）</h2>
              <p className="text-xs text-slate-600">
                用在：<strong>主持長官、承辦人、車長、駕駛、與會人員</strong>。公差或人數（沒有寫名字的）請放到下方「區塊 2」。
              </p>
            </div>
            <PasteBox
              id="fav-paste-people"
              label="個人名單"
              formatRule="級職姓名/單位/電話"
              required="級職姓名"
              ruleNote="用「/」隔開欄位，不用管空格；單位、電話可以省略不寫（一行一位）。"
              example={'中尉王小明/甲單位/0912-345-678\n上士李大華/乙單位/0922-111-222\n下士陳小強'}
              parse={(t) => parsePeoplePaste(t, units)}
              renderRow={(r) => (
                <>
                  <strong>{r.rankName}</strong>
                  <span className="text-slate-600">
                    {r.unit ? `｜${r.unit}` : ''}
                    {r.phone ? `｜📞${r.phone}` : ''}
                  </span>
                </>
              )}
              onSave={(rows) => resultText(importPeople(rows))}
            />
            <SavedHeader title="已存個人名單（長官／承辦人／車長／駕駛／與會人員快選）" count={dict.people.length} />
            {dict.people.length === 0 ? (
              <Empty text="還沒有個人名單，點上方「套用範例直接改」最快" />
            ) : (
              <ul className="space-y-1.5">
                {dict.people.map((p) => {
                  const looksGroup = looksLikeGroupEntry(p.rankName);
                  return (
                    <ListRow key={p.rankName} label={p.rankName} onDelete={() => removePersonFromDict(p.rankName)}>
                      <strong>{p.rankName}</strong>
                      {p.unit && <span className="text-slate-600">｜{p.unit}</span>}
                      {p.phone && (
                        <a
                          href={`tel:${p.phone.replace(/[^\d+#]/g, '')}`}
                          className="ml-1 inline-flex min-h-[32px] items-center gap-0.5 font-mono text-sky-800 underline"
                        >
                          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                          {p.phone}
                        </a>
                      )}
                      {looksGroup && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-amber-800">這筆像公差／人數：</span>
                          <button
                            type="button"
                            onClick={() => {
                              movePersonToGroup(p.rankName);
                              flash(`已將「${p.rankName}」搬到團體／公差（不會再出現在長官／承辦人）`);
                            }}
                            className="inline-flex min-h-[36px] items-center rounded-lg bg-amber-100 px-2.5 text-xs font-extrabold text-amber-950 ring-1 ring-amber-300 hover:bg-amber-200"
                          >
                            移到下方「團體／公差」
                          </button>
                        </div>
                      )}
                    </ListRow>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 區塊 2：團體／公差 */}
          <section aria-label="團體與公差" className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
            <div className="space-y-0.5">
              <h2 className="text-base font-extrabold text-emerald-950">👥 區塊 2：團體／公差（沒有寫個人姓名）</h2>
              <p className="text-xs text-emerald-900">
                <strong>只用在「與會人員」快選</strong>，絕對不會出現在主持長官、承辦人、車長、駕駛。
              </p>
            </div>
            <PasteBox
              id="fav-paste-groups"
              label="團體／公差"
              formatRule="名稱 或 名稱*人數"
              required="團體或公差名稱"
              ruleNote="一行一筆，不用管空格；只出現在「與會人員」快選，不列長官與承辦人。"
              example={'各單位主管\n各單位公差*2\n乙單位公差*9員'}
              parse={parseGroupsPaste}
              renderRow={(g) => <strong>{g}</strong>}
              onSave={(rows) => {
                const r = importGroups(rows);
                return `已存入團體／公差：新增 ${r.added} 筆${r.skipped ? `（${r.skipped} 筆原本就有）` : ''}`;
              }}
            />
            <SavedHeader title="已存團體／公差（只出現在與會人員快選）" count={groups.length} />
            {groups.length === 0 ? (
              <Empty text="還沒有團體／公差，點上方「套用範例直接改」即可建立" />
            ) : (
              <ul className="space-y-1.5">
                {groups.map((g) => (
                  <ListRow key={g} label={g} onDelete={() => removeGroupFromDict(g)}>
                    <strong>👥 {g}</strong>
                  </ListRow>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* 車輛 */}
      {tab === 'vehicles' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <PasteBox
            id="fav-paste-vehicles"
            label="車輛"
            formatRule="單位/車號/車型"
            required="單位、車號、車型（三欄都要寫）"
            ruleNote="用「/」隔開三欄，不用管空格；少任何一欄就不會存入（一行一台）。"
            example={'甲單位/AB-1234/小客車\n乙單位/CD-5678/大貨車'}
            parse={(t) => parseVehiclesPaste(t, units)}
            renderRow={(r) => (
              <>
                <span className="text-slate-600">{r.unit}｜</span>
                <strong className="font-mono">{r.plate}</strong>
                <span className="text-slate-600">｜{r.vehicleType}</span>
              </>
            )}
            onSave={(rows) => resultText(importVehicles(rows))}
          />
          <SavedHeader title="已存車輛（派車時選車號，自動帶入車型、管理單位）" count={dict.vehicles.length} />
          {dict.vehicles.length === 0 ? (
            <Empty text="還沒有車輛，點上方「套用範例直接改」填「單位/車號/車型」" />
          ) : (
            <ul className="space-y-1.5">
              {dict.vehicles.map((v) => (
                <ListRow key={v.plate} label={v.plate} onDelete={() => removeVehicleFromDict(v.plate)}>
                  <span className="text-slate-600">{v.custodianUnit || '（缺單位）'}｜</span>
                  <strong className="font-mono">{v.plate}</strong>
                  <span className="text-slate-600">｜{v.vehicleType || '（缺車型）'}</span>
                  {!isVehicleComplete(v) && (
                    <span className="mt-0.5 block text-xs font-bold text-amber-700">⚠️ 舊資料缺欄位，照「單位/車號/車型」貼上同車號即可補齊</span>
                  )}
                </ListRow>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* 地點 */}
      {tab === 'locations' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <PasteBox
            id="fav-paste-places"
            label="地點"
            formatRule="地區或營區/某某處"
            required="地區或營區"
            ruleNote="用「/」把大地方和小地方隔開，不用管空格；只寫地區或營區也可以（一行一筆）。"
            example={'甲營區/中山室\n甲營區/大門口\n甲營區/甲棟前集合場\n某某市火車站'}
            parse={parsePlacesPaste}
            renderRow={(r) => (
              <>
                <strong>{r.area}</strong>
                {r.spot ? <span className="text-slate-700">－{r.spot}</span> : <span className="text-xs text-slate-500">（只有地區／營區）</span>}
              </>
            )}
            onSave={(rows) => `已存入 ${importPlaces(rows)} 個地點`}
          />
          <SavedHeader title="已存地點（大地方用快選、某某處用下拉）" count={areas.length + spotCount} />
          {areas.length === 0 ? (
            <Empty text="還沒有地點，點上方「套用範例直接改」填「地區或營區/某某處」" />
          ) : (
            <ul className="space-y-1.5">
              {areas.map((a) => {
                const spots = getSpots(a, dict);
                return (
                  <ListRow key={a} label={`${a}（含底下 ${spots.length} 個位置）`} onDelete={() => removeArea(a)}>
                    <strong>📍 {a}</strong>
                    {spots.length > 0 && (
                      <ul className="mt-1 flex flex-wrap gap-1.5">
                        {spots.map((s) => (
                          <li
                            key={s}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-slate-100 py-0.5 pl-2.5 pr-1 text-sm"
                          >
                            {s}
                            <button
                              type="button"
                              onClick={() => removeSpot(a, s)}
                              aria-label={`刪除 ${a}－${s}`}
                              className="flex h-8 w-8 items-center justify-center rounded-md text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </ListRow>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* 物品 */}
      {tab === 'carry' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <PasteBox
            id="fav-paste-carry"
            label="物品"
            formatRule="品項*數量"
            required="品項與數量（中間用 * 隔開）"
            ruleNote="一定要用「*」寫上數量，不用管空格；沒寫數量不會存入（一行一項）。"
            example={'筆記本*10本\n摺疊桌*2張\n礦泉水*3箱'}
            parse={parseCarryPaste}
            renderRow={(r) => (
              <>
                <strong>{r.name}</strong>
                <span className="text-slate-700"> ＊ {r.qty}</span>
              </>
            )}
            onSave={(rows) => resultText(importCarry(rows))}
          />
          <SavedHeader title="已存物品（新增行程時下拉選＋數量）" count={carry.length} />
          {carry.length === 0 ? (
            <Empty text="還沒有物品，點上方「套用範例直接改」填「品項*數量」" />
          ) : (
            <ul className="space-y-1.5">
              {carry.map((c) => (
                <ListRow key={c.name} label={c.name} onDelete={() => removeCarry(c.name)}>
                  <strong>{c.name}</strong>
                  {c.qty ? (
                    <span className="text-slate-700"> ＊ {c.qty}</span>
                  ) : (
                    <span className="ml-1 text-xs font-bold text-amber-700">⚠️ 缺數量，貼上「{c.name}*數量」補齊</span>
                  )}
                </ListRow>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* ⭐ 常用行程（依時間自動排序＋支援多選直接上工管表＋整批貼上建立不綁日期） */}
      {tab === 'items' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h2 className="text-base font-extrabold text-slate-900">⭐ 常用行程（依時間排序・可多選直接上行程）</h2>
              <p className="text-xs text-slate-600">
                勾選多筆可<strong>一次排入指定日期工管表</strong>；平時建檔不綁日期、不會寫入工管表。
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setEditingTpl({
                  templateId: null,
                  item: createBlankUnifiedItem('2000-01-01', 'task'),
                  modalTitle: '➕ 新增常用行程（僅存本機常用，不上工管表）',
                })
              }
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              用表單新增單筆
            </button>
          </div>

          {/* 挑選模式時先把「已存清單＋多選上表」排在最上方，免往下捲 */}
          {(() => {
            const pasteSection = (
              <PasteBox
                id="fav-paste-saved-items"
                label="常用行程（直接用 LINE 一鍵複製簡訊格式，可一次貼多筆）"
                formatRule="⬛️ 起訖時間 行程名稱（與 LINE 一鍵複製純文字同格式）"
                required="行程或會議名稱"
                ruleNote="直接貼上 LINE 一鍵複製純文字即可（方塊標記可留可略、時間未定可寫「時間待定」；底下可接 地點、主持長官、承辦人、與會人員、攜帶物品、派車、備註，沒用到的欄位整行省略）"
                example={SAVED_ITEM_LINE_EXAMPLE}
                placeholder={'直接貼上 LINE 一鍵複製純文字（可一次貼多筆，空行或下一筆方塊自動分段）…'}
                parse={(t) => parseSavedItemsPaste(t, dict)}
                renderRow={(tpl) => {
                  const k = tpl.item.kind ?? 'task';
                  const badges = detectRoleTiersFromTexts([
                    tpl.item.host?.rankName,
                    ...(tpl.item.attendees || []),
                    tpl.item.convenor?.rankName,
                  ]).map((tier) => ROLE_BADGE_META[tier]);
                  return (
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-bold ring-1 ${KIND_META[k].badge}`}>
                          {KIND_META[k].label}
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-600">
                          {tpl.item.startTime
                            ? `${tpl.item.startTime}${tpl.item.endTime ? `-${tpl.item.endTime}` : ''}`
                            : tpl.item.endTime ? '至' + tpl.item.endTime : '時間待定'}
                        </span>
                        <strong>
                          {stripScheduleEmojis(tpl.name).trim()}
                          {badges.map((b) => (
                            <em key={b.tier} className={`ops-role-badge ${b.cls}`}>
                              {b.label}
                            </em>
                          ))}
                        </strong>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-600">
                        {[
                          (tpl.item.locations || [])
                            .map((x) => stripScheduleEmojis(x).trim())
                            .filter(Boolean)
                            .join(tpl.item.routeMode === 'route' ? ' → ' : '、'),
                          tpl.item.host?.rankName ? `主持：${stripScheduleEmojis(tpl.item.host.rankName).trim()}` : '',
                          tpl.item.convenor?.rankName
                            ? `承辦：${tpl.item.convenor.unit ? `${stripScheduleEmojis(tpl.item.convenor.unit).trim()} ` : ''}${stripScheduleEmojis(tpl.item.convenor.rankName).trim()}`
                            : '',
                          tpl.item.attendees?.length
                            ? `與會：${tpl.item.attendees.map((x) => stripScheduleEmojis(x).trim()).filter(Boolean).join('、')}`
                            : '',
                          tpl.item.carryItems?.length
                            ? `物品：${tpl.item.carryItems.map((x) => stripScheduleEmojis(x).trim()).filter(Boolean).join('、')}`
                            : '',
                          (() => {
                            if (!tpl.item.needVehicle) return '';
                            const vs = vehicleStatusOf({
                              needVehicle: tpl.item.needVehicle,
                              vehicleStatus: tpl.item.vehicleStatus,
                              vehicleGroups: tpl.item.vehicleGroups || [],
                            });
                            if (vs === 'plate_tbd') return '派車：車號待補';
                            if (vs === 'pending') return '派車：暫定';
                            return '含派車';
                          })(),
                          tpl.item.remark ? `備註：${stripScheduleEmojis(tpl.item.remark).trim()}` : '',
                        ]
                          .filter(Boolean)
                          .join('｜')}
                      </div>
                    </div>
                  );
                }}
                onSave={(rows) => resultText(importSavedItems(rows))}
              />
            );

            const savedListSection = (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-base font-extrabold text-slate-900">
                    已存常用行程
                    <span className="ml-2 text-xs font-bold text-emerald-700">🕘 已依時間排序</span>
                  </h3>
                  <span className="text-xs font-bold text-slate-500">共 {sortedSavedItems.length} 筆</span>
                </div>

                {sortedSavedItems.length === 0 ? (
                  <Empty text="還沒有常用行程，點上方「套用範例直接改」或「用表單新增單筆」即可建立" />
                ) : (
                  <>
                    {/* 多選直接上行程工具列 */}
                    <div className="space-y-2.5 rounded-xl border border-emerald-200 bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-extrabold text-slate-900">
                          <input
                            ref={selectAllTplRef}
                            type="checkbox"
                            checked={sortedSavedItems.length > 0 && selectedTplIds.size === sortedSavedItems.length}
                            onChange={toggleSelectAllTpls}
                            className="h-5 w-5 cursor-pointer accent-emerald-600"
                          />
                          <span>
                            全選常用行程（已勾選 <strong className="text-emerald-700">{selectedTplIds.size}</strong>／
                            {sortedSavedItems.length} 筆）
                          </span>
                        </label>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <label htmlFor="fav-schedule-date" className="text-xs font-extrabold text-slate-700">
                            排入日期：
                          </label>
                          <button
                            type="button"
                            onClick={() => setScheduleDate(todayStr)}
                            className={`min-h-[38px] rounded-lg px-2.5 text-xs font-bold ${
                              scheduleDate === todayStr
                                ? 'bg-slate-900 text-white'
                                : 'border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            今日
                          </button>
                          <button
                            type="button"
                            onClick={() => setScheduleDate(tomorrowStr)}
                            className={`min-h-[38px] rounded-lg px-2.5 text-xs font-bold ${
                              scheduleDate === tomorrowStr
                                ? 'bg-slate-900 text-white'
                                : 'border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            明日
                          </button>
                          <input
                            id="fav-schedule-date"
                            type="date"
                            value={scheduleDate}
                            onChange={(e) => e.target.value && setScheduleDate(e.target.value)}
                            className="min-h-[40px] rounded-lg border border-slate-400 bg-white px-2 font-mono text-sm font-bold"
                          />
                        </div>
                      </div>

                      {selectedTplIds.size > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 p-2.5 ring-1 ring-emerald-300">
                          <span className="text-sm font-extrabold text-emerald-950">
                            已選 {selectedTplIds.size} 筆 → 排上 {dayjs(scheduleDate).format('MM/DD(dd)')} 工管表
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={schedulingBatch}
                              onClick={handleBatchScheduleToDate}
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {schedulingBatch
                                ? '上表中…'
                                : `🚀 將所選 ${selectedTplIds.size} 筆直接上行程`}
                            </button>
                            <button
                              type="button"
                              disabled={schedulingBatch}
                              onClick={() => {
                                const removed = removeSavedItems(Array.from(selectedTplIds));
                                setSelectedTplIds(new Set());
                                if (removed > 0) {
                                  flash(`🗑 已刪除 ${removed} 筆常用行程（誤刪可點上方「回復刪除」復原）`);
                                }
                              }}
                              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-red-200 bg-white px-3 text-sm font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                              刪除所選
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <ul className="space-y-1.5">
                      {sortedSavedItems.map((t) => {
                        const k = t.item.kind ?? 'task';
                        const badges = detectRoleTiersFromTexts([
                          t.item.host?.rankName,
                          ...(t.item.attendees || []),
                          t.item.convenor?.rankName,
                        ]).map((tier) => ROLE_BADGE_META[tier]);
                        const timeLabel = t.item.startTime
                          ? `${t.item.startTime}${t.item.endTime ? `-${t.item.endTime}` : ''}`
                          : t.item.endTime ? '至' + t.item.endTime : '時間待定';
                        return (
                          <ListRow
                            key={t.id}
                            label={t.name}
                            checked={selectedTplIds.has(t.id)}
                            onToggleCheck={() => toggleTplSelect(t.id)}
                            onEdit={() =>
                              setEditingTpl({
                                templateId: t.id,
                                item: templateToEditableItem(t),
                                modalTitle: `編輯常用行程「${stripScheduleEmojis(t.name).trim()}」`,
                              })
                            }
                            onDelete={() => removeSavedItem(t.id)}
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-md px-1.5 py-0.5 font-mono text-xs font-extrabold ${
                                  t.item.startTime ? 'bg-slate-900 text-white' : 'bg-amber-100 text-amber-900'
                                }`}
                              >
                                {timeLabel}
                              </span>
                              <span className={`rounded-full px-2 py-0.5 text-xs font-bold ring-1 ${KIND_META[k].badge}`}>
                                {KIND_META[k].label}
                              </span>
                              <strong>
                                {stripScheduleEmojis(t.name).trim()}
                                {badges.map((b) => (
                                  <em key={b.tier} className={`ops-role-badge ${b.cls}`}>
                                    {b.label}
                                  </em>
                                ))}
                              </strong>
                            </div>
                            <div className="mt-0.5 text-xs text-slate-600">
                              {[
                                (t.item.locations || [])
                                  .map((x) => stripScheduleEmojis(x).trim())
                                  .filter(Boolean)
                                  .join(t.item.routeMode === 'route' ? ' → ' : '、'),
                                t.item.host?.rankName ? `主持：${stripScheduleEmojis(t.item.host.rankName).trim()}` : '',
                                t.item.convenor?.rankName
                                  ? `承辦：${stripScheduleEmojis(t.item.convenor.rankName).trim()}`
                                  : '',
                                t.item.attendees?.length
                                  ? `與會：${t.item.attendees.map((x) => stripScheduleEmojis(x).trim()).filter(Boolean).join('、')}`
                                  : '',
                                t.item.carryItems?.length
                                  ? `物品：${t.item.carryItems.map((x) => stripScheduleEmojis(x).trim()).filter(Boolean).join('、')}`
                                  : '',
                                (() => {
                                  if (!t.item.needVehicle) return '';
                                  const vs = vehicleStatusOf({
                                    needVehicle: t.item.needVehicle,
                                    vehicleStatus: t.item.vehicleStatus,
                                    vehicleGroups: t.item.vehicleGroups || [],
                                  });
                                  if (vs === 'plate_tbd') return '派車：車號待補';
                                  if (vs === 'pending') return '派車：暫定';
                                  return '需派車';
                                })(),
                                t.item.remark ? `備註：${stripScheduleEmojis(t.item.remark).trim()}` : '',
                              ]
                                .filter(Boolean)
                                .join('｜')}
                            </div>
                          </ListRow>
                        );
                      })}
                    </ul>
                  </>
                )}
              </div>
            );

            if (picking && sortedSavedItems.length > 0) {
              return (
                <>
                  {savedListSection}
                  <details className="rounded-xl border border-slate-200 bg-white p-3">
                    <summary className="min-h-[40px] cursor-pointer text-sm font-extrabold text-slate-800">
                      📋 需要再貼上新增更多常用行程？點此展開
                    </summary>
                    <div className="mt-3">{pasteSection}</div>
                  </details>
                </>
              );
            }
            return (
              <>
                {pasteSection}
                {savedListSection}
              </>
            );
          })()}
        </section>
      )}

      {/* 換手機／跨裝置移轉（主推 6 碼雲端短碼＋保留高壓縮短備份碼與備份檔） */}
      <details
        id="fav-backup-panel"
        ref={backupPanelRef}
        open={backupOpen}
        onToggle={(e) => setBackupOpen((e.currentTarget as HTMLDetailsElement).open)}
        className="scroll-my-20 rounded-2xl border-2 border-emerald-200 bg-white p-4 shadow-card"
      >
        <summary className="min-h-[44px] cursor-pointer text-base font-extrabold text-slate-900">
          📲 跨手機／跨電腦輕省移轉（6 碼短碼・壓縮備份碼・備份檔）
        </summary>

        <div className="mt-3 space-y-4">
          {/* ══════════ 主推：6 碼雲端移轉短碼 ══════════ */}
          <div className="space-y-3 rounded-2xl border-2 border-emerald-300 bg-emerald-50/50 p-3.5">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <h3 className="flex items-center gap-1.5 text-base font-extrabold text-emerald-950">
                <KeyRound className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                ⚡ 最輕省：6 碼移轉短碼（免貼長文字、領完自動刪雲端）
              </h3>
              <span className="text-xs font-bold text-slate-700">
                本機目前：{formatDictionarySummary(localSummary)}
              </span>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {/* 發送端：產生 6 碼 */}
              <div className="space-y-2.5 rounded-xl border border-emerald-200 bg-white p-3">
                <p className="text-xs font-extrabold text-slate-800">1️⃣ 在有資料的裝置（舊手機／電腦／助手）</p>
                {localSummary.total === 0 ? (
                  <p className="rounded-lg bg-amber-50 p-2.5 text-xs font-bold text-amber-900 ring-1 ring-amber-200">
                    目前這台瀏覽器是空的（0 筆），請在有常用資料的那台裝置按「產生 6 碼移轉碼」。
                  </p>
                ) : (
                  <button
                    type="button"
                    disabled={generatingShort}
                    onClick={handleGenerateShortCode}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-extrabold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <KeyRound className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                    {generatingShort ? '產生中…' : '⚡ 產生 6 碼移轉碼'}
                  </button>
                )}

                {activeShortCode && (
                  <div className="space-y-2 rounded-xl border-2 border-emerald-400 bg-emerald-50 p-3 text-center">
                    <p className="text-xs font-bold text-emerald-900">請在新手機輸入以下 6 碼（24 小時內有效，領完即刪）：</p>
                    <div
                      data-testid="short-transfer-code"
                      className="font-mono text-3xl font-black tracking-widest text-slate-950"
                    >
                      {activeShortCode.formattedCode}
                    </div>
                    <p className="text-[11px] font-semibold text-slate-600">{activeShortCode.summaryText}</p>
                    <div className="flex flex-wrap justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await copyText(activeShortCode.code);
                          if (ok) {
                            setCopiedShort(true);
                            window.setTimeout(() => setCopiedShort(false), 2000);
                          }
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-white px-3 text-xs font-extrabold text-slate-800 ring-1 ring-slate-300 hover:bg-slate-100"
                      >
                        {copiedShort ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedShort ? '已複製 6 碼' : '複製 6 碼'}
                      </button>
                      <button
                        type="button"
                        onClick={handleRevokeShortCode}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-2.5 text-xs font-bold text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        立即作廢
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 接收端：輸入 6 碼領取 */}
              <div className="space-y-2.5 rounded-xl border border-emerald-200 bg-white p-3">
                <label htmlFor="fav-claim-short" className="block text-xs font-extrabold text-slate-800">
                  2️⃣ 在新手機／新瀏覽器輸入 6 碼領取
                </label>
                <input
                  id="fav-claim-short"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={9}
                  value={claimCodeInput}
                  onChange={(e) => {
                    setClaimCodeInput(e.target.value);
                    setConfirmOverwriteShort(false);
                    setBackupFeedback(null);
                  }}
                  placeholder="輸入 6 位數字（例：847291）"
                  className="min-h-[48px] w-full rounded-xl border border-slate-400 bg-slate-50 px-3 text-center font-mono text-xl font-extrabold tracking-widest text-slate-900 placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:tracking-normal focus:bg-white"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!isSixDigitCode(claimCodeInput) || claimingShort}
                    onClick={() => handleClaimShortCode('merge')}
                    className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-45"
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    {claimingShort ? '領取中…' : '領取還原（合併）'}
                  </button>
                  {confirmOverwriteShort ? (
                    <div className="flex items-center gap-1 rounded-xl border border-red-300 bg-red-50 p-1">
                      <button
                        type="button"
                        disabled={claimingShort}
                        onClick={() => handleClaimShortCode('overwrite')}
                        className="min-h-[40px] rounded-lg bg-red-600 px-2.5 text-xs font-extrabold text-white hover:bg-red-700"
                      >
                        確認覆蓋
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmOverwriteShort(false)}
                        className="min-h-[40px] rounded-lg bg-white px-2 text-xs font-bold text-slate-700 ring-1 ring-slate-300"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!isSixDigitCode(claimCodeInput) || claimingShort}
                      onClick={() => {
                        if (localSummary.total > 0) setConfirmOverwriteShort(true);
                        else void handleClaimShortCode('overwrite');
                      }}
                      className="inline-flex min-h-[48px] items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-45"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      覆蓋
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 就地顯示的操作結果訊息 */}
          <div role="status" aria-live="polite">
            {backupFeedback && (
              <div
                className={`rounded-xl border-2 px-3.5 py-2.5 text-sm font-extrabold ${
                  backupFeedback.tone === 'success'
                    ? 'border-emerald-400 bg-emerald-50 text-emerald-950'
                    : backupFeedback.tone === 'warn'
                      ? 'border-amber-400 bg-amber-50 text-amber-950'
                      : 'border-red-400 bg-red-50 text-red-950'
                }`}
              >
                {backupFeedback.text}
              </div>
            )}
          </div>

          {/* ══════════ 備援：高壓縮短備份碼（OPS-DICT-V2）與備份檔 (.json) ══════════ */}
          <details className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <summary className="min-h-[40px] cursor-pointer text-sm font-extrabold text-slate-800">
              📦 離線保存／檔案備份（壓縮短備份碼已縮短約 75%・支援選備份檔一鍵還原）
            </summary>

            <div className="mt-3 space-y-3">
              {/* 匯出壓縮碼或 JSON 檔 */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={localSummary.total === 0}
                  onClick={handleCopyCompressedBackup}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-sm font-extrabold text-white hover:bg-slate-800 disabled:opacity-45"
                >
                  {copiedBackup ? (
                    <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4" aria-hidden="true" />
                  )}
                  {copiedBackup ? '已複製壓縮備份碼' : '複製壓縮短備份碼'}
                </button>
                <button
                  type="button"
                  disabled={localSummary.total === 0}
                  onClick={handleShareCompressedBackup}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-45"
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                  分享備份碼
                </button>
                <button
                  type="button"
                  disabled={localSummary.total === 0}
                  onClick={handleDownloadBackupFile}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-45"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  下載備份檔 (.json)
                </button>
              </div>

              {showExportBox && compressedCode && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="fav-export-code" className="text-xs font-bold text-slate-600">
                      壓縮短備份碼（共 {compressedCode.length} 字）：
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowExportBox(false)}
                      className="min-h-[36px] rounded-lg px-2 text-xs font-bold text-slate-500 hover:bg-slate-200"
                    >
                      收起
                    </button>
                  </div>
                  <textarea
                    id="fav-export-code"
                    ref={exportCodeRef}
                    readOnly
                    rows={3}
                    value={compressedCode}
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full rounded-xl border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-700"
                  />
                </div>
              )}

              {/* 選檔或貼上備份碼還原 */}
              <div className="space-y-2 border-t border-slate-200 pt-3">
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={fileInputRef}
                    id="fav-import-file"
                    type="file"
                    accept=".json,.txt,application/json,text/plain"
                    onChange={handleFileUpload}
                    className="visually-hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-400 bg-white px-3.5 text-sm font-extrabold text-emerald-900 hover:bg-emerald-50"
                  >
                    <FolderOpen className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    選擇備份檔直接還原 (.json)
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const clip = await navigator.clipboard.readText();
                        if (clip && clip.trim()) {
                          setImportCode(clip);
                          setBackupFeedback(null);
                        } else {
                          setBackupFeedback({
                            tone: 'warn',
                            text: '剪貼簿目前是空的，請在下方輸入框長按選「貼上」。',
                          });
                        }
                      } catch {
                        setBackupFeedback({
                          tone: 'warn',
                          text: '瀏覽器詢問或阻擋剪貼簿讀取，請直接在下方輸入框長按選「貼上」。',
                        });
                      }
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-800 hover:bg-slate-100"
                  >
                    <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
                    從剪貼簿貼上備份碼
                  </button>
                  {importCode && (
                    <button
                      type="button"
                      onClick={() => {
                        setImportCode('');
                        setConfirmOverwriteText(false);
                        setBackupFeedback(null);
                      }}
                      className="min-h-[44px] rounded-xl px-3 text-sm font-bold text-slate-600 hover:bg-slate-200/70"
                    >
                      清空
                    </button>
                  )}
                </div>

                <label htmlFor="fav-import" className="block text-xs font-bold text-slate-700">
                  或貼上備份碼（相容新版 V2 短碼、舊版 V1 與 JSON）：
                </label>
                <textarea
                  id="fav-import"
                  rows={3}
                  value={importCode}
                  onChange={(e) => {
                    setImportCode(e.target.value);
                    setConfirmOverwriteText(false);
                    setBackupFeedback(null);
                  }}
                  spellCheck={false}
                  placeholder="在此貼上 OPS-DICT-V2:... 或 OPS-DICT-V1:... 備份碼"
                  className="w-full rounded-xl border border-slate-400 bg-white p-3 font-mono text-sm text-slate-900"
                />

                {importPreview && (
                  <div
                    className={`rounded-xl border px-3 py-2 text-xs font-bold ${
                      !importPreview.ok
                        ? 'border-red-300 bg-red-50 text-red-900'
                        : importPreview.summary.total === 0
                          ? 'border-amber-300 bg-amber-50 text-amber-950'
                          : 'border-emerald-300 bg-emerald-100/70 text-emerald-950'
                    }`}
                  >
                    {!importPreview.ok
                      ? `❌ ${importPreview.error}`
                      : importPreview.summary.total === 0
                        ? '⚠️ 這組備份碼裡是空的（0 筆資料）。'
                        : `✅ 備份碼有效！準備載入：${formatDictionarySummary(importPreview.summary)}`}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!importCode.trim()}
                    onClick={() => executeTextRestore(importCode, 'merge')}
                    className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-45"
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    立即還原（合併保留現有）
                  </button>
                  {confirmOverwriteText ? (
                    <div className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-red-50 p-1">
                      <button
                        type="button"
                        onClick={() => executeTextRestore(importCode, 'overwrite')}
                        className="min-h-[40px] rounded-lg bg-red-600 px-3 text-xs font-extrabold text-white hover:bg-red-700"
                      >
                        確認覆蓋本機 {localSummary.total} 筆
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmOverwriteText(false)}
                        className="min-h-[40px] rounded-lg bg-white px-2.5 text-xs font-bold text-slate-700 ring-1 ring-slate-300"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!importCode.trim()}
                      onClick={() => {
                        if (localSummary.total > 0) setConfirmOverwriteText(true);
                        else void executeTextRestore(importCode, 'overwrite');
                      }}
                      className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-45"
                    >
                      <RefreshCw className="h-4 w-4" aria-hidden="true" />
                      覆蓋還原
                    </button>
                  )}
                </div>
              </div>
            </div>
          </details>
        </div>
      </details>

      {/* 單筆常用行程新增／編輯彈窗（無日期、純存常用儲存，不寫入任何工管表） */}
      <UnifiedEditorModal
        open={Boolean(editingTpl)}
        initialItem={editingTpl?.item || null}
        dayItems={[]}
        title={editingTpl?.modalTitle || '⭐ 常用行程'}
        submitLabel="💾 存入常用行程（不上工管表）"
        templateOnly
        onClose={() => setEditingTpl(null)}
        onSave={(finalItem) => {
          const built = buildSavedTemplate(finalItem);
          const toSave: SavedItemTemplate = editingTpl?.templateId
            ? { ...built, id: editingTpl.templateId }
            : built;
          upsertSavedItem(toSave);
          flash(`⭐ 已存入常用行程「${toSave.name}」（未寫入任何日期工管表）`);
        }}
      />
    </div>
  );
};
