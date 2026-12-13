import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  History,
  Plus,
  Printer,
  Save,
  Search,
  Share2,
  Star,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { ModalDialog } from '../components/ModalDialog';
import { PasteImportModal } from '../components/PasteImportModal';
import { ReorderList, type ReorderToken } from '../components/ReorderList';
import { RosterPanel } from '../components/RosterPanel';
import { UnifiedCard } from '../components/UnifiedCard';
import { buildSavedTemplate, UnifiedEditorModal } from '../components/UnifiedEditor';
import { createDefaultScheduleDoc } from '../data/defaultSeeds';
import { upsertSavedItem } from '../services/personalDictService';
import {
  batchSaveDayItems,
  saveDailyScheduleDoc,
  subscribeDailySchedule,
  subscribeDateRangeSummaries,
  upsertScheduleItem,
  type DaySummaryBadge,
} from '../services/storageService';
import type { DailyScheduleDoc, ScheduleItem } from '../types/schedule';
import { copyText, downloadText, shareText } from '../utils/clipboard';
import { setFavTargetDate, type FavReturn } from '../utils/favBridge';
import { formatDailyScheduleToLine, formatLocationsSmart, stripDuplicateLeadingTime } from '../utils/lineFormatter';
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
  KIND_META,
  kindOf,
  newItemId,
  nextSortOrder,
  sectionOf,
  SECTION_META,
  SECTION_ORDER,
  sortByTime,
  toUnified,
  type DaySection,
} from '../utils/unified';

dayjs.locale('zh-tw');

type KindFilter = 'all' | 'meeting' | 'task';

type SlotTime = { startTime: string; isTBD: boolean };

/** 拖曳後、尚未存檔的順序與新時間 */
interface PendingOrder {
  tokens: ReorderToken[];
  times: Record<string, SlotTime>;
  moved: string[];
}

interface BoardPageProps {
  selectedDate: string;
  onChangeDate: (d: string) => void;
  onOpenFavorites: (where: FavReturn) => void;
}

const isHHMM = (t: string) => /^\d{4}$/.test(t);

