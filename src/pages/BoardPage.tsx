import { ScheduleRange } from '../components/ScheduleRange';
import SlidePill from '../components/SlidePill';
import { templateToScheduledItem } from '../utils/templateToScheduledItem';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import NumberFlow from '@number-flow/react';
import { confetti, useReward } from 'react-rewards';
import 'dayjs/locale/zh-tw';
import {
  ArrowRight,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Clock,
  Copy,
  Download,
  FileText,
  History,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  Plus,
  Printer,
  Save,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Sun,
  Sunrise,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { ApproverAuthModal, type ApproverModalMode } from '../components/ApproverAuthModal';
import { CopyScheduleModal } from '../components/CopyScheduleModal';
import { ModalDialog } from '../components/ModalDialog';
import { MoveOrExtendModal } from '../components/MoveOrExtendModal';
import { PasteImportModal } from '../components/PasteImportModal';
import { ReorderList, type ReorderToken } from '../components/ReorderList';
import { RosterPanel } from '../components/RosterPanel';
import { UnifiedCard } from '../components/UnifiedCard';
import { buildSavedTemplate, UnifiedEditorModal } from '../components/UnifiedEditor';
import { createDefaultScheduleDoc } from '../data/defaultSeeds';
import { subscribeFirebaseMode } from '../lib/firebase';
import {
  getApprovalAuthSnapshot,
  signOutApprover,
  subscribeApprovalAuth,
  type ApprovalAuthContext,
} from '../services/approvalAuthService';
import { getPersonalDictionary, upsertSavedItem } from '../services/personalDictService';
import {
  approveDailySchedule,
  batchSaveDayItems,
  cancelOrDeleteScheduleItems,
  extendScheduleItemToDates,
  fetchDailyScheduleItems,
  moveScheduleItemToDate,
  restoreCancelledScheduleItem,
  saveDailyScheduleDoc,
  subscribeDailySchedule,
  subscribeDateRangeSummaries,
  upsertScheduleItem,
  type DaySummaryBadge,
} from '../services/storageService';
import type { DailyScheduleDoc, ItemChangeRecord, ScheduleItem } from '../types/schedule';
import { copyText, downloadText, shareText } from '../utils/clipboard';
import { setFavTargetDate, type FavReturn } from '../utils/favBridge';
import { formatDailyScheduleToLine, formatLocationsSmart, stripDuplicateLeadingTime } from '../utils/lineFormatter';
import { roleBadgesOf, stripScheduleEmojis } from '../utils/roleBadge';
import {
  buildEditChangeRecord,
  computeDayApprovalView,
  diffScheduleItems,
  isItemHighlightedOnWeb,
} from '../utils/scheduleDiff';
import {
  dismissDeletedScheduleBatch,
  getDeletedScheduleBatches,
  popDeletedScheduleBatch,
  pushDeletedScheduleBatch,
  subscribeScheduleUndo,
  type DeletedScheduleBatch,
} from '../utils/undoStore';
import {
  clearTimeConfirmWarnings,
  computeEndTime,
  createBlankUnifiedItem,
  isValidHhmm,
  remarkOf,
  KIND_META,
  kindOf,
  nextSortOrder,
  sectionOf,
  SECTION_META,
  SECTION_ORDER,
  sortByTime,
  toUnified,
  type DaySection,
} from '../utils/unified';

dayjs.locale('zh-tw');

type KindFilter = 'all' | 'meeting' | 'task' | 'changed';

type SlotTime = { startTime: string; isTBD: boolean };

/** 拖曳後、尚未存檔的順序與新時間 */
interface PendingOrder {
  tokens: ReorderToken[];
  times: Record<string, SlotTime>;
  moved: string[];
}

interface BoardPageProps {
  onNavigate: (tab: "favorites" | "add") => void;
  selectedDate: string;
  onChangeDate: (d: string) => void;
  onOpenFavorites: (where: FavReturn) => void;
  theme?: 'day' | 'night';
  onToggleTheme?: () => void;
}

const isHHMM = (t: string) => /^\d{4}$/.test(t);

const periodIcons = { morning: Sunrise, afternoon: Sun, evening: Moon, tbd: Clock };

function PeriodLabel({ section }: { section: DaySection }) {
  const Icon = periodIcons[section];
  return (
    <span className="ops-period" data-period={section}>
      <Icon size={17} aria-hidden="true" />
      {SECTION_META[section].label}
    </span>
  );
}

export const BoardPage: React.FC<BoardPageProps> = ({
  selectedDate,
  onChangeDate: rawChangeDate,
  onOpenFavorites,
  onNavigate,
  theme = 'day',
  onToggleTheme,
}) => {
  const todayStr = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const [dailyDoc, setDailyDoc] = useState<DailyScheduleDoc | null>(null);
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [summaries, setSummaries] = useState<Record<string, DaySummaryBadge>>({});
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [includePhone, setIncludePhone] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  // 慶祝彩帶：核定成功、複製 LINE 時從畫面下方噴出（系統開啟「減少動態」時不播）
  const rewardAnchor = useRef<HTMLSpanElement>(null);
  const { reward: fireConfetti } = useReward(rewardAnchor, confetti, {
    count: 90, spread: 70, velocity: 1300, lifetime: 2600,
    colors: ['#f59e0b', '#22c55e', '#38bdf8', '#f43f5e', '#a78bfa'],
  });
  const { reward: firePop } = useReward(rewardAnchor, confetti, {
    count: 30, spread: 45, velocity: 950, lifetime: 1800, size: 8,
    colors: ['#22c55e', '#38bdf8', '#f59e0b'],
  });
  const celebrate = (big: boolean) => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    (big ? fireConfetti : firePop)();
  };
  const [exportMsg, setExportMsg] = useState('');
  const [editing, setEditing] = useState<ScheduleItem | null>(null);
  const [editorTitle, setEditorTitle] = useState('');
  const [pending, setPending] = useState<PendingOrder | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [moveExtendTarget, setMoveExtendTarget] = useState<ScheduleItem | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [deleteSelectMode, setDeleteSelectMode] = useState(false);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<Set<string>>(() => new Set());
  const [deleteModal, setDeleteModal] = useState<{ items: ScheduleItem[]; step: 1 | 2 } | null>(null);
  const [deletingItems, setDeletingItems] = useState(false);
  const [undoBatches, setUndoBatches] = useState<DeletedScheduleBatch[]>(() => getDeletedScheduleBatches());
  const [restoringUndo, setRestoringUndo] = useState(false);
  const [authCtx, setAuthCtx] = useState<ApprovalAuthContext>(() => getApprovalAuthSnapshot());
  const [approverModalMode, setApproverModalMode] = useState<ApproverModalMode | null>(null);
  const [showHistoryLog, setShowHistoryLog] = useState(false);
  const selectAllDeleteRef = useRef<HTMLInputElement>(null);
  const step2CancelBtnRef = useRef<HTMLButtonElement>(null);
  const dateStripRef = useRef<HTMLDivElement>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  useEffect(() => subscribeScheduleUndo(() => setUndoBatches(getDeletedScheduleBatches())), []);
  useEffect(() => {
    const syncAuth = () => {
      setAuthCtx(getApprovalAuthSnapshot());
    };
    const unsubAuth = subscribeApprovalAuth(syncAuth);
    const unsubMode = subscribeFirebaseMode(syncAuth);
    return () => {
      unsubAuth();
      unsubMode();
    };
  }, []);

  const toggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const applyDateChange = (d: string) => {
    setPending(null);
    setShowHistoryLog(false);
    setSheet(null);
    setJumpId('');
    setExpandedIds(new Set());
    setDeleteSelectMode(false);
    setSelectedDeleteIds(new Set());
    setDeleteModal(null);
    setMoveExtendTarget(null);
    setApproverModalMode(null);
    if (d !== selectedDate) {
      setDailyDoc(null);
      setItems([]);
      setKindFilter((f) => (f === 'changed' ? 'all' : f));
    }
    rawChangeDate(d);
  };

  // 換日期時，若有未存檔的拖曳調整先以網頁內對話框確認（不使用會被 LINE／WebView 阻擋的 window.confirm）
  const onChangeDate = (d: string) => {
    if (d === selectedDate) return;
    if (pending) {
      setConfirmDialog({
        title: '尚未存檔的順序調整',
        message: '拖曳調整的順序還沒存檔，確定要放棄並切換日期嗎？',
        confirmLabel: '放棄並切換日期',
        onConfirm: () => applyDateChange(d),
      });
      return;
    }
    applyDateChange(d);
  };

  /** 快速日期列：左起只留昨天 1 格，讓「今日」固定排在第 2 格（靠中間偏左邊，不再偏右） */
  const stripDates = useMemo(() => {
    const arr: string[] = [];
    for (let i = -1; i <= 7; i += 1) arr.push(dayjs(todayStr).add(i, 'day').format('YYYY-MM-DD'));
    if (selectedDate && !arr.includes(selectedDate)) {
      arr.push(selectedDate);
    }
    return arr;
  }, [todayStr, selectedDate]);

  // 切換回今日或昨天時將日期列捲回起點，確保「今日」穩定保持在中間偏左位置；切換遠期日期時僅捲動橫列本身
  useEffect(() => {
    const strip = dateStripRef.current;
    if (!strip) return;
    const idx = stripDates.indexOf(selectedDate);
    if (idx <= 2) {
      strip.scrollTo({ left: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      return;
    }
    const targetBtn = strip.querySelector<HTMLButtonElement>(`[data-date="${selectedDate}"]`);
    targetBtn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedDate, stripDates]);

  useEffect(
    () =>
      subscribeDailySchedule(selectedDate, (d, list) => {
        setDailyDoc(d);
        setItems(list);
      }),
    [selectedDate]
  );

  useEffect(() => subscribeDateRangeSummaries(stripDates, setSummaries), [stripDates]);

  const docForExport = dailyDoc || createDefaultScheduleDoc(selectedDate, 'open');
  const approvalView = useMemo(
    () => computeDayApprovalView(docForExport, items),
    [docForExport, items]
  );

  /** 畫面上應顯示的完整項目（含有效項目＋核定後刪除保留之【取消】項目） */
  const displayItems = approvalView.displayItems;
  /** 尚未取消的有效項目（供新增／複製比對、刪除勾選與核定新版本計數） */
  const activeItems = approvalView.liveActiveItems;

  const meetingCount = displayItems.filter((it) => kindOf(it) === 'meeting').length;

  const visibleItems = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return displayItems.filter((it) => {
      if (kindFilter === 'changed') {
        const postTag = approvalView.itemTags[it.id];
        if (!isItemHighlightedOnWeb(it, docForExport, postTag) && !postTag) return false;
      } else if (kindFilter !== 'all' && kindOf(it) !== kindFilter) {
        return false;
      }
      if (!kw) return true;
      const u = toUnified(it);
      const hay = [
        it.title,
        u.timeLabel,
        remarkOf(it),
        u.locations.join(' '),
        u.host,
        u.convenorName,
        u.attendees.join(' '),
        u.carryItems.join(' '),
        u.vehicleStatus === 'pending' ? '派車 暫定 車輛資料暫定' : '',
        ...u.vehicles.map((v) => `${v.plate} ${v.commander} ${v.driver}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(kw);
    });
  }, [displayItems, kindFilter, keyword, approvalView.itemTags, docForExport]);

  // 依時間分段
  const sections = useMemo(() => {
    return (['morning', 'afternoon', 'evening', 'tbd'] as DaySection[])
      .map((sec) => ({
        sec,
        list: visibleItems.filter((it) => sectionOf(it) === sec),
      }))
      .filter((s) => s.list.length > 0);
  }, [visibleItems]);

  const isFilteredView = kindFilter !== 'all' || Boolean(keyword.trim());
  const exportItems = isFilteredView ? visibleItems : displayItems;
  const fullText = useMemo(
    () =>
      formatDailyScheduleToLine(docForExport, isFilteredView ? visibleItems : items, {
        includePhone,
        compact: false,
        ...(isFilteredView ? { allDayItems: items } : {}),
      }),
    [docForExport, isFilteredView, visibleItems, items, includePhone]
  );

  const flash = (msg: string) => {
    setExportMsg(msg);
    window.setTimeout(() => setExportMsg(''), 2600);
  };

  const handleRequestApprove = () => {
    if (pending) {
      flash('⚠️ 請先將拖曳調整「存檔」或「復原」後再執行核定');
      return;
    }
    setApproverModalMode(authCtx.canApprove ? 'confirm_approve' : 'login_and_approve');
  };

  const handleApproveConfirmed = async (approverName: string) => {
    const wasReapprove = Boolean(docForExport.approval);
    const nextDoc = await approveDailySchedule(selectedDate, approverName);
    const ver = nextDoc.approval?.version ?? 1;
    const by = nextDoc.approval?.approvedByName || approverName;
    flash(
      wasReapprove
        ? `✅ 已由「${by}」重新核定（第 ${ver} 版），已清除【RENEW】與本輪標記，LINE 已標示「已核定」`
        : `✅ 已由「${by}」核定本日工管表，LINE 訊息已標示「已核定」`
    );
    celebrate(true);
  };

  const handleSignOutApprover = async () => {
    await signOutApprover();
    flash('🔒 已登出審核身分，一般人仍可免登入填寫與修改');
  };

  const handleCopyAll = async () => {
    const ok = await copyText(fullText);
    if (ok) {
      setCopiedAll(true);
      window.setTimeout(() => setCopiedAll(false), 2000);
      flash(`已複製 ${exportItems.length} 項工管表，可直接貼到 LINE`);
      celebrate(false);
    } else {
      flash('複製失敗，請長按下方預覽文字手動複製');
    }
  };
  const handleShare = async () => {
    const r = await shareText(`${dayjs(selectedDate).format('MM/DD')} 工管表`, fullText);
    if (r === 'copied') flash('此裝置不支援分享，已改為複製到剪貼簿');
  };
  const handleDownload = () => {
    downloadText(`工管表_${selectedDate}.txt`, fullText);
    flash('📄 已下載文字檔');
  };

  // 日表、跨日搜尋與本機顯示偏好
  const [week, setWeek] = useState(false);
  const [reorder, setReorder] = useState(false);
  const [sheet, setSheet] = useState<'search' | 'add' | 'pick' | 'more' | 'line' | 'history' | null>(null);
  const [templateOnly, setTemplateOnly] = useState(false);
  const [jumpId, setJumpId] = useState('');
  const [roomy, setRoomy] = useState(() => {
    try { return localStorage.getItem('ops.board.density') === 'roomy'; } catch { return false; }
  });
  const setDensity = (value: boolean) => {
    setRoomy(value);
    try { localStorage.setItem('ops.board.density', value ? 'roomy' : 'compact'); } catch { /* 私密瀏覽 */ }
  };
  const jump = (day: string, id: string) => {
    setSheet(null);
    setWeek(false);
    setReorder(false);
    setKeyword('');
    setKindFilter('all');
    applyDateChange(day);
    setExpandedIds(new Set([id]));
    setJumpId(id);
  };
  useEffect(() => {
    if (!jumpId) return;
    const card = document.getElementById('schedule-' + jumpId);
    if (card && items.some(it => it.id === jumpId && it.date === selectedDate)) {
      card.scrollIntoView({ block: 'center' });
      card.querySelector<HTMLButtonElement>('.ops-entry')?.focus({ preventScroll: true });
      setJumpId('');
    }
  }, [items, jumpId, selectedDate]);
  const templates = sheet === 'pick' ? getPersonalDictionary().savedItems ?? [] : [];

  // 拖曳調整先後／時段
  const dragEnabled = !deleteSelectMode && kindFilter === 'all' && !keyword.trim() && displayItems.length > 0;
  const itemById = useMemo(() => new Map(displayItems.map((it) => [it.id, it])), [displayItems]);

  const baseTokens = useMemo<ReorderToken[]>(() => {
    const arr: ReorderToken[] = [];
    SECTION_ORDER.forEach((sec) => {
      arr.push({ kind: 'anchor', sec });
      displayItems.filter((it) => sectionOf(it) === sec).forEach((it) => arr.push({ kind: 'item', id: it.id }));
    });
    return arr;
  }, [displayItems]);

  /** 拖曳中的順序：以 pending 為主，並同步別人剛新增／刪除的項目 */
  const tokens = useMemo<ReorderToken[]>(() => {
    if (!pending) return baseTokens;
    const arr = pending.tokens.filter((t) => t.kind === 'anchor' || itemById.has(t.id));
    const present = new Set(arr.flatMap((t) => (t.kind === 'item' ? [t.id] : [])));
    displayItems.forEach((it) => {
      if (present.has(it.id)) return;
      const sec = sectionOf(it);
      const nextAnchor = arr.findIndex(
        (t) => t.kind === 'anchor' && SECTION_ORDER.indexOf(t.sec) > SECTION_ORDER.indexOf(sec)
      );
      arr.splice(nextAnchor === -1 ? arr.length : nextAnchor, 0, { kind: 'item', id: it.id });
    });
    return arr;
  }, [pending, baseTokens, itemById, displayItems]);

  const slotOf = useCallback(
    (id: string): SlotTime => {
      const p = pending?.times[id];
      if (p) return p;
      const it = itemById.get(id);
      if (!it) return { startTime: '', isTBD: true };
      return { startTime: it.startTime, isTBD: it.isTBD || !isHHMM(it.startTime) };
    },
    [pending, itemById]
  );

  const durOf = (id: string) => {
    const it = itemById.get(id);
    return it ? toUnified(it).durationMinutes : null;
  };

  /** 依落點前後的項目，推算新的開始時間（同時間只調先後，不改時間） */
  const suggestTime = (sec: DaySection, id: string, prevId: string | null, nextId: string | null): SlotTime => {
    if (sec === 'tbd') return { startTime: '', isTBD: true };
    const meta = SECTION_META[sec];
    const cur = slotOf(id);
    const prev = prevId ? slotOf(prevId) : null;
    const next = nextId ? slotOf(nextId) : null;
    const lo = prev && isHHMM(prev.startTime) ? prev.startTime : meta.min;
    const hi = next && isHHMM(next.startTime) ? next.startTime : meta.max;
    if (!cur.isTBD && isHHMM(cur.startTime) && cur.startTime >= lo && cur.startTime <= hi) {
      return { startTime: cur.startTime, isTBD: false };
    }
    // 拖回原本的位置時，還原成原本的時間
    const orig = itemById.get(id)?.startTime || '';
    if (isHHMM(orig) && orig >= lo && orig <= hi) return { startTime: orig, isTBD: false };
    if (prev && prevId && isHHMM(prev.startTime)) {
      const end = computeEndTime(prev.startTime, durOf(prevId));
      if (end && end <= hi && end <= meta.max) return { startTime: end, isTBD: false };
      return { startTime: prev.startTime, isTBD: false };
    }
    if (next && isHHMM(next.startTime)) return { startTime: next.startTime, isTBD: false };
    return { startTime: meta.defaultStart, isTBD: false };
  };

  /** 試算移到某位置後的順序與新時間（拖曳預覽與實際移動共用） */
  const planMove = (id: string, insertIndex: number) => {
    const arr = tokens.filter((t) => !(t.kind === 'item' && t.id === id));
    const at = Math.max(1, Math.min(insertIndex, arr.length));
    arr.splice(at, 0, { kind: 'item', id });
    let sec: DaySection = 'morning';
    for (let i = at - 1; i >= 0; i -= 1) {
      const t = arr[i];
      if (t.kind === 'anchor') {
        sec = t.sec;
        break;
      }
    }
    const prevTok = arr[at - 1];
    const nextTok = arr[at + 1];
    const prevId = prevTok && prevTok.kind === 'item' ? prevTok.id : null;
    const nextId = nextTok && nextTok.kind === 'item' ? nextTok.id : null;
    return { arr, at, sec, time: suggestTime(sec, id, prevId, nextId) };
  };

  const dropHint = (id: string, insertIndex: number): string => {
    const { sec, time } = planMove(id, insertIndex);
    return time.isTBD ? '時間待定' : `${SECTION_META[sec].label} ${time.startTime}`;
  };

  const handleMove = (id: string, insertIndex: number): string => {
    const { arr, at, sec, time } = planMove(id, insertIndex);
    setPending((p) => ({
      tokens: arr,
      times: { ...(p?.times || {}), [id]: time },
      moved: Array.from(new Set([...(p?.moved || []), id])),
    }));
    // 在該時段中的第幾項
    let pos = 0;
    for (let i = at; i >= 0 && arr[i].kind === 'item'; i -= 1) pos += 1;
    const title = itemById.get(id)?.title || '';
    return `「${title}」移到${SECTION_META[sec].label}第 ${pos} 項，${time.isTBD ? '時間待定' : `新時間 ${time.startTime}`}`;
  };

  /** 取得該筆行程目前在 tokens 中所屬的時段 */
  const sectionOfInTokens = (id: string): DaySection => {
    const idx = tokens.findIndex((t) => t.kind === 'item' && t.id === id);
    if (idx === -1) return sectionOf(itemById.get(id) as ScheduleItem);
    for (let i = idx - 1; i >= 0; i -= 1) {
      const t = tokens[i];
      if (t.kind === 'anchor') return t.sec;
    }
    return 'morning';
  };

  /** 手機／點選方式：直接把行程移到指定時段（包含空時段），不需長距離拖曳 */
  const handleMoveToSection = (id: string, targetSec: DaySection) => {
    const arr = tokens.filter((t) => !(t.kind === 'item' && t.id === id));
    const anchorIdx = arr.findIndex((t) => t.kind === 'anchor' && t.sec === targetSec);
    if (anchorIdx === -1) return;
    let insertIdx = anchorIdx + 1;
    while (insertIdx < arr.length && arr[insertIdx].kind === 'item') {
      insertIdx += 1;
    }
    const msg = handleMove(id, insertIdx);
    flash(`↕️ ${msg}（請按下方「存檔」生效）`);
  };

  /** 上下微調一格順序（跨過時段標頭也可） */
  const handleStepOrder = (id: string, dir: -1 | 1) => {
    const curIdx = tokens.findIndex((t) => t.kind === 'item' && t.id === id);
    if (curIdx === -1) return;
    const target = curIdx + dir;
    if (target < 1 || target > tokens.length - 1) return;
    const msg = handleMove(id, target);
    flash(`↕️ ${msg}（請按下方「存檔」生效）`);
  };

  const allExpanded = displayItems.length > 0 && displayItems.every((it) => expandedIds.has(it.id));
  const toggleExpandAll = () => {
    if (allExpanded) setExpandedIds(new Set());
    else setExpandedIds(new Set(displayItems.map((it) => it.id)));
  };

  const updatePendingTime = (id: string, next: SlotTime) =>
    setPending((p) => (p ? { ...p, times: { ...p.times, [id]: next } } : p));

  const handleSaveOrder = async () => {
    if (!pending) return;
    if (Object.values(pending.times).some(t => !t.isTBD && !isValidHhmm(t.startTime))) {
      flash('請確認移動後的時間，例：0830 或 08:30');
      return;
    }
    setSavingOrder(true);
    try {
      const persistedIds = new Set(items.map((x) => x.id));
      const prevOrder = displayItems.map((it) => it.id);
      const order = tokens.flatMap((t) => (t.kind === 'item' ? [t.id] : []));
      const orderActuallyChanged = prevOrder.join(',') !== order.join(',');
      const now = Date.now();
      const changed: ScheduleItem[] = [];
      let realChangedCount = 0;

      order.forEach((id, i) => {
        if (!persistedIds.has(id)) return;
        const it = itemById.get(id);
        if (!it || it.cancelledAfterApproval) return;
        const sortOrder = (i + 1) * 10;
        const moved = pending.moved.includes(id);

        if (!moved) {
          if (orderActuallyChanged && it.sortOrder !== sortOrder) {
            changed.push({ ...it, sortOrder });
          }
          return;
        }

        const t = pending.times[id] || slotOf(id);
        const dur = toUnified(it).durationMinutes;
        const timed = !t.isTBD && isHHMM(t.startTime);
        const candidate: ScheduleItem = {
          ...it,
          sortOrder,
          startTime: timed ? t.startTime : '',
          customTimeLabel: timed ? undefined : it.customTimeLabel,
          customEndTimeLabel: timed ? undefined : it.customEndTimeLabel,
          isTBD: !timed,
          endTime: timed ? computeEndTime(t.startTime, dur) : '',
          durationMinutes: dur ?? undefined,
          diagnosticWarnings: timed ? clearTimeConfirmWarnings(it.diagnosticWarnings) : it.diagnosticWarnings || [],
        };

        const diff = diffScheduleItems(it, candidate);
        const posChanged = orderActuallyChanged && prevOrder.indexOf(id) !== i;

        if (!diff.changed && !posChanged) {
          return;
        }

        realChangedCount += 1;
        const rec: ItemChangeRecord = diff.changed
          ? buildEditChangeRecord(diff, now)
          : {
              id: `chg-${now}-${Math.random().toString(36).slice(2, 6)}`,
              at: now,
              kind: 'reordered',
              label: '調整時段／同日順序',
            };

        changed.push({
          ...candidate,
          lastChange: rec,
          changeHistory: [rec, ...(it.changeHistory || [])].slice(0, 30),
          updatedAt: now,
        });
      });

      setPending(null);
      if (realChangedCount === 0) {
        flash('ℹ️ 時間與順序皆未變動，未標記異動');
        return;
      }
      if (changed.length) await batchSaveDayItems(selectedDate, changed);
      flash(`✅ 已存檔 ${realChangedCount} 筆調整，網頁與 LINE／簡訊輸出順序已同步`);
    } catch {
      flash('❌ 存檔失敗，請檢查網路後再按一次存檔');
    } finally {
      setSavingOrder(false);
    }
  };

  const openCopy = () => {
    setSheet(null);
    setCopyModalOpen(true);
  };

  const openNew = () => {
    setEditorTitle('➕ 新增行程／會議');
    setEditing(createBlankUnifiedItem(selectedDate));
  };

  const openBatchFavorites = () => {
    const go = () => {
      setPending(null);
      setFavTargetDate(selectedDate);
      onOpenFavorites('board_batch');
    };
    if (pending) {
      setConfirmDialog({
        title: '尚未存檔的順序調整',
        message: '拖曳調整的順序還沒存檔，確定要放棄並前往常用行程多選上表嗎？',
        confirmLabel: '放棄並前往常用行程',
        onConfirm: go,
      });
      return;
    }
    go();
  };

  // ───────── 刪除行程／多選刪除＋防誤刪連續 2 次確認行程（核定後刪除自動保留【取消】標示） ─────────
  useEffect(() => {
    const validIds = new Set(activeItems.map((it) => it.id));
    setSelectedDeleteIds((prev) => {
      const next = new Set(Array.from(prev).filter((id) => validIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
    if (activeItems.length === 0) {
      setDeleteSelectMode(false);
    }
  }, [activeItems]);

  const deletableVisibleItems = useMemo(
    () => visibleItems.filter((it) => !it.cancelledAfterApproval),
    [visibleItems]
  );

  const selectedItemsForDelete = useMemo(
    () => activeItems.filter((it) => selectedDeleteIds.has(it.id)),
    [activeItems, selectedDeleteIds]
  );

  const visibleSelectedCount = useMemo(
    () => deletableVisibleItems.filter((it) => selectedDeleteIds.has(it.id)).length,
    [deletableVisibleItems, selectedDeleteIds]
  );
  const allVisibleSelected = deletableVisibleItems.length > 0 && visibleSelectedCount === deletableVisibleItems.length;

  useEffect(() => {
    const el = selectAllDeleteRef.current;
    if (!el) return;
    el.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < deletableVisibleItems.length;
  }, [visibleSelectedCount, deletableVisibleItems.length, deleteSelectMode]);

  useEffect(() => {
    if (deleteModal?.step === 2) {
      step2CancelBtnRef.current?.focus();
    }
  }, [deleteModal?.step]);

  const exitDeleteMode = () => {
    setDeleteSelectMode(false);
    setSelectedDeleteIds(new Set());
  };

  const toggleDeleteMode = () => {
    if (deleteSelectMode) {
      exitDeleteMode();
      return;
    }
    if (pending) {
      setConfirmDialog({
        title: '尚未存檔的順序調整',
        message: '拖曳調整的順序還沒存檔，確定要放棄未存檔順序並進入「刪除／多選刪除」模式嗎？',
        confirmLabel: '進入刪除模式',
        onConfirm: () => {
          setPending(null);
          setSelectedDeleteIds(new Set());
          setDeleteSelectMode(true);
        },
      });
      return;
    }
    setSelectedDeleteIds(new Set());
    setDeleteSelectMode(true);
  };

  const toggleDeleteSelect = useCallback((id: string) => {
    setSelectedDeleteIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAllVisible = () => {
    setSelectedDeleteIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        deletableVisibleItems.forEach((it) => next.delete(it.id));
      } else {
        deletableVisibleItems.forEach((it) => next.add(it.id));
      }
      return next;
    });
  };

  const openDeleteConfirm = (targetItems: ScheduleItem[]) => {
    if (targetItems.length === 0) return;
    setDeleteModal({
      items: sortByTime(targetItems),
      step: 1,
    });
  };

  const handleDelete = (it: ScheduleItem) => {
    openDeleteConfirm([it]);
  };

  const handleRestoreCancelled = async (it: ScheduleItem) => {
    const cleanTitle = stripDuplicateLeadingTime(it.title, it.startTime, it.endTime) || it.title;
    try {
      await restoreCancelledScheduleItem(it);
      flash(`↩ 已恢復「${cleanTitle}」，移除【取消】標示`);
    } catch {
      flash('❌ 恢復失敗，請檢查網路後重試');
    }
  };

  const executeConfirmedDelete = async () => {
    if (!deleteModal || deleteModal.items.length === 0 || deletingItems) return;
    const targets = deleteModal.items;
    const ids = targets.map((it) => it.id);
    const idSet = new Set(ids);
    setDeletingItems(true);
    try {
      const res = await cancelOrDeleteScheduleItems(selectedDate, ids);
      pushDeletedScheduleBatch(selectedDate, targets);
      setExpandedIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      setPending((prev) => {
        if (!prev) return null;
        const remainingMoved = prev.moved.filter((id) => !idSet.has(id));
        if (remainingMoved.length === 0) return null;
        const nextTimes = { ...prev.times };
        ids.forEach((id) => {
          delete nextTimes[id];
        });
        return {
          tokens: prev.tokens.filter((t) => !(t.kind === 'item' && idSet.has(t.id))),
          times: nextTimes,
          moved: remainingMoved,
        };
      });
      setDeleteModal(null);
      exitDeleteMode();
      const firstClean =
        stripDuplicateLeadingTime(targets[0].title, targets[0].startTime, targets[0].endTime) || targets[0].title;
      if (res.cancelledCount > 0) {
        flash(
          res.cancelledCount === 1
            ? `🚫 已將「${firstClean}」標示為【取消】並反白保留於工管表與 LINE（誤刪可點「回復刪除」復原）`
            : `🚫 已將 ${res.cancelledCount} 筆已核定行程標示為【取消】保留於工管表與 LINE`
        );
      } else {
        flash(
          targets.length === 1
            ? `🗑 已刪除「${firstClean}」（誤刪可點上方「回復刪除」復原）`
            : `🗑 已批次刪除 ${targets.length} 筆行程（誤刪可點上方「回復刪除」復原）`
        );
      }
    } catch {
      flash('❌ 刪除失敗，請檢查網路後再試一次');
    } finally {
      setDeletingItems(false);
    }
  };

  const handleUndoScheduleDelete = useCallback(async () => {
    if (restoringUndo || undoBatches.length === 0) return;
    const targetBatch = popDeletedScheduleBatch();
    if (!targetBatch) return;
    setRestoringUndo(true);
    try {
      await batchSaveDayItems(targetBatch.date, targetBatch.items);
      if (targetBatch.date !== selectedDate) {
        setPending(null);
        setExpandedIds(new Set());
        setDeleteSelectMode(false);
        setSelectedDeleteIds(new Set());
        setDeleteModal(null);
        rawChangeDate(targetBatch.date);
      }
      flash(`✅ 已回復 ${targetBatch.items.length} 筆剛刪除的行程`);
    } catch {
      pushDeletedScheduleBatch(targetBatch.date, targetBatch.items);
      flash('❌ 回復失敗，請檢查網路後再按一次回復刪除');
    } finally {
      setRestoringUndo(false);
    }
  }, [restoringUndo, undoBatches.length, selectedDate, rawChangeDate]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        const el = e.target as HTMLElement | null;
        if (
          el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable ||
            el.closest('dialog'))
        ) {
          return;
        }
        if (undoBatches.length > 0 && !restoringUndo) {
          e.preventDefault();
          void handleUndoScheduleDelete();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undoBatches.length, restoringUndo, handleUndoScheduleDelete]);

  const handleSaveFavorite = (it: ScheduleItem) => {
    upsertSavedItem(buildSavedTemplate(it));
    flash(`⭐ 已存成常用行程「${it.title}」`);
  };

  const changedCount = useMemo(
    () =>
      displayItems.filter((it) => {
        const postTag = approvalView.itemTags[it.id];
        return Boolean(postTag || isItemHighlightedOnWeb(it, docForExport, postTag));
      }).length,
    [displayItems, approvalView.itemTags, docForExport]
  );

  const filterBtns: { id: KindFilter; label: string; count: number }[] = [
    { id: 'all', label: '全部', count: displayItems.length },
    { id: 'meeting', label: '會議', count: meetingCount },
    { id: 'task', label: '勤務', count: displayItems.length - meetingCount },
    ...(approvalView.state === 'renew' && changedCount > 0
      ? [{ id: 'changed' as KindFilter, label: '異動', count: changedCount }]
      : []),
  ];

  const rosterEntries = useMemo(() => {
    const out: { label: string; value: string }[] = [];
    if (docForExport.dutyRoster?.unitCommander) out.push({ label: '留守主官', value: docForExport.dutyRoster.unitCommander });
    if (docForExport.dutyRoster?.dutyOfficer) out.push({ label: '值日官', value: docForExport.dutyRoster.dutyOfficer });
    if (docForExport.commandPostRoster?.commander) out.push({ label: '指揮所長', value: docForExport.commandPostRoster.commander });
    if (docForExport.commandPostRoster?.seniorOfficer) out.push({ label: '高勤官', value: docForExport.commandPostRoster.seniorOfficer });
    if (docForExport.commandPostRoster?.controller) out.push({ label: '指管長', value: docForExport.commandPostRoster.controller });
    return out;
  }, [docForExport.dutyRoster, docForExport.commandPostRoster]);

  const latestUndo = undoBatches[0] || null;
  const approvalHistoryList = docForExport.approvalHistory || [];
  const allDepartureNotices = docForExport.departureNotices || [];
  const itemHistoricalChanges = useMemo(
    () =>
      displayItems
        .flatMap((it) => {
          const u = toUnified(it);
          const cleanTitle =
            (stripDuplicateLeadingTime(it.title || '', u.startTime, u.endTime) || it.title || '未命名').trim();
          const recs =
            it.changeHistory && it.changeHistory.length > 0 ? it.changeHistory : it.lastChange ? [it.lastChange] : [];
          return recs.map((rec) => ({
            key: `${it.id}-${rec.id}`,
            title: cleanTitle,
            timeLabel: u.timeLabel,
            rec,
          }));
        })
        .sort((a, b) => b.rec.at - a.rec.at),
    [displayItems]
  );
  const hasAnyHistory =
    approvalHistoryList.length > 0 || allDepartureNotices.length > 0 || itemHistoricalChanges.length > 0;
  const editingIsExisting = Boolean(editing && items.some((it) => it.id === editing.id));

  const renewSummaryParts = [
    approvalView.newCount > 0 ? `NEW ${approvalView.newCount}` : '',
    approvalView.updatedCount > 0 ? `更新 ${approvalView.updatedCount}` : '',
    approvalView.cancelledCount > 0 ? `取消 ${approvalView.cancelledCount}` : '',
    approvalView.reorderedAfterApproval && approvalView.updatedCount === 0 ? '順序異動' : '',
  ].filter(Boolean);

  return (
    <div className="ops-board pb-24 md:pb-8" data-density={roomy ? 'roomy' : 'compact'}>
      {/* Unified Command Header */}
      <section aria-label="工管表標題與日期列" className="ops-head print:hidden">
        <div className="ops-head-top">
          <div className="ops-head-brand">
            <img src="./favicon.svg" alt="" className="h-8 w-8 shrink-0 rounded-lg shadow-sm md:hidden" aria-hidden="true" />
            <div className="min-w-0">
              <h1 className="truncate">
                <span className="md:hidden">每日工管表</span>
                <span className="hidden md:inline">{dayjs(selectedDate).format('M 月 D 日')}・週{dayjs(selectedDate).format('dd')}</span>
              </h1>
              <label className="ops-date-picker">
                <span className="md:hidden">{dayjs(selectedDate).format('YYYY/M/D 週dd')}</span>
                <span className="hidden md:inline">{dayjs(selectedDate).format('YYYY 年')} · 選擇日期</span>
                <ChevronDown size={13} aria-hidden="true" />
                <input
                  id="board-date"
                  type="date"
                  aria-label="選擇日期"
                  value={selectedDate}
                  onChange={(e) => e.target.value && onChangeDate(e.target.value)}
                />
              </label>
            </div>
          </div>

          <div className="ops-head-actions">
            {onToggleTheme && (
              <button
                type="button"
                className="ops-theme-btn"
                onClick={onToggleTheme}
                aria-label={theme === 'night' ? '切換日間模式' : '切換夜間值勤模式'}
                title={theme === 'night' ? '日間模式' : '夜間值勤'}
              >
                {theme === 'night' ? <Sun size={17} strokeWidth={2.2} /> : <Moon size={17} strokeWidth={2.2} />}
              </button>
            )}
            <div className="ops-segment" role="group" aria-label="檢視切換">
              <SlidePill active='[aria-pressed="true"]' on={week} className="ops-segment-pill" />
              <button type="button" aria-pressed={!week} onClick={() => setWeek(false)}>
                日表
              </button>
              <button
                type="button"
                aria-pressed={week}
                disabled={Boolean(pending) || deleteSelectMode}
                onClick={() => {
                  setWeek(true);
                  setSheet(null);
                }}
              >
                7日
              </button>
            </div>
          </div>
        </div>

        <div className="ops-datebar">
          <button
            type="button"
            className="ops-day-nav hidden sm:inline-flex"
            aria-label="前一天"
            onClick={() => onChangeDate(dayjs(selectedDate).subtract(1, 'day').format('YYYY-MM-DD'))}
          >
            <ChevronLeft size={16} />
          </button>

          <div
            ref={dateStripRef}
            role="region"
            aria-label="快速切換日期"
            tabIndex={0}
            className="ops-datestrip"
          >
            {stripDates.map((d) => {
              const sel = d === selectedDate;
              const isToday = d === todayStr;
              const badge = summaries[d];
              const dotClass =
                sel && approvalView.state === 'renew'
                  ? 'rnw'
                  : (sel && approvalView.state === 'approved') || badge?.status === 'locked'
                    ? 'ok'
                    : '';
              const hasDot = Boolean(dotClass || (badge?.totalApprovedCount ?? 0) > 0 || (sel && displayItems.length > 0));
              return (
                <button
                  key={d}
                  type="button"
                  data-date={d}
                  aria-label={dayjs(d).format('YYYY 年 M 月 D 日 週dd') + (isToday ? '，今日' : '')}
                  onClick={() => onChangeDate(d)}
                  aria-current={sel ? 'date' : undefined}
                  className="ops-day"
                >
                  <span className="w">{isToday ? '今日' : dayjs(d).format('dd')}</span>
                  <span className="d">{dayjs(d).format('DD')}</span>
                  <span className="dot-row">
                    {hasDot ? <span className={`dot${dotClass ? ` ${dotClass}` : ''}`} /> : null}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="ops-day-nav hidden sm:inline-flex"
            aria-label="後一天"
            onClick={() => onChangeDate(dayjs(selectedDate).add(1, 'day').format('YYYY-MM-DD'))}
          >
            <ChevronRight size={16} />
          </button>

          <button type="button" className="ops-today-jump" onClick={() => onChangeDate(todayStr)}>
            回今日
          </button>
        </div>
      </section>

      {/* Print-only title */}
      <div className="hidden border-b border-slate-300 pb-2 print:block">
        <h1 className="text-xl font-extrabold text-slate-900">
          {dayjs(selectedDate).format('YYYY/MM/DD（dd）')} 工管表
          {approvalView.state === 'approved' ? '【已核定】' : approvalView.state === 'renew' ? '【RENEW】' : ''}
        </h1>
      </div>

      {/* Main Responsive Layout */}
      <div className={`ops-layout${week ? ' is-week' : ''}`}>
        {!week && (
          <aside className="ops-sidebar print:hidden" aria-label="狀態與篩選控制">
            {/* Approval Status + Compact Roster Band */}
            <section className="ops-panel ops-meta-band" aria-label="整日核定狀態">
              <div className="ops-status-line">
                {approvalView.state === 'approved' ? (
                  <span key={`ok-${selectedDate}-${approvalView.approval?.version ?? 1}`} className="ops-status-pill approved">
                    <ShieldCheck size={13} strokeWidth={2.4} aria-hidden="true" />
                    已核定 v{approvalView.approval?.version ?? 1}
                  </span>
                ) : approvalView.state === 'renew' ? (
                  <span className="ops-status-pill renew">
                    <ShieldAlert size={13} strokeWidth={2.4} aria-hidden="true" />
                    核定後有異動
                  </span>
                ) : (
                  <span className="ops-status-pill open">
                    <Clock size={13} strokeWidth={2.3} aria-hidden="true" />
                    待核定草稿
                  </span>
                )}
                <span className="ops-status-meta">
                  {approvalView.state === 'renew'
                    ? renewSummaryParts.join('、') || '順序異動'
                    : approvalView.state === 'approved'
                      ? approvalView.approval?.approvedByName || (
                          <>共 <NumberFlow value={activeItems.length} /> 項</>
                        )
                      : <>共 <NumberFlow value={activeItems.length} /> 項</>}
                </span>
              </div>

              {rosterEntries.length > 0 && (
                <div className="ops-roster-mini">
                  {rosterEntries.slice(0, 4).map((r) => (
                    <div key={r.label} className="ops-roster-cell">
                      <span>{r.label}</span>
                      <b>{r.value}</b>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5">
                {approvalView.state !== 'approved' && (
                  <button
                    type="button"
                    className="ops-btn-primary flex-1 !min-h-[38px] !text-xs"
                    disabled={!dailyDoc || dailyDoc.date !== selectedDate}
                    onClick={handleRequestApprove}
                  >
                    <Lock size={13} aria-hidden="true" />
                    {approvalView.state === 'renew' ? '重新核定' : '核定本日'}
                  </button>
                )}
                <button
                  type="button"
                  className="ops-meta-cta flex-1"
                  onClick={() => setSheet('history')}
                >
                  <History size={13} aria-hidden="true" />
                  核定與歷程
                </button>
              </div>
            </section>

            {/* Search / Density / Filter Chips */}
            <div className="ops-toolbar">
              <div className="ops-search-row">
                <label className="ops-search-field">
                  <Search size={15} strokeWidth={2.2} aria-hidden="true" />
                  <input
                    id="board-search"
                    type="search"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    aria-label="搜尋標題、地點、車號、人員"
                    placeholder="搜尋行程或人員"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </label>
                <div className="ops-density" role="group" aria-label="排版密度">
                  <button type="button" aria-pressed={!roomy} onClick={() => setDensity(false)}>
                    緊湊
                  </button>
                  <button type="button" aria-pressed={roomy} onClick={() => setDensity(true)}>
                    舒展
                  </button>
                </div>
              </div>

              <div className="ops-filters" role="group" aria-label="類型篩選">
                {filterBtns.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={kindFilter === b.id}
                    onClick={() => setKindFilter(b.id)}
                    className="ops-chip"
                  >
                    {b.label}
                    <span className="n"><NumberFlow value={b.count} /></span>
                  </button>
                ))}
                <button
                  type="button"
                  disabled={Boolean(pending) || deleteSelectMode}
                  onClick={() => setSheet('search')}
                  className="ops-chip"
                >
                  <Search size={12} aria-hidden="true" />
                  跨日
                </button>
              </div>
            </div>

            {/* Desktop Quick Actions */}
            <div className="ops-quick-grid" aria-label="常用操作">
              <button type="button" className="ops-quick-btn" onClick={() => setSheet('line')}>
                <FileText size={15} aria-hidden="true" />
                LINE 預覽與輸出
              </button>
              <button type="button" className="ops-quick-btn" onClick={openCopy}>
                <History size={15} aria-hidden="true" />
                從其他日期複製
              </button>
              <button type="button" className="ops-quick-btn" onClick={() => setPasteOpen(true)}>
                <ClipboardPaste size={15} aria-hidden="true" />
                貼上整理好的訊息
              </button>
              <button type="button" className="ops-quick-btn" onClick={openBatchFavorites}>
                <Star size={15} aria-hidden="true" />
                從常用行程多選
              </button>
              <button
                type="button"
                className="ops-quick-btn"
                disabled={Boolean(pending) || isFilteredView || deleteSelectMode || displayItems.length === 0}
                onClick={() => setReorder((v) => !v)}
              >
                <ArrowUpDown size={15} aria-hidden="true" />
                {reorder ? '結束調整順序' : '調整行程順序'}
              </button>
              {(activeItems.length > 0 || deleteSelectMode) && (
                <button
                  type="button"
                  className="ops-quick-btn"
                  onClick={toggleDeleteMode}
                >
                  <Trash2 size={15} aria-hidden="true" />
                  {deleteSelectMode ? '結束刪除模式' : '多選刪除'}
                </button>
              )}
              {displayItems.length > 0 && (
                <button type="button" className="ops-quick-btn" onClick={toggleExpandAll}>
                  {allExpanded ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                  {allExpanded ? '全部收合' : '全部展開'}
                </button>
              )}
            </div>
          </aside>
        )}

        <div className="ops-main">
          {week ? (
            <ScheduleRange key={selectedDate} date={selectedDate} onJump={jump} />
          ) : (
            <>
              {(isFilteredView || reorder) && (
                <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
                  {isFilteredView ? (
                    <button
                      type="button"
                      className="ops-act"
                      onClick={() => {
                        setKindFilter('all');
                        setKeyword('');
                      }}
                    >
                      <X size={14} aria-hidden="true" />
                      清除日表篩選
                    </button>
                  ) : (
                    <span className="text-xs font-bold text-[var(--o-muted)]">
                      拖曳左側把手調整順序，完成後按下方「存檔」
                    </span>
                  )}
                  {reorder && !pending && (
                    <button type="button" className="ops-act" onClick={() => setReorder(false)}>
                      結束排序
                    </button>
                  )}
                </div>
              )}

              {/* 置頂工具列：刪除後的回復列＋多選刪除列 */}
              {(latestUndo || (deleteSelectMode && activeItems.length > 0)) && (
                <div className="sticky top-[3.6rem] z-20 space-y-2 print:hidden">
                  {latestUndo && (
                    <div
                      role="region"
                      aria-label="回復剛刪除行程"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400 bg-amber-50 p-3 text-amber-950 shadow-sm"
                    >
                      <p className="min-w-0 flex-1 text-sm font-extrabold">
                        已刪除 {dayjs(latestUndo.date).format('MM/DD')} 工管表 {latestUndo.items.length} 筆行程（{latestUndo.label}）
                        {undoBatches.length > 1 && (
                          <span className="ml-1 text-xs font-bold text-amber-800">（可連續回復 {undoBatches.length} 步）</span>
                        )}
                      </p>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={restoringUndo}
                          onClick={() => void handleUndoScheduleDelete()}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-sm font-extrabold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          <Undo2 className="h-4 w-4" aria-hidden="true" />
                          {restoringUndo ? '回復中…' : `回復刪除（${latestUndo.items.length}）`}
                        </button>
                        <button
                          type="button"
                          onClick={() => dismissDeletedScheduleBatch(latestUndo.id)}
                          aria-label="關閉回復提示"
                          className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}

                  {deleteSelectMode && activeItems.length > 0 && (
                    <div
                      role="region"
                      aria-label="多選刪除工具列"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 p-2.5 shadow-sm"
                    >
                      <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 text-sm font-extrabold text-rose-950">
                        <input
                          ref={selectAllDeleteRef}
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAllVisible}
                          disabled={deletableVisibleItems.length === 0}
                          className="h-5 w-5 cursor-pointer accent-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
                        />
                        <span>
                          {isFilteredView ? '全選篩選項目' : '全選本日行程'}（{selectedItemsForDelete.length}／{activeItems.length}）
                        </span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={exitDeleteMode}
                          className="inline-flex min-h-[40px] items-center rounded-xl border border-rose-200 bg-white px-3 text-sm font-bold text-rose-900 hover:bg-rose-100"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={selectedItemsForDelete.length === 0}
                          onClick={() => openDeleteConfirm(selectedItemsForDelete)}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-sm font-extrabold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          刪除（{selectedItemsForDelete.length}）
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Flight-Strip Timetable Bands */}
              <section aria-label="當日行程（依時間排序）" className="space-y-3">
                {dragEnabled ? (
                  <>
                  {!reorder && (
                    <p className="reorder-tip print:hidden">
                      <ArrowUpDown size={13} strokeWidth={2.4} aria-hidden="true" />
                      長按行程可拖曳調整時間順序
                    </p>
                  )}
                  <ReorderList
                    key={selectedDate}
                    longPress={!reorder}
                    canDrag={(id) => {
                      const it = itemById.get(id);
                      return Boolean(it && !savingOrder && !it.cancelledAfterApproval && approvalView.itemTags[id] !== 'CANCELLED');
                    }}
                    dropHint={dropHint}
                    tokens={tokens}
                    itemLabel={(id) => itemById.get(id)?.title || ''}
                    onMove={handleMove}
                    renderAnchor={(sec, { isDragging, isDropTarget, count }) => !reorder && count === 0 && !isDragging ? null : (
                      <div className="space-y-1.5">
                        <h2
                          className={`ops-sec-head rounded-xl border ${
                            isDropTarget
                              ? 'border-[var(--o-signal)] bg-[var(--o-signal-soft)] text-[var(--o-signal-ink)]'
                              : 'border-[var(--o-line)]'
                          }`}
                        >
                          <PeriodLabel section={sec} />
                          <span className="ops-sec-head-count">
                            {isDropTarget ? '放開移到這裡' : <><NumberFlow value={count} /> 筆</>}
                          </span>
                        </h2>
                        {count === 0 && (
                          <div
                            className={`flex items-center justify-center rounded-xl border border-dashed px-3 text-center text-xs font-bold transition print:hidden ${
                              isDropTarget
                                ? 'min-h-[60px] border-[var(--o-signal)] bg-[var(--o-signal-soft)] text-[var(--o-signal-ink)]'
                                : isDragging
                                  ? 'min-h-[52px] border-[var(--o-signal)]/50 bg-[var(--o-signal-soft)]/50 text-[var(--o-signal-ink)]'
                                  : 'min-h-[42px] border-[var(--o-line)] text-[var(--o-muted)]'
                            }`}
                          >
                            {isDropTarget
                              ? `放開即可移到「${SECTION_META[sec].label}」`
                              : isDragging
                                ? `拖曳到這裡放入「${SECTION_META[sec].label}」`
                                : '此時段無行程'}
                          </div>
                        )}
                      </div>
                    )}
                    renderItem={(id, handle) => {
                      const it = itemById.get(id);
                      if (!it) return null;
                      const tokenIdx = tokens.findIndex((t) => t.kind === 'item' && t.id === id);
                      const moved = pending?.moved.includes(id);
                      const slot = slotOf(id);
                      const curSec = sectionOfInTokens(id);
                      const postTag = approvalView.itemTags[it.id];
                      const isHighlighted = isItemHighlightedOnWeb(it, docForExport, postTag);
                      return (
                        <div className={reorder ? 'ops-reorder-card' : undefined}>
                          <UnifiedCard
                            item={it}
                            includePhone={includePhone}
                            expanded={expandedIds.has(id)}
                            onToggleExpand={() => toggleExpand(id)}
                            enterIndex={tokenIdx}
                            handle={reorder ? handle : undefined}
                            currentSection={curSec}
                            onMoveToSection={reorder || pending ? (sec) => handleMoveToSection(id, sec) : undefined}
                            onStepOrder={reorder || pending ? (dir) => handleStepOrder(id, dir) : undefined}
                            canMoveUp={tokenIdx > 1}
                            canMoveDown={tokenIdx < tokens.length - 1}
                            postApprovalTag={postTag}
                            postApprovalChangeNote={approvalView.itemChangeNotes[it.id]}
                            highlighted={isHighlighted}
                            activeChange={it.lastChange}
                            onRestoreCancelled={handleRestoreCancelled}
                            pendingTime={
                              moved
                                ? {
                                    startTime: slot.startTime,
                                    isTBD: slot.isTBD,
                                    originalLabel: toUnified(it).timeLabel,
                                    onChange: (next) => updatePendingTime(id, next),
                                  }
                                : undefined
                            }
                            onEdit={(x) => {
                              setEditorTitle(kindOf(x) === 'meeting' ? '編輯會議' : '編輯行程');
                              setEditing(x);
                            }}
                            onMoveOrExtend={(x) => setMoveExtendTarget(x)}
                            onDelete={handleDelete}
                            onSaveFavorite={handleSaveFavorite}
                          />
                        </div>
                      );
                    }}
                  />
                  </>
                ) : sections.length === 0 ? (
                  <div className="ops-empty">
                    <div className="ops-empty-ico" aria-hidden="true">
                      {displayItems.length > 0 ? <Search size={30} /> : (
                        <svg width="108" height="80" viewBox="0 0 108 80" fill="none">
                          <ellipse cx="53" cy="70" rx="43" ry="5" fill="var(--o-line-soft)" />
                          <g transform="rotate(-7 51 40)">
                            <rect x="19" y="12" width="65" height="56" rx="10" fill="var(--o-surface)" stroke="var(--o-signal)" strokeWidth="2" />
                            <path d="M19 29v-7q0-10 10-10h45q10 0 10 10v7Z" fill="var(--o-signal)" />
                            <path d="M34 7v11M69 7v11" stroke="var(--o-ink)" strokeWidth="4" strokeLinecap="round" />
                            <text x="51" y="57" textAnchor="middle" fontSize="27" fontWeight="800" fill="var(--o-ink)">{dayjs(selectedDate).format('DD')}</text>
                          </g>
                          <circle cx="83" cy="56" r="15" fill="var(--o-signal)" stroke="var(--o-surface)" strokeWidth="3" />
                          <path d="M77 56h12m-6-6v12" stroke="var(--o-signal-on)" strokeWidth="2.5" strokeLinecap="round" />
                        </svg>
                      )}
                    </div>
                    <h3>{displayItems.length > 0 ? '沒有符合條件的行程' : '本日尚無行程'}</h3>
                    <p>
                      {displayItems.length > 0
                        ? '試試其他關鍵字，或清除篩選查看整天的行程。'
                        : '可新增行程，或從其他日期複製。複製後需重新核定。'}
                    </p>
                    {displayItems.length > 0 ? (
                      <button type="button" className="ops-btn-sec print:hidden" onClick={() => {
                        setKeyword('');
                        setKindFilter('all');
                      }}>
                        清除篩選
                      </button>
                    ) : (
                      <div className="mt-1 flex flex-wrap justify-center gap-2 print:hidden">
                        <button type="button" onClick={openNew} className="ops-btn-primary">
                          <Plus size={16} aria-hidden="true" />新增行程
                        </button>
                        <button type="button" onClick={openCopy} className="ops-btn-sec">
                          <Copy size={15} aria-hidden="true" />從其他日期複製
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  sections.map(({ sec, list }) => (
                    <section key={sec} className="ops-section">
                      <h2 className="ops-sec-head is-sticky">
                        <PeriodLabel section={sec} />
                        <span className="ops-sec-head-count"><NumberFlow value={list.length} /> 筆</span>
                      </h2>
                      {list.map((it, idx) => {
                        const postTag = approvalView.itemTags[it.id];
                        const isHighlighted = isItemHighlightedOnWeb(it, docForExport, postTag);
                        return (
                          <UnifiedCard
                            key={it.id}
                            enterIndex={idx}
                            item={it}
                            includePhone={includePhone}
                            expanded={expandedIds.has(it.id)}
                            onToggleExpand={() => toggleExpand(it.id)}
                            selectMode={deleteSelectMode}
                            selected={selectedDeleteIds.has(it.id)}
                            onToggleSelect={() => toggleDeleteSelect(it.id)}
                            postApprovalTag={postTag}
                            postApprovalChangeNote={approvalView.itemChangeNotes[it.id]}
                            highlighted={isHighlighted}
                            activeChange={it.lastChange}
                            onRestoreCancelled={handleRestoreCancelled}
                            onEdit={(x) => {
                              setEditorTitle(kindOf(x) === 'meeting' ? '編輯會議' : '編輯行程');
                              setEditing(x);
                            }}
                            onMoveOrExtend={(x) => setMoveExtendTarget(x)}
                            onDelete={handleDelete}
                            onSaveFavorite={handleSaveFavorite}
                          />
                        );
                      })}
                    </section>
                  ))
                )}
              </section>

              {/* 留職編組：折疊於日表下方，隨時可貼上／編輯／複製／回復 */}
              <RosterPanel doc={docForExport} onSave={saveDailyScheduleDoc} />
            </>
          )}
        </div>
      </div>

      {/* Bottom Thumb Dock (Mobile sticky; Desktop compact bar) */}
      {!pending && !deleteSelectMode && (
        <div className="ops-dock print:hidden" role="toolbar" aria-label="工管表主要操作">
          {week ? (
            <>
              <span className="ops-dock-status">點任一行程返回日表並展開</span>
              <button type="button" className="ops-dock-btn grow" onClick={() => setWeek(false)}>
                返回日表
              </button>
              <button type="button" className="ops-dock-btn add-cta" onClick={() => setSheet('add')}>
                <Plus size={15} strokeWidth={2.6} aria-hidden="true" />
                新增
              </button>
            </>
          ) : (
            <>
              <span className="ops-dock-status">
                {approvalView.state === 'renew'
                  ? `核定後有異動（${renewSummaryParts.join('、') || '順序異動'}）`
                  : approvalView.state === 'approved'
                    ? '當下版本已核定'
                    : '待核定草稿'}
              </span>
              {approvalView.state !== 'approved' && (
                <button
                  type="button"
                  className="ops-dock-btn"
                  disabled={!dailyDoc || dailyDoc.date !== selectedDate}
                  onClick={handleRequestApprove}
                >
                  {approvalView.state === 'renew' ? '重核' : '核定'}
                </button>
              )}
              <button
                type="button"
                className="ops-dock-btn line-cta grow"
                disabled={!dailyDoc || dailyDoc.date !== selectedDate}
                onClick={handleCopyAll}
              >
                <Copy size={14} strokeWidth={2.2} aria-hidden="true" />
                {copiedAll ? '已複製' : '複製 LINE'}
              </button>
              <button
                type="button"
                className="ops-dock-btn"
                aria-label="更多操作"
                onClick={() => setSheet('more')}
              >
                <SlidersHorizontal size={14} aria-hidden="true" />
                更多
              </button>
              <button type="button" className="ops-dock-btn add-cta" onClick={() => setSheet('add')}>
                <Plus size={15} strokeWidth={2.6} aria-hidden="true" />
                新增
              </button>
            </>
          )}
        </div>
      )}

      {/* Drag Reorder Save Bar */}
      {pending ? (
        <div
          role="region"
          aria-label="拖曳調整存檔"
          className="fixed inset-x-3 bottom-[1rem] z-30 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-2 rounded-2xl bg-amber-300 p-2.5 pl-4 text-amber-950 shadow-elevated md:bottom-6 print:hidden"
        >
          <span className="text-sm font-extrabold">順序已調整（{pending.moved.length} 筆）尚未存檔</span>
          <span className="flex gap-2">
            <button
              type="button"
              onClick={() => setPending(null)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-white/75 px-3 text-sm font-bold"
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              復原
            </button>
            <button
              type="button"
              onClick={handleSaveOrder}
              disabled={savingOrder}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-extrabold text-white disabled:opacity-60"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {savingOrder ? '存檔中…' : '存檔'}
            </button>
          </span>
        </div>
      ) : null}

      {/* Unified Bottom Sheet Dialogs */}
      <ModalDialog
        open={Boolean(sheet)}
        onClose={() => setSheet(null)}
        maxWidthClass="ops-sheet w-full max-w-lg"
        title={
          sheet === 'search'
            ? '跨日搜尋行程'
            : sheet === 'pick'
              ? '套用常用行程'
              : sheet === 'line'
                ? 'LINE 全文預覽與輸出'
                : sheet === 'history'
                  ? '核定詳情與異動歷程'
                  : sheet === 'more'
                    ? '更多操作'
                    : '新增'
        }
      >
        {sheet === 'search' && <ScheduleRange date={selectedDate} search onJump={jump} />}

        {sheet === 'add' && (
          <div className="ops-menu">
            <button type="button" onClick={() => { setSheet(null); openNew(); }}>
              新增行程<small>預設 {selectedDate}（表單內可改日期）</small>
            </button>
            <button type="button" onClick={openCopy}>
              從其他日期複製<small>複製到 {selectedDate}（支援前 30 天與任意日期）</small>
            </button>
            <button type="button" onClick={() => setSheet('pick')}>
              套用常用行程<small>帶入表單後可修改</small>
            </button>
            <button
              type="button"
              onClick={() => {
                setSheet(null);
                setTemplateOnly(true);
                setEditorTitle('新增常用行程');
                setEditing(createBlankUnifiedItem(selectedDate));
              }}
            >
              新增常用行程<small>只存為範本，不加入當日</small>
            </button>
          </div>
        )}

        {sheet === 'pick' && (
          <div className="ops-menu">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setSheet(null);
                  setEditorTitle('新增行程／會議');
                  setEditing(templateToScheduledItem(tpl, selectedDate, nextSortOrder(items), Date.now()));
                }}
              >
                {tpl.name}
                <small>{[tpl.item.startTime || '待定', tpl.item.endTime].filter(Boolean).join('－')}</small>
              </button>
            ))}
            {!templates.length && <p className="py-4 text-sm text-slate-500">尚無範本，請先新增常用行程。</p>}
          </div>
        )}

        {sheet === 'line' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 text-sm font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={includePhone}
                  onChange={(e) => setIncludePhone(e.target.checked)}
                  className="h-4 w-4 accent-emerald-700"
                />
                輸出包含承辦電話
              </label>
              <span className="font-mono text-xs text-slate-500">共 {exportItems.length} 項</span>
            </div>
            {pending && (
              <p className="rounded-lg bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950">
                拖曳調整尚未存檔，目前預覽的是存檔前的順序。
              </p>
            )}
            <pre className="max-h-80 overflow-y-auto overscroll-contain whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3.5 font-sans text-sm leading-relaxed text-slate-900">
              {fullText}
            </pre>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  void handleCopyAll();
                  setSheet(null);
                }}
                className="col-span-2 inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#0b7a63] px-4 text-sm font-extrabold text-white hover:bg-[#086350]"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                一鍵複製 LINE 全文
              </button>
              <button
                type="button"
                onClick={handleShare}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800 hover:bg-slate-50"
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
                分享
              </button>
              <button
                type="button"
                onClick={() => {
                  setSheet(null);
                  window.setTimeout(() => window.print(), 120);
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800 hover:bg-slate-50"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                列印／PDF
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="col-span-2 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800 hover:bg-slate-50"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                下載文字檔（.txt）
              </button>
            </div>
          </div>
        )}

        {sheet === 'more' && (
          <div className="ops-menu">
            <button type="button" onClick={() => setSheet('line')}>
              LINE 全文預覽與輸出<small>含電話開關、分享、列印／PDF、下載文字檔</small>
            </button>
            <button type="button" onClick={openCopy}>
              從其他日期複製<small>預設前一日，可選前 30 天或任意日期</small>
            </button>
            <button type="button" onClick={() => { setSheet(null); setPasteOpen(true); }}>
              貼上整理好的訊息<small>自動解析會議與行程文字並排入當日</small>
            </button>
            <button type="button" onClick={() => { setSheet(null); openBatchFavorites(); }}>
              從常用行程多選上表<small>批次勾選常用範本排入本日</small>
            </button>
            <button
              type="button"
              disabled={Boolean(pending) || isFilteredView || deleteSelectMode || displayItems.length === 0}
              onClick={() => {
                setSheet(null);
                setReorder((v) => !v);
              }}
            >
              {reorder ? '結束調整順序' : '調整行程順序'}<small>拖曳把手或使用上下微調與跨時段移動</small>
            </button>
            {(activeItems.length > 0 || deleteSelectMode) && (
              <button
                type="button"
                onClick={() => {
                  setSheet(null);
                  toggleDeleteMode();
                }}
              >
                {deleteSelectMode ? '結束刪除模式' : '刪除行程／多選刪除'}<small>含二次確認與刪除後回復功能</small>
              </button>
            )}
            {displayItems.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSheet(null);
                  toggleExpandAll();
                }}
              >
                {allExpanded ? '全部收合' : '全部展開'}<small>快速檢視或收折當日全部行程詳情</small>
              </button>
            )}
            <button type="button" onClick={() => setSheet('history')}>
              核定詳情與異動歷程<small>檢視歷次核定版本、移出紀錄與修改歷程</small>
            </button>
            <button type="button" disabled={Boolean(pending)} onClick={() => { setSheet(null); onNavigate('add'); }}>
              完整新增頁<small>開啟完整表單進行多欄位填報</small>
            </button>
            <button type="button" disabled={Boolean(pending)} onClick={() => { setSheet(null); onNavigate('favorites'); }}>
              管理常用行程<small>維護常用範本、人員、車輛與地點庫</small>
            </button>
          </div>
        )}

        {sheet === 'history' && (
          <div className="space-y-3 text-sm text-slate-900">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              {approvalView.state === 'approved' && approvalView.approval ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-700 px-2.5 py-0.5 text-xs font-extrabold text-white">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      已核定（第 {approvalView.approval.version} 版）
                    </span>
                    <span className="text-xs font-bold text-slate-700">
                      審核人：{approvalView.approval.approvedByName}（
                      {dayjs(approvalView.approval.approvedAt).format('YYYY/MM/DD HH:mm')}｜共 {approvalView.approval.itemCount} 項）
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">
                    一般人仍可免登入增修刪除；一旦異動會切換為【RENEW】並反白標示。
                  </p>
                </>
              ) : approvalView.state === 'renew' && approvalView.approval ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-extrabold text-amber-300">
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      RENEW 核定後異動
                    </span>
                    <span className="text-xs font-bold text-slate-700">
                      {renewSummaryParts.join('、') || '順序異動'}（原審核人：{approvalView.approval.approvedByName}｜第 {approvalView.approval.version} 版）
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSheet(null);
                      handleRequestApprove();
                    }}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-extrabold text-amber-300"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    重新核定並消除 RENEW
                  </button>
                </>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="inline-flex items-center rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-extrabold text-slate-800">
                      尚未核定
                    </span>
                    <p className="mt-1 text-xs text-slate-600">目前共 {activeItems.length} 項，審核人可輸入密碼執行核定。</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSheet(null);
                      handleRequestApprove();
                    }}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0b7a63] px-4 text-xs font-extrabold text-white"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    已核定
                  </button>
                </div>
              )}

              {authCtx.authenticated && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-xs">
                  <span className="font-bold text-slate-700">
                    已登入審核身分{authCtx.approverName ? `（${authCtx.approverName}）` : ''}
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSheet(null);
                        setApproverModalMode('change_password');
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 font-bold text-slate-700"
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      修改密碼
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSignOutApprover()}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 font-bold text-slate-700"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      登出
                    </button>
                  </div>
                </div>
              )}
            </div>

            {hasAnyHistory ? (
              <div className="space-y-3">
                {approvalHistoryList.length > 0 && (
                  <div>
                    <h2 className="mb-1 text-xs font-extrabold text-slate-700">歷次整日核定紀錄</h2>
                    <ul className="space-y-1.5 text-xs">
                      {approvalHistoryList.map((h) => (
                        <li key={`ap-v${h.version}-${h.approvedAt}`} className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                          <div className="font-bold text-slate-900">
                            第 {h.version} 版｜{dayjs(h.approvedAt).format('MM/DD HH:mm')}｜{h.approvedByName}｜共 {h.itemCount} 項
                          </div>
                          {h.resolvedChangesSummary.length > 0 && (
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-600">
                              {h.resolvedChangesSummary.map((line, idx) => (
                                <li key={idx}>{line}</li>
                              ))}
                            </ul>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {allDepartureNotices.length > 0 && (
                  <div>
                    <h2 className="mb-1 text-xs font-extrabold text-slate-700">本日移出紀錄</h2>
                    <ul className="space-y-1 text-xs">
                      {allDepartureNotices.map((dep) => (
                        <li
                          key={dep.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-slate-700"
                        >
                          <span className="min-w-0 flex-1 break-words">
                            <span className="font-mono font-bold text-slate-900">{dayjs(dep.movedAt).format('MM/DD HH:mm')}</span>
                            {' — '}
                            <strong>{dep.timeLabel} {stripScheduleEmojis(dep.title).trim()}</strong>{' '}
                            <span className="inline-flex items-center gap-0.5 text-emerald-800">
                              <ArrowRight className="h-3 w-3" aria-hidden="true" />
                              移至 {dayjs(dep.toDate).format('YYYY/MM/DD（dd）')}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setSheet(null);
                              onChangeDate(dep.toDate);
                            }}
                            className="inline-flex min-h-[32px] shrink-0 items-center rounded-lg border border-slate-300 bg-white px-2.5 font-bold text-slate-800"
                          >
                            前往 {dayjs(dep.toDate).format('MM/DD')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {itemHistoricalChanges.length > 0 && (
                  <div>
                    <h2 className="mb-1 text-xs font-extrabold text-slate-700">項目修改歷程</h2>
                    <button
                      type="button"
                      onClick={() => setShowHistoryLog((v) => !v)}
                      aria-expanded={showHistoryLog}
                      className="mb-1.5 inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700"
                    >
                      {showHistoryLog ? '收合' : `展開全部 ${itemHistoricalChanges.length} 筆`}
                    </button>
                    {showHistoryLog && (
                      <ul className="max-h-56 space-y-1 overflow-y-auto text-xs">
                        {itemHistoricalChanges.map((entry) => (
                          <li key={entry.key} className="break-words rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-700">
                            <span className="font-mono font-bold text-slate-900">
                              {dayjs(entry.rec.at).format('MM/DD HH:mm')}
                            </span>
                            {' — '}
                            <strong>{entry.timeLabel} {entry.title}</strong>：{entry.rec.label}
                            {entry.rec.detail ? `（${entry.rec.detail}）` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-center text-xs text-slate-500">本日尚無核定或修改紀錄。</p>
            )}
          </div>
        )}
      </ModalDialog>

      {/* 彩帶發射點（看不見，固定在提示訊息位置） */}
      <span
        ref={rewardAnchor}
        aria-hidden="true"
        className="pointer-events-none fixed bottom-[6rem] left-1/2 z-50 h-px w-px md:bottom-12 print:hidden"
      />

      {/* 操作結果提示 */}
      {exportMsg && (
        <div
          role="status"
          className="ops-toast pointer-events-none fixed inset-x-3 bottom-[5.2rem] z-40 mx-auto max-w-md rounded-xl px-4 py-2.5 text-center text-sm font-bold shadow-elevated md:bottom-8 print:hidden"
        >
          {exportMsg}
        </div>
      )}

      <UnifiedEditorModal
        open={Boolean(editing)}
        initialItem={editing}
        dayItems={items}
        title={editorTitle}
        allowDatePick={!editingIsExisting && !templateOnly}
        defaultDate={selectedDate}
        templateOnly={templateOnly}
        submitLabel={templateOnly ? "儲存範本" : "💾 儲存（直接上表）"}
        onClose={() => { setEditing(null); setTemplateOnly(false); }}
        onOpenExtend={
          editingIsExisting && editing
            ? () => {
                const target = editing;
                setEditing(null);
                setMoveExtendTarget(target);
              }
            : undefined
        }
        onMoveToDate={
          editingIsExisting && editing
            ? async (targetDate) => {
                const wasApprovedItem = Boolean(
                  docForExport.approval && editing.id in docForExport.approval.itemFingerprints
                );
                const { notice } = await moveScheduleItemToDate({
                  sourceItem: editing,
                  targetDate,
                });
                setEditing(null);
                flash(
                  wasApprovedItem
                    ? `📅 已將「${notice.title}」移到 ${dayjs(targetDate).format('MM/DD')}（保留原時間 ${notice.timeLabel}，原核定日已保留【取消】反白標示）`
                    : `📅 已將「${notice.title}」移到 ${dayjs(targetDate).format('MM/DD')}（保留原時間 ${notice.timeLabel}，原日期已留移出提示）`
                );
              }
            : undefined
        }
        onSave={async (f) => {
          if (templateOnly) {
            upsertSavedItem(buildSavedTemplate(f));
            flash('已儲存常用行程，未加入當日');
            return;
          }
          const existing = items.find((it) => it.id === f.id);
          if (!existing) {
            const targetDate = f.date || selectedDate;
            const targetItems =
              targetDate === selectedDate ? items : await fetchDailyScheduleItems(targetDate);
            await upsertScheduleItem({ ...f, date: targetDate, sortOrder: nextSortOrder(targetItems) });
            setWeek(false);
            if (targetDate !== selectedDate) {
              applyDateChange(targetDate);
              flash(`✅ 已新增「${f.title}」至 ${dayjs(targetDate).format('YYYY/MM/DD（dd）')}`);
            } else {
              flash(`✅ 已新增「${f.title}」，已自動依時間排入工管表`);
            }
            return;
          }
          const diff = diffScheduleItems(existing, f);
          if (!diff.changed) {
            flash('ℹ️ 內容未變更，未標記異動');
            return;
          }
          const now = Date.now();
          const rec = buildEditChangeRecord(diff, now);
          await upsertScheduleItem({
            ...f,
            lastChange: rec,
            changeHistory: [rec, ...(existing.changeHistory || [])].slice(0, 30),
            updatedAt: now,
          });
          flash(`✅ 已更新「${f.title}」（${rec.label}）`);
        }}
      />

      {/* 審核人密碼登入／整日核定／修改密碼視窗 */}
      <ApproverAuthModal
        open={Boolean(approverModalMode)}
        mode={approverModalMode || 'login_and_approve'}
        selectedDate={selectedDate}
        liveItemCount={activeItems.length}
        isRenewState={approvalView.state === 'renew'}
        onClose={() => setApproverModalMode(null)}
        onApproveConfirmed={handleApproveConfirmed}
        onPasswordChanged={() => flash('🔑 審核密碼已更新成功')}
      />

      <PasteImportModal
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        defaultDate={selectedDate}
        existingItems={activeItems}
        onImported={({ count, dates }) => {
          if (dates.length && !dates.includes(selectedDate)) onChangeDate(dates[0]);
          flash(
            `📋 已匯入 ${count} 筆（${dates.map((d) => dayjs(d).format('MM/DD')).join('、')}），已依時間排入工管表`
          );
        }}
      />

      <CopyScheduleModal
        open={copyModalOpen}
        onClose={() => setCopyModalOpen(false)}
        defaultTargetDate={selectedDate}
        currentBoardDate={selectedDate}
        currentBoardActiveItems={activeItems}
        onCopied={({ sourceDate, targetDate, count }) => {
          setWeek(false);
          setSheet(null);
          if (targetDate !== selectedDate) {
            applyDateChange(targetDate);
          }
          flash(
            `📥 已從 ${dayjs(sourceDate).format('MM/DD')} 複製 ${count} 筆行程到 ${dayjs(targetDate).format('MM/DD')}（未覆蓋既有行程）`
          );
        }}
      />

      <MoveOrExtendModal
        open={Boolean(moveExtendTarget)}
        item={moveExtendTarget}
        sourceDayApproved={Boolean(
          moveExtendTarget && docForExport.approval && moveExtendTarget.id in docForExport.approval.itemFingerprints
        )}
        onClose={() => setMoveExtendTarget(null)}
        onMove={async (targetItem, targetDate) => {
          const wasApprovedItem = Boolean(
            docForExport.approval && targetItem.id in docForExport.approval.itemFingerprints
          );
          const { notice } = await moveScheduleItemToDate({
            sourceItem: targetItem,
            targetDate,
          });
          flash(
            wasApprovedItem
              ? `已將「${notice.title}」移轉至 ${dayjs(targetDate).format('MM/DD')}（原核定日已保留【取消】標示）`
              : `已將「${notice.title}」移轉至 ${dayjs(targetDate).format('MM/DD')}（原日已移除並留移出紀錄）`
          );
        }}
        onExtend={async (targetItem, targetDates, skipDuplicates) => {
          const res = await extendScheduleItemToDates({
            sourceItem: targetItem,
            targetDates,
            skipDuplicates,
          });
          const addedText = res.addedDates.length
            ? res.addedDates.length === 1
              ? dayjs(res.addedDates[0]).format('MM/DD')
              : `${dayjs(res.addedDates[0]).format('MM/DD')}～${dayjs(res.addedDates[res.addedDates.length - 1]).format('MM/DD')}（${res.addedDates.length} 天）`
            : '';
          if (res.addedDates.length === 0) {
            flash(`所選 ${res.skippedDates.length} 天皆已存在相同行程，未重複新增`);
          } else if (res.skippedDates.length > 0) {
            flash(`已延續至 ${addedText}（原日保留，已略過 ${res.skippedDates.length} 天重複）`);
          } else {
            flash(`已延續「${targetItem.title}」至 ${addedText}（原日保留）`);
          }
          return { addedDates: res.addedDates, skippedDates: res.skippedDates };
        }}
      />

      {/* 防誤刪：連續問 2 遍、逐筆確認要刪除的行程 */}
      <ModalDialog
        open={Boolean(deleteModal)}
        onClose={() => {
          if (!deletingItems) setDeleteModal(null);
        }}
        allowLightDismiss={false}
        title={
          deleteModal?.step === 2
            ? docForExport.approval
              ? '🚨 最終確認（第 2／2 次）：確定刪除此行程並標示【取消】？'
              : '🚨 最終確認（第 2／2 次）：確定永久刪除？'
            : '⚠️ 刪除行程確認（第 1／2 次）：請核對行程'
        }
        subtitle={
          deleteModal
            ? `${dayjs(selectedDate).format('YYYY/MM/DD（dd）')} 工管表｜共 ${deleteModal.items.length} 筆${
                deleteModal.step === 2
                  ? docForExport.approval
                    ? '｜原核定項目將保留【取消】反白標示'
                    : '｜刪除後可按上方回復刪除救回'
                  : ''
              }`
            : undefined
        }
        maxWidthClass="w-full max-w-lg"
        footer={
          deleteModal?.step === 1 ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setDeleteModal(null)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-100"
              >
                取消（保留行程）
              </button>
              <button
                type="button"
                onClick={() => setDeleteModal((prev) => (prev ? { ...prev, step: 2 } : null))}
                className="min-h-[44px] rounded-xl bg-amber-500 px-4 text-sm font-extrabold text-slate-950 hover:bg-amber-400"
              >
                下一步：已核對行程無誤（1/2）
              </button>
            </div>
          ) : deleteModal?.step === 2 ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* 第 2 步將刪除鈕移到左側、安全取消鈕放在右側，避免連點同一位置誤刪 */}
              <button
                type="button"
                disabled={deletingItems}
                onClick={() => void executeConfirmedDelete()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-red-600 px-4 text-sm font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {deletingItems ? '處理中…' : `最終確認刪除（${deleteModal.items.length} 筆）`}
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={deletingItems}
                  onClick={() => setDeleteModal((prev) => (prev ? { ...prev, step: 1 } : null))}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  上一步重看
                </button>
                <button
                  ref={step2CancelBtnRef}
                  type="button"
                  disabled={deletingItems}
                  onClick={() => setDeleteModal(null)}
                  className="min-h-[44px] rounded-xl bg-slate-900 px-4 text-sm font-extrabold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  取消（不刪除）
                </button>
              </div>
            </div>
          ) : null
        }
      >
        {deleteModal && (
          <div className="space-y-3">
            {deleteModal.step === 1 ? (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-bold text-amber-950">
                第 1／2 次確認：為避免誤刪，系統會連續詢問 2 次。請先仔細核對以下即將從「
                {dayjs(selectedDate).format('MM/DD(dd)')} 工管表」移除的 <strong>{deleteModal.items.length}</strong> 筆行程：
                {docForExport.approval && (
                  <p className="mt-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-extrabold text-amber-300">
                    💡 本日已核定：原核定項目刪除後不會直接消失，會在網頁與 LINE 保留一筆反白【取消】標示（整日顯示【RENEW】），讓大家清楚知道哪一筆被取消。
                  </p>
                )}
              </div>
            ) : (
              <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-sm font-extrabold text-red-950">
                🚨 第 2／2 次最終確認：確定要刪除以下 <strong>{deleteModal.items.length}</strong> 筆行程嗎？
                {docForExport.approval
                  ? '（確認後原核定項目將轉為【取消】反白保留於工管表與 LINE，亦可隨時點「恢復此行程」或「↩ 回復刪除」復原）'
                  : '（刪除後若發現誤刪，仍可在畫面上方按「↩ 回復刪除」救回）'}
              </div>
            )}

            <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {deleteModal.items.map((it) => {
                const u = toUnified(it);
                const meta = KIND_META[u.kind];
                const loc = stripScheduleEmojis(
                  formatLocationsSmart(u.locations, it.routeMode === 'route' ? ' → ' : '、')
                ).trim();
                const cleanTitleRaw = stripScheduleEmojis(it.title || '').trim();
                const cleanTitle =
                  stripDuplicateLeadingTime(cleanTitleRaw, it.startTime, u.endTime) || cleanTitleRaw || '（未填名稱）';
                const badges = roleBadgesOf(it);
                return (
                  <li
                    key={it.id}
                    className={`rounded-xl border p-2.5 text-sm ${
                      deleteModal.step === 2 ? 'border-red-200 bg-red-50/40' : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-xs font-extrabold text-white">
                        {u.timeLabel}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ring-1 ${meta.badge}`}>
                        {meta.label}
                      </span>
                      <strong className="text-slate-900">
                        {cleanTitle}
                        {badges.map((b) => (
                          <em key={b.tier} className={`ops-role-badge ${b.cls}`}>
                            {b.label}
                          </em>
                        ))}
                      </strong>
                    </div>
                    {(loc || u.convenorName) && (
                      <p className="mt-1 text-xs text-slate-600">
                        {[loc ? `地點：${loc}` : '', u.convenorName ? `承辦：${stripScheduleEmojis(u.convenorName).trim()}` : '']
                          .filter(Boolean)
                          .join('｜')}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(confirmDialog)}
        onClose={() => setConfirmDialog(null)}
        title={confirmDialog?.title || '請確認'}
        maxWidthClass="w-full max-w-md"
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDialog(null)}
              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="button"
              onClick={async () => {
                const action = confirmDialog?.onConfirm;
                setConfirmDialog(null);
                if (action) await action();
              }}
              className="min-h-[44px] rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white hover:bg-emerald-700"
            >
              {confirmDialog?.confirmLabel || '確認'}
            </button>
          </div>
        }
      >
        <p className="text-sm font-semibold leading-relaxed text-slate-800">{confirmDialog?.message}</p>
      </ModalDialog>

      {/* 列印專用頁尾 */}
      <div className="hidden print:block print:pt-2 print:text-xs print:text-slate-600">
        列印時間：{dayjs().format('YYYY/MM/DD HH:mm')}｜共 {exportItems.length} 項
      </div>
    </div>
  );
};