export const BoardPage: React.FC<BoardPageProps> = ({ selectedDate, onChangeDate: rawChangeDate, onOpenFavorites }) => {
  const todayStr = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const [dailyDoc, setDailyDoc] = useState<DailyScheduleDoc | null>(null);
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [summaries, setSummaries] = useState<Record<string, DaySummaryBadge>>({});
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [includePhone, setIncludePhone] = useState(false);
  const [exportMsg, setExportMsg] = useState('');
  const [editing, setEditing] = useState<ScheduleItem | null>(null);
  const [editorTitle, setEditorTitle] = useState('');
  const [showLinePreview, setShowLinePreview] = useState(false);
  const [pending, setPending] = useState<PendingOrder | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [deleteSelectMode, setDeleteSelectMode] = useState(false);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<Set<string>>(() => new Set());
  const [deleteModal, setDeleteModal] = useState<{ items: ScheduleItem[]; step: 1 | 2 } | null>(null);
  const [deletingItems, setDeletingItems] = useState(false);
  const [undoBatches, setUndoBatches] = useState<DeletedScheduleBatch[]>(() => getDeletedScheduleBatches());
  const [restoringUndo, setRestoringUndo] = useState(false);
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
    setExpandedIds(new Set());
    setDeleteSelectMode(false);
    setSelectedDeleteIds(new Set());
    setDeleteModal(null);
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
      strip.scrollTo({ left: 0, behavior: 'smooth' });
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

  /** 不設審核：所有未被退回且啟用的項目都直接上表，並依時間自動排序 */
  const activeItems = useMemo(
    () => sortByTime(items.filter((it) => it.isEnabled && it.reviewStatus !== 'rejected')),
    [items]
  );

  const meetingCount = activeItems.filter((it) => kindOf(it) === 'meeting').length;

  const visibleItems = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return activeItems.filter((it) => {
      if (kindFilter !== 'all' && kindOf(it) !== kindFilter) return false;
      if (!kw) return true;
      const u = toUnified(it);
      const hay = [
        it.title,
        u.timeLabel,
        u.locations.join(' '),
        u.host,
        u.convenorName,
        u.attendees.join(' '),
        u.carryItems.join(' '),
        ...u.vehicles.map((v) => `${v.plate} ${v.commander} ${v.driver}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(kw);
    });
  }, [activeItems, kindFilter, keyword]);

  // 依時間分段
  const sections = useMemo(() => {
    return (['morning', 'afternoon', 'evening', 'tbd'] as DaySection[])
      .map((sec) => ({
        sec,
        list: visibleItems.filter((it) => sectionOf(it) === sec),
      }))
      .filter((s) => s.list.length > 0);
  }, [visibleItems]);

  const docForExport = dailyDoc || createDefaultScheduleDoc(selectedDate, 'open');
  const exportItems = kindFilter === 'all' && !keyword.trim() ? activeItems : visibleItems;
  const fullText = useMemo(
    () => formatDailyScheduleToLine(docForExport, exportItems, { includePhone, compact: false }),
    [docForExport, exportItems, includePhone]
  );

  const flash = (msg: string) => {
    setExportMsg(msg);
    window.setTimeout(() => setExportMsg(''), 2600);
  };

  const handleCopyAll = async () => {
    flash((await copyText(fullText)) ? `✅ 已複製 ${exportItems.length} 項工管表，可直接貼到 LINE` : '❌ 複製失敗，請長按下方預覽文字手動複製');
  };
  const handleShare = async () => {
    const r = await shareText(`${dayjs(selectedDate).format('MM/DD')} 工管表`, fullText);
    if (r === 'copied') flash('此裝置不支援分享，已改為複製到剪貼簿');
  };
  const handleDownload = () => {
    downloadText(`工管表_${selectedDate}.txt`, fullText);
    flash('📄 已下載文字檔');
  };

  // ───────── 拖曳調整先後／時段 ─────────
  const dragEnabled = !deleteSelectMode && kindFilter === 'all' && !keyword.trim() && activeItems.length > 0;
  const itemById = useMemo(() => new Map(activeItems.map((it) => [it.id, it])), [activeItems]);

  const baseTokens = useMemo<ReorderToken[]>(() => {
    const arr: ReorderToken[] = [];
    SECTION_ORDER.forEach((sec) => {
      arr.push({ kind: 'anchor', sec });
      activeItems.filter((it) => sectionOf(it) === sec).forEach((it) => arr.push({ kind: 'item', id: it.id }));
    });
    return arr;
  }, [activeItems]);

  /** 拖曳中的順序：以 pending 為主，並同步別人剛新增／刪除的項目 */
  const tokens = useMemo<ReorderToken[]>(() => {
    if (!pending) return baseTokens;
    const arr = pending.tokens.filter((t) => t.kind === 'anchor' || itemById.has(t.id));
    const present = new Set(arr.flatMap((t) => (t.kind === 'item' ? [t.id] : [])));
    activeItems.forEach((it) => {
      if (present.has(it.id)) return;
      const sec = sectionOf(it);
      const nextAnchor = arr.findIndex(
        (t) => t.kind === 'anchor' && SECTION_ORDER.indexOf(t.sec) > SECTION_ORDER.indexOf(sec)
      );
      arr.splice(nextAnchor === -1 ? arr.length : nextAnchor, 0, { kind: 'item', id: it.id });
    });
    return arr;
  }, [pending, baseTokens, itemById, activeItems]);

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
    if (prev && prevId && isHHMM(prev.startTime)) {
      const end = computeEndTime(prev.startTime, durOf(prevId));
      if (end && end <= hi && end <= meta.max) return { startTime: end, isTBD: false };
      return { startTime: prev.startTime, isTBD: false };
    }
    if (next && isHHMM(next.startTime)) return { startTime: next.startTime, isTBD: false };
    return { startTime: meta.defaultStart, isTBD: false };
  };

  const handleMove = (id: string, insertIndex: number): string => {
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
    const time = suggestTime(sec, id, prevId, nextId);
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

  const allExpanded = activeItems.length > 0 && activeItems.every((it) => expandedIds.has(it.id));
  const toggleExpandAll = () => {
    if (allExpanded) setExpandedIds(new Set());
    else setExpandedIds(new Set(activeItems.map((it) => it.id)));
  };

  const updatePendingTime = (id: string, next: SlotTime) =>
    setPending((p) => (p ? { ...p, times: { ...p.times, [id]: next } } : p));

  const handleSaveOrder = async () => {
    if (!pending) return;
    setSavingOrder(true);
    try {
      const order = tokens.flatMap((t) => (t.kind === 'item' ? [t.id] : []));
      const now = Date.now();
      const changed: ScheduleItem[] = [];
      order.forEach((id, i) => {
        const it = itemById.get(id);
        if (!it) return;
        const sortOrder = (i + 1) * 10;
        const moved = pending.moved.includes(id);
        if (!moved && it.sortOrder === sortOrder) return;
        let next: ScheduleItem = { ...it, sortOrder, updatedAt: now };
        if (moved) {
          const t = pending.times[id] || slotOf(id);
          const dur = toUnified(it).durationMinutes;
          const timed = !t.isTBD && isHHMM(t.startTime);
          next = {
            ...next,
            startTime: timed ? t.startTime : '',
            isTBD: !timed,
            endTime: timed ? computeEndTime(t.startTime, dur) : '',
            durationMinutes: dur ?? undefined,
            diagnosticWarnings: timed ? clearTimeConfirmWarnings(it.diagnosticWarnings) : it.diagnosticWarnings || [],
          };
        }
        changed.push(next);
      });
      if (changed.length) await batchSaveDayItems(selectedDate, changed);
      setPending(null);
      flash(`✅ 已存檔 ${pending.moved.length} 筆調整，網頁與 LINE／簡訊輸出順序已同步`);
    } catch {
      flash('❌ 存檔失敗，請檢查網路後再按一次存檔');
    } finally {
      setSavingOrder(false);
    }
  };

  const openNew = () => {
    setEditorTitle(`➕ 新增 ${dayjs(selectedDate).format('MM/DD(dd)')} 行程／會議`);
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

  // ───────── 刪除行程／多選刪除＋防誤刪連續 2 次確認行程 ─────────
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

  const selectedItemsForDelete = useMemo(
    () => activeItems.filter((it) => selectedDeleteIds.has(it.id)),
    [activeItems, selectedDeleteIds]
  );

  const visibleSelectedCount = useMemo(
    () => visibleItems.filter((it) => selectedDeleteIds.has(it.id)).length,
    [visibleItems, selectedDeleteIds]
  );
  const allVisibleSelected = visibleItems.length > 0 && visibleSelectedCount === visibleItems.length;

  useEffect(() => {
    const el = selectAllDeleteRef.current;
    if (!el) return;
    el.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < visibleItems.length;
  }, [visibleSelectedCount, visibleItems.length, deleteSelectMode]);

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
        visibleItems.forEach((it) => next.delete(it.id));
      } else {
        visibleItems.forEach((it) => next.add(it.id));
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

  const executeConfirmedDelete = async () => {
    if (!deleteModal || deleteModal.items.length === 0 || deletingItems) return;
    const targets = deleteModal.items;
    const ids = targets.map((it) => it.id);
    const idSet = new Set(ids);
    setDeletingItems(true);
    try {
      await batchSaveDayItems(selectedDate, [], ids);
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
      flash(
        targets.length === 1
          ? `🗑 已刪除「${firstClean}」（誤刪可點上方「回復刪除」復原）`
          : `🗑 已批次刪除 ${targets.length} 筆行程（誤刪可點上方「回復刪除」復原）`
      );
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

  const handleCopyPrevDay = async () => {
    const prev = dayjs(selectedDate).subtract(1, 'day').format('YYYY-MM-DD');
    const prevItems = await new Promise<ScheduleItem[]>((resolve) => {
      let unsub: (() => void) | null = null;
      let done = false;
      unsub = subscribeDailySchedule(prev, (_d, list) => {
        if (done) return;
        done = true;
        window.setTimeout(() => {
          unsub?.();
          resolve(list);
        }, 0);
      });
    });
    const src = prevItems.filter((it) => it.isEnabled && it.reviewStatus !== 'rejected');
    const existingKeys = new Set(activeItems.map((it) => `${it.startTime}|${it.title}`));
    const toAdd = src
      .filter((it) => !existingKeys.has(`${it.startTime}|${it.title}`))
      .map((it) => ({
        ...JSON.parse(JSON.stringify(it)),
        id: newItemId(),
        date: selectedDate,
        reviewStatus: 'approved' as const,
        source: 'inherited' as const,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }));
    if (toAdd.length === 0) {
      flash('前一天沒有可複製的新行程');
      return;
    }
    setConfirmDialog({
      title: '複製前一天行程',
      message: `確定要把前一天（${dayjs(prev).format('MM/DD')}）的 ${toAdd.length} 項行程複製到本日嗎？`,
      confirmLabel: `確認複製 ${toAdd.length} 項`,
      onConfirm: async () => {
        await batchSaveDayItems(selectedDate, toAdd);
        flash(`📥 已複製 ${toAdd.length} 項行程`);
      },
    });
  };

  const filterBtns: { id: KindFilter; label: string }[] = [
    { id: 'all', label: `全部 ${activeItems.length}` },
    { id: 'meeting', label: `📌 會議 ${meetingCount}` },
    { id: 'task', label: `📋 行程 ${activeItems.length - meetingCount}` },
  ];

  const latestUndo = undoBatches[0] || null;

  return (
    <div className="space-y-3 pb-28 md:pb-10">
      {/* 日期列 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-card print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-start gap-2.5 sm:gap-4">
          <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">
            {dayjs(selectedDate).format('YYYY/MM/DD（dd）')} 工管表
          </h1>
          <div className="flex items-center gap-2 print:hidden">
            {selectedDate !== todayStr && (
              <button
                type="button"
                onClick={() => onChangeDate(todayStr)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-slate-50 px-3 text-sm font-bold text-slate-700 hover:bg-slate-100"
              >
                回今日
              </button>
            )}
            <div className="relative flex items-center">
              <label htmlFor="board-date" className="visually-hidden">
                選擇日期
              </label>
              <Calendar className="pointer-events-none absolute left-3 h-4 w-4 text-slate-500" aria-hidden="true" />
              <input
                id="board-date"
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && onChangeDate(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-400 bg-white pl-9 pr-2 font-mono text-base font-bold"
              />
            </div>
          </div>
        </div>
        <div
          ref={dateStripRef}
          role="region"
          aria-label="快速切換日期"
          tabIndex={0}
          className="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto overscroll-x-contain pb-1 print:hidden"
        >
          {stripDates.map((d) => {
            const sel = d === selectedDate;
            const isToday = d === todayStr;
            return (
              <button
                key={d}
                type="button"
                data-date={d}
                onClick={() => onChangeDate(d)}
                aria-current={sel ? 'date' : undefined}
                className={`flex min-h-[56px] min-w-[64px] shrink-0 flex-col items-center justify-center rounded-xl border px-2 text-xs transition ${
                  sel
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : isToday
                      ? 'border-emerald-400 bg-emerald-50 text-emerald-950'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="opacity-80">{isToday ? '今日' : dayjs(d).format('dd')}</span>
                <span className="font-mono text-sm font-extrabold">{dayjs(d).format('MM/DD')}</span>
                <span className="text-[11px]">{summaries[d]?.totalApprovedCount ?? 0}+</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 一鍵輸出 */}
      <section
        aria-label="一鍵輸出"
        className="space-y-2.5 rounded-2xl bg-slate-900 p-3.5 text-white shadow-elevated print:hidden"
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <button
            type="button"
            onClick={handleCopyAll}
            className="col-span-2 inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-base font-extrabold text-slate-950 hover:bg-emerald-400 sm:col-span-1"
          >
            <Copy className="h-5 w-5" aria-hidden="true" />
            一鍵複製 LINE
          </button>
          <button
            type="button"
            onClick={handleShare}
            className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-slate-700 px-3 text-sm font-bold hover:bg-slate-600"
          >
            <Share2 className="h-4 w-4" aria-hidden="true" />
            分享（LINE／簡訊）
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-slate-700 px-3 text-sm font-bold hover:bg-slate-600"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            列印/PDF
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="col-span-2 inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-slate-700 px-3 text-sm font-bold hover:bg-slate-600 sm:col-span-1"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            下載文字檔
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 font-semibold">
            <input
              type="checkbox"
              checked={includePhone}
              onChange={(e) => setIncludePhone(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            輸出包含電話
          </label>
          <button
            type="button"
            onClick={() => setShowLinePreview((v) => !v)}
            aria-expanded={showLinePreview}
            className="inline-flex min-h-[40px] items-center gap-1 font-bold text-emerald-300"
          >
            {showLinePreview ? '收合' : '看'} LINE 全文
            {showLinePreview ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
        <p role="status" className="min-h-[1.25rem] text-sm font-bold text-emerald-300">
          {exportMsg}
        </p>
        {pending && (
          <p className="rounded-lg bg-amber-300 px-3 py-2 text-sm font-bold text-amber-950">
            ⚠️ 拖曳調整尚未存檔，輸出的仍是存檔前的順序；按下方「存檔」後網頁與 LINE／簡訊會同步。
          </p>
        )}
        {showLinePreview && (
          <pre className="max-h-96 overflow-y-auto overscroll-contain whitespace-pre-wrap rounded-xl bg-white p-3.5 font-sans text-sm leading-relaxed text-slate-900">
            {fullText}
          </pre>
        )}
      </section>

      {/* 篩選與操作列 */}
      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-card print:hidden">
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="類型篩選">
          {filterBtns.map((b) => (
            <button
              key={b.id}
              type="button"
              aria-pressed={kindFilter === b.id}
              onClick={() => setKindFilter(b.id)}
              className={`min-h-[44px] rounded-xl px-2 text-sm font-bold ${
                kindFilter === b.id ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
        <search>
          <div className="relative">
            <label htmlFor="board-search" className="visually-hidden">
              搜尋
            </label>
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="board-search"
              type="search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜尋人名、車號、地點…"
              autoCorrect="off"
              spellCheck={false}
              className="min-h-[44px] w-full rounded-xl border border-slate-400 bg-slate-50 pl-10 pr-3 text-base focus:bg-white"
            />
          </div>
        </search>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={openBatchFavorites}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border-2 border-amber-400 bg-amber-50 px-3 text-sm font-extrabold text-amber-950 hover:bg-amber-100"
          >
            <Star className="h-4 w-4 text-amber-600" aria-hidden="true" />
            從常用行程多選上表
          </button>
          <button
            type="button"
            onClick={() => setPasteOpen(true)}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-sky-400 bg-sky-50 px-3 text-sm font-extrabold text-sky-900 hover:bg-sky-100"
          >
            <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
            貼上別人整理好的會議／行程訊息
          </button>
        </div>
        {activeItems.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <p className="min-w-0 flex-1 text-xs text-slate-500">
              {deleteSelectMode
                ? '點選卡片左側勾選框或標題即可多選；刪除前會連續確認 2 次，刪後也可按「回復刪除」復原。'
                : dragEnabled
                  ? '按住左側 ⋮⋮ 拖曳可調順序或跨時段，也可點「展開」直接點選移到時段（按存檔生效）。'
                  : '篩選或搜尋中無法拖曳，請切回「全部」並清除搜尋。'}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={toggleExpandAll}
                aria-expanded={allExpanded}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
              >
                {allExpanded ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    全部收合
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    全部展開
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={toggleDeleteMode}
                aria-pressed={deleteSelectMode}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl border px-3 text-xs font-extrabold transition ${
                  deleteSelectMode
                    ? 'border-red-600 bg-red-600 text-white hover:bg-red-700'
                    : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {deleteSelectMode ? '結束刪除模式' : '刪除行程／多選刪除'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 置頂工具列：刪除後的回復列（迴車鍵／回復鍵）＋多選刪除列（共用單一 sticky 容器避免疊蓋） */}
      {(latestUndo || (deleteSelectMode && activeItems.length > 0)) && (
        <div className="sticky top-[3.6rem] z-20 space-y-2 print:hidden">
          {latestUndo && (
            <div
              role="region"
              aria-label="回復剛刪除行程"
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 text-amber-950 shadow-card"
            >
              <p className="min-w-0 flex-1 text-sm font-extrabold">
                ↩ 已刪除 {dayjs(latestUndo.date).format('MM/DD')} 工管表 {latestUndo.items.length} 筆行程（{latestUndo.label}）
                {undoBatches.length > 1 && (
                  <span className="ml-1 text-xs font-bold text-amber-800">（可連續回復 {undoBatches.length} 步）</span>
                )}
              </p>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={restoringUndo}
                  onClick={() => void handleUndoScheduleDelete()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-extrabold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Undo2 className="h-4 w-4" aria-hidden="true" />
                  {restoringUndo ? '回復中…' : `回復刪除（${latestUndo.items.length} 筆）`}
                </button>
                <button
                  type="button"
                  onClick={() => dismissDeletedScheduleBatch(latestUndo.id)}
                  aria-label="關閉回復提示"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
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
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-red-300 bg-red-50 p-2.5 shadow-card"
            >
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-extrabold text-red-950">
                <input
                  ref={selectAllDeleteRef}
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  disabled={visibleItems.length === 0}
                  className="h-5 w-5 cursor-pointer accent-red-600 disabled:cursor-not-allowed disabled:opacity-50"
                />
                <span>
                  {kindFilter !== 'all' || keyword.trim() ? '全選目前篩選行程' : '全選本日行程'}（已勾選{' '}
                  <strong className="text-red-700">{selectedItemsForDelete.length}</strong>／{activeItems.length} 筆）
                </span>
              </label>
              <button
                type="button"
                disabled={selectedItemsForDelete.length === 0}
                onClick={() => openDeleteConfirm(selectedItemsForDelete)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-red-600 px-4 text-sm font-extrabold text-white shadow-sm hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                刪除所選（{selectedItemsForDelete.length} 筆）
              </button>
            </div>
          )}
        </div>
      )}

      {/* 依時間自動排序、分段排版 */}
      <section aria-label="當日行程（依時間排序）" className="space-y-4">
        {dragEnabled ? (
          <ReorderList
            tokens={tokens}
            itemLabel={(id) => itemById.get(id)?.title || ''}
            onMove={handleMove}
            renderAnchor={(sec, { isDragging, isDropTarget, count }) => (
              <div className="space-y-1.5">
                <h2
                  className={`flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-sm font-extrabold transition ${
                    isDropTarget
                      ? 'bg-emerald-100 text-emerald-950 ring-2 ring-emerald-500'
                      : 'text-slate-700'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className={`rounded-lg px-2.5 py-0.5 text-white ${
                        isDropTarget ? 'bg-emerald-700' : 'bg-slate-800'
                      }`}
                    >
                      {SECTION_META[sec].label}
                    </span>
                    <span className={isDropTarget ? 'text-emerald-900' : 'text-slate-500'}>
                      {count > 0 ? `${count} 項` : '0 項'}
                    </span>
                  </span>
                  {isDropTarget && (
                    <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-extrabold text-white print:hidden">
                      放開移到這裡
                    </span>
                  )}
                </h2>
                {count === 0 && (
                  <div
                    className={`flex items-center justify-center rounded-xl border-2 border-dashed px-3 text-center text-xs font-bold transition print:hidden ${
                      isDropTarget
                        ? 'min-h-[64px] border-emerald-500 bg-emerald-50 text-emerald-900 ring-2 ring-emerald-200'
                        : isDragging
                          ? 'min-h-[56px] border-emerald-300 bg-emerald-50/40 text-emerald-700'
                          : 'min-h-[44px] border-slate-300 bg-slate-50/70 text-slate-400'
                    }`}
                  >
                    {isDropTarget
                      ? `放開即可移到「${SECTION_META[sec].label}」`
                      : isDragging
                        ? `拖曳到這裡放入「${SECTION_META[sec].label}」`
                        : '此時段目前無行程（可拖曳或點選「移到時段」放進來）'}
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
              return (
                <UnifiedCard
                  item={it}
                  includePhone={includePhone}
                  expanded={expandedIds.has(id)}
                  onToggleExpand={() => toggleExpand(id)}
                  handle={handle}
                  currentSection={curSec}
                  onMoveToSection={(sec) => handleMoveToSection(id, sec)}
                  onStepOrder={(dir) => handleStepOrder(id, dir)}
                  canMoveUp={tokenIdx > 1}
                  canMoveDown={tokenIdx < tokens.length - 1}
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
                    setEditorTitle('✏️ 編輯行程');
                    setEditing(x);
                  }}
                  onDelete={handleDelete}
                  onSaveFavorite={handleSaveFavorite}
                />
              );
            }}
          />
        ) : sections.length === 0 ? (
          <div className="space-y-3 rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center">
            <p className="text-base font-bold text-slate-600">
              {activeItems.length > 0 ? '沒有符合篩選條件的行程' : '這一天還沒有行程'}
            </p>
            {activeItems.length === 0 && (
              <div className="flex flex-wrap justify-center gap-2 print:hidden">
                <button
                  type="button"
                  onClick={handleCopyPrevDay}
                  className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  <History className="h-4 w-4" aria-hidden="true" />
                  把前一天的行程複製過來
                </button>
              </div>
            )}
          </div>
        ) : (
          sections.map(({ sec, list }) => (
            <div key={sec} className="space-y-2">
              <h2 className="sticky top-[3.6rem] z-10 flex items-center gap-2 bg-slate-50/95 py-1.5 text-sm font-extrabold text-slate-700 backdrop-blur print:static">
                <span className="rounded-lg bg-slate-800 px-2.5 py-0.5 text-white">{SECTION_META[sec].label}</span>
                <span className="text-slate-500">{list.length} 項</span>
              </h2>
              {list.map((it) => (
                <UnifiedCard
                  key={it.id}
                  item={it}
                  includePhone={includePhone}
                  expanded={expandedIds.has(it.id)}
                  onToggleExpand={() => toggleExpand(it.id)}
                  selectMode={deleteSelectMode}
                  selected={selectedDeleteIds.has(it.id)}
                  onToggleSelect={() => toggleDeleteSelect(it.id)}
                  onEdit={(x) => {
                    setEditorTitle('✏️ 編輯行程');
                    setEditing(x);
                  }}
                  onDelete={handleDelete}
                  onSaveFavorite={handleSaveFavorite}
                />
              ))}
            </div>
          ))
        )}
      </section>

      {sections.length > 0 && (
        <div className="flex justify-center print:hidden">
          <button
            type="button"
            onClick={handleCopyPrevDay}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-bold text-slate-600 hover:bg-slate-100"
          >
            <History className="h-4 w-4" aria-hidden="true" />
            把前一天的行程複製過來
          </button>
        </div>
      )}

      {/* 留職編組：貼上訊息 → 自動整理 → 一鍵複製／看全文 */}
      <RosterPanel doc={docForExport} onSave={saveDailyScheduleDoc} />

      {pending ? (
        /* 拖曳後的存檔列 */
        <div
          role="region"
          aria-label="拖曳調整存檔"
          className="fixed inset-x-3 bottom-[5.25rem] z-30 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-2 rounded-2xl bg-amber-300 p-2.5 pl-4 text-amber-950 shadow-elevated md:bottom-6 print:hidden"
        >
          <span className="text-sm font-extrabold">順序已調整（{pending.moved.length} 筆）尚未存檔</span>
          <span className="flex gap-2">
            <button
              type="button"
              onClick={() => setPending(null)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-white/70 px-3 text-sm font-bold"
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
      ) : !deleteSelectMode ? (
        /* 浮動新增鈕（多選刪除時隱藏，避免與刪除操作混淆） */
        <button
          type="button"
          onClick={openNew}
          className="fixed bottom-[5.25rem] right-4 z-20 inline-flex min-h-[56px] items-center gap-2 rounded-full bg-emerald-600 px-5 text-base font-extrabold text-white shadow-elevated hover:bg-emerald-700 md:bottom-6 print:hidden"
        >
          <Plus className="h-5 w-5" aria-hidden="true" />
          新增
        </button>
      ) : null}

      {/* 操作結果提示（捲到下方也看得到；語音由上方 status 播報） */}
      {exportMsg && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-3 bottom-[9.5rem] z-40 mx-auto max-w-md rounded-xl bg-slate-900/95 px-4 py-2.5 text-center text-sm font-bold text-white shadow-elevated md:bottom-24 print:hidden"
        >
          {exportMsg}
        </div>
      )}

      <UnifiedEditorModal
        open={Boolean(editing)}
        initialItem={editing}
        dayItems={items}
        title={editorTitle}
        submitLabel="💾 儲存（直接上表）"
        onClose={() => setEditing(null)}
        onSave={async (f) => {
          const isNew = !items.some((it) => it.id === f.id);
          await upsertScheduleItem(isNew ? { ...f, sortOrder: nextSortOrder(items) } : f);
          flash(`✅ 已儲存「${f.title}」，已自動依時間排入工管表`);
        }}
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

      {/* 防誤刪：連續問 2 遍、逐筆確認要刪除的行程 */}
      <ModalDialog
        open={Boolean(deleteModal)}
        onClose={() => {
          if (!deletingItems) setDeleteModal(null);
        }}
        allowLightDismiss={false}
        title={
          deleteModal?.step === 2
            ? '🚨 最終確認（第 2／2 次）：確定永久刪除？'
            : '⚠️ 刪除行程確認（第 1／2 次）：請核對行程'
        }
        subtitle={
          deleteModal
            ? `${dayjs(selectedDate).format('YYYY/MM/DD（dd）')} 工管表｜共 ${deleteModal.items.length} 筆${
                deleteModal.step === 2 ? '｜刪除後無法復原' : ''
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
              {/* 第 2 步將永久刪除鈕移到左側、安全取消鈕放在右側，避免連點同一位置誤刪 */}
              <button
                type="button"
                disabled={deletingItems}
                onClick={() => void executeConfirmedDelete()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-red-600 px-4 text-sm font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {deletingItems ? '刪除中…' : `最終確認刪除（${deleteModal.items.length} 筆）`}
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
              </div>
            ) : (
              <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-sm font-extrabold text-red-950">
                🚨 第 2／2 次最終確認：確定要刪除以下 <strong>{deleteModal.items.length}</strong> 筆行程嗎？（刪除後若發現誤刪，仍可在畫面上方按「↩ 回復刪除」救回）
              </div>
            )}

            <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {deleteModal.items.map((it) => {
                const u = toUnified(it);
                const meta = KIND_META[u.kind];
                const loc = formatLocationsSmart(u.locations, it.routeMode === 'route' ? ' ➡️ ' : '、');
                const cleanTitle = stripDuplicateLeadingTime(it.title, it.startTime, u.endTime) || it.title || '（未填名稱）';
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
                        {meta.icon} {meta.label}
                      </span>
                      <strong className="text-slate-900">{cleanTitle}</strong>
                    </div>
                    {(loc || u.convenorName) && (
                      <p className="mt-1 text-xs text-slate-600">
                        {[loc ? `📍${loc}` : '', u.convenorName ? `👤承辦：${u.convenorName}` : '']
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

