import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { GripVertical } from 'lucide-react';
import { SECTION_META, type DaySection } from '../utils/unified';

/**
 * 可拖曳排序清單（手機觸控／滑鼠／鍵盤皆可）
 * - 把手模式：左側「把手」一碰就能拖，卡片其他地方照常捲動與點按。
 * - 長按模式（longPress）：平常與一般日表外觀相同，按住行程約 0.4 秒即可拿起拖曳；滑動＝捲動、輕點＝展開。
 * - 拖曳中其他行程以位移讓出空位，並浮動顯示目標時段與新時間；放開時才真正移動一次。
 * - 時段標頭（上午／下午／晚上／待定）與空時段放置區皆為有效落點，跨時段拖曳不卡住、不回彈。
 * - 拖曳靠近畫面上下緣時自動捲動（拖曳期間暫停 smooth scroll 避免卡頓）。
 * - 鍵盤：在把手上按空白鍵拿起 → 上下鍵移動 → 空白鍵放下；Esc 取消。
 */

export type ReorderToken = { kind: 'anchor'; sec: DaySection } | { kind: 'item'; id: string };

export const tokenKey = (t: ReorderToken): string => (t.kind === 'anchor' ? `a:${t.sec}` : `i:${t.id}`);

export interface AnchorRenderState {
  isDragging: boolean;
  isDropTarget: boolean;
  count: number;
}

interface ReorderListProps {
  tokens: ReorderToken[];
  renderAnchor: (sec: DaySection, state: AnchorRenderState) => React.ReactNode;
  renderItem: (id: string, handle: React.ReactNode) => React.ReactNode;
  itemLabel: (id: string) => string;
  /** insertIndex：在「移除該筆之後」的陣列中要插入的位置；回傳要唸給螢幕閱讀器的訊息 */
  onMove: (id: string, insertIndex: number) => string;
  /** 長按整列即可拖曳（不顯示把手，外觀與一般日表一致） */
  longPress?: boolean;
  /** 是否允許長按拖曳該筆 */
  canDrag?: (id: string) => boolean;
  /** 拖曳中顯示的落點說明，例：上午 08:30 */
  dropHint?: (id: string, insertIndex: number) => string;
  /** 最小插入位置（預設 1：不能拖到第一個時段標頭之前） */
  minInsertIndex?: number;
}

/** 長按多久算拿起；期間手指移動超過容許值視為捲動 */
const LONG_PRESS_MS = 380;
const PRESS_SLOP = 10;

interface RowBox {
  token: ReorderToken;
  el: HTMLLIElement;
  /** 拿起當下、未位移前的文件座標 */
  top: number;
  bottom: number;
}

interface PressState {
  id: string;
  pointerId: number;
  pointerType: string;
  x: number;
  y: number;
  timer: number;
  listeners: AbortController;
}

interface DragState {
  id: string;
  pointerId: number;
  handleEl: HTMLButtonElement | null;
  startY: number;
  startScroll: number;
  lastY: number;
  drop: number | null;
  dropSec: DaySection | null;
  origIndex: number;
  raf: number;
  lastTs: number;
  /** 起手位置：往上／下緣移動後才開始自動捲動 */
  originY: number;
  /** 拿起前該列的文件座標，用來抵銷空時段出現造成的位移 */
  liftDocTop: number;
  rows: RowBox[] | null;
  self: RowBox | null;
  step: number;
  slotDocTop: number;
  listeners: AbortController;
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const getScroller = (): HTMLElement =>
  (document.scrollingElement as HTMLElement | null) || document.documentElement;

export const ReorderList: React.FC<ReorderListProps> = ({
  tokens,
  renderAnchor,
  renderItem,
  itemLabel,
  onMove,
  longPress = false,
  canDrag,
  dropHint,
  minInsertIndex = 1,
}) => {
  const hintId = useId();
  const listRef = useRef<HTMLOListElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const markerLabelRef = useRef<HTMLSpanElement>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const handleRefs = useRef(new Map<string, HTMLButtonElement>());
  const tokensRef = useRef(tokens);
  tokensRef.current = tokens;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  const dragRef = useRef<DragState | null>(null);
  const flipRef = useRef<{ id: string; top: number; slotTop: number } | null>(null);
  const dropHintRef = useRef(dropHint);
  dropHintRef.current = dropHint;
  const pressRef = useRef<PressState | null>(null);
  const suppressClickRef = useRef(false);
  const refocusRef = useRef<string | null>(null);
  const movingRef = useRef(false);
  const kbOrigRef = useRef<number>(0);

  const [liftedId, setLiftedId] = useState<string | null>(null);
  /** 拖過一次後關閉進場動畫，避免重排時卡片重新浮現 */
  const [settled, setSettled] = useState(false);
  const [activeDropSec, setActiveDropSec] = useState<DaySection | null>(null);
  const [grabbedId, setGrabbedId] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const statusTimer = useRef<number>(0);

  const announce = (msg: string) => {
    window.clearTimeout(statusTimer.current);
    setStatus('');
    statusTimer.current = window.setTimeout(() => setStatus(msg), 120);
  };

  // ── 放開後的位移動畫（FLIP）＋鍵盤移動後保持焦點 ──
  useLayoutEffect(() => {
    const flip = flipRef.current;
    if (flip) {
      flipRef.current = null;
      const el = rowRefs.current.get(`i:${flip.id}`);
      if (el) {
        // 空時段收合會讓版面上移，先用捲動補回，其他行程才不會跳動
        if (longPress) {
          window.scrollBy({ top: el.getBoundingClientRect().top - flip.slotTop, behavior: 'instant' });
        }
        const delta = flip.top - el.getBoundingClientRect().top;
        if (delta && !prefersReducedMotion() && el.animate) {
          el.animate([{ translate: `0 ${delta}px` }, { translate: '0 0' }], { duration: 180, easing: 'ease-out' });
        }
      }
    }
    const refocus = refocusRef.current;
    if (refocus) {
      refocusRef.current = null;
      const row = rowRefs.current.get(`i:${refocus}`);
      row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      handleRefs.current.get(refocus)?.focus({ preventScroll: true });
      movingRef.current = false;
    }
  });

  // ── 拿起後（空時段已展開）：量測每列原始位置，之後都用這份座標計算 ──
  useLayoutEffect(() => {
    const d = dragRef.current;
    if (!liftedId || !d) return;
    const scroller = getScroller();
    const self = rowRefs.current.get(`i:${d.id}`);
    if (!self) return;
    const shift = self.getBoundingClientRect().top + scroller.scrollTop - d.liftDocTop;
    if (shift) {
      const before = scroller.scrollTop;
      scroller.scrollTop = before + shift;
      const scrolled = scroller.scrollTop - before;
      d.startScroll += scrolled;
      d.startY += shift - scrolled;
    }
    const sy = scroller.scrollTop;
    const boxes = tokensRef.current.flatMap<RowBox>((token) => {
      const el = rowRefs.current.get(tokenKey(token));
      if (!el) return [];
      const r = el.getBoundingClientRect();
      return [{ token, el, top: r.top + sy, bottom: r.bottom + sy }];
    });
    const i = boxes.findIndex((b) => b.el === self);
    d.self = boxes[i];
    const gap = i > 0 ? boxes[i].top - boxes[i - 1].bottom : 0;
    d.step = boxes[i + 1] ? boxes[i + 1].top - boxes[i].top : boxes[i].bottom - boxes[i].top + gap;
    d.slotDocTop = d.self.top;
    d.rows = boxes.filter((_, n) => n !== i);
    updateDrag();
  }, [liftedId]);

  // 拖曳中若別人新增／刪除行程，座標已失準，取消這次拖曳
  const tokensKey = tokens.map(tokenKey).join('|');
  useLayoutEffect(() => {
    if (dragRef.current) endDrag(false);
  }, [tokensKey]);

  // iOS 必須在觸碰前就掛好 non-passive 監聽，拿起後才擋得住頁面捲動
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.addEventListener('touchmove', preventTouchScroll, { passive: false });
    return () => list.removeEventListener('touchmove', preventTouchScroll);
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(statusTimer.current);
      cancelPress();
      const d = dragRef.current;
      if (d) {
        d.listeners.abort();
        cancelAnimationFrame(d.raf);
        dragRef.current = null;
      }
      document.documentElement.classList.remove('reorder-dragging');
    },
    []
  );

  // ── 由拿起時量好的位置計算落點（不受讓位動畫影響） ──
  // 對於時段標頭（anchor），只要游標進入標頭上方起算區域就視為落入該時段（方便放進空時段）
  // 對於一般行程卡片（item），以中點判定放在該卡片之前或之後
  const computeDrop = (docY: number, rows: RowBox[]) => {
    let idx = rows.findIndex(({ token, top, bottom }) => {
      const h = bottom - top;
      return (token.kind === 'anchor' ? top + Math.min(12, h * 0.2) : top + h / 2) > docY;
    });
    if (idx === -1) idx = rows.length;
    idx = Math.max(minInsertIndex, idx);

    // 找出 idx 所屬的目標時段
    let sec: DaySection = 'morning';
    for (let i = idx - 1; i >= 0; i -= 1) {
      const tok = rows[i].token;
      if (tok.kind === 'anchor') {
        sec = tok.sec;
        break;
      }
    }
    return { idx, sec };
  };

  /** 其他列往上／下讓位，空出落點 */
  const openGap = (d: DragState, rows: RowBox[], idx: number) => {
    rows.forEach((row, i) => {
      const shift = i >= d.origIndex && i < idx ? -d.step : i < d.origIndex && i >= idx ? d.step : 0;
      row.el.style.translate = shift ? `0 ${shift}px` : '';
    });
    const self = d.self;
    if (!self) return;
    d.slotDocTop =
      idx > d.origIndex
        ? rows[idx - 1].bottom - (self.bottom - self.top)
        : idx < d.origIndex
          ? rows[idx].top
          : self.top;
  };

  const updateDrag = () => {
    const d = dragRef.current;
    if (!d || !d.rows || !d.self) return;
    const scrollNow = getScroller().scrollTop;
    const dy = d.lastY - d.startY + (scrollNow - d.startScroll);
    d.self.el.style.translate = `0 ${dy}px`;

    const { idx, sec } = computeDrop(d.lastY + scrollNow, d.rows);
    const isNoop = idx === d.origIndex;
    if (d.drop !== idx) {
      d.drop = idx;
      openGap(d, d.rows, idx);
      if (markerLabelRef.current) {
        markerLabelRef.current.textContent = isNoop
          ? '原位置'
          : dropHintRef.current?.(d.id, idx) || SECTION_META[sec].label;
      }
    }
    const nextDropSec = isNoop ? null : sec;
    if (d.dropSec !== nextDropSec) {
      d.dropSec = nextDropSec;
      setActiveDropSec(nextDropSec);
    }

    const list = listRef.current;
    const slot = markerRef.current;
    const label = markerLabelRef.current;
    if (!list || !slot || !label) return;
    const lr = list.getBoundingClientRect();
    slot.style.display = 'block';
    slot.style.top = `${d.slotDocTop - scrollNow + 2}px`;
    slot.style.left = `${lr.left + 2}px`;
    slot.style.width = `${lr.width - 4}px`;
    slot.style.height = `${d.self.bottom - d.self.top - 4}px`;
    label.style.display = 'block';
    label.style.top = `${Math.max(8, d.self.top - scrollNow + dy - 18)}px`;
    label.style.right = `${document.documentElement.clientWidth - lr.right + 12}px`;
  };

  // ── 靠近畫面上下緣時自動捲動（直接操作 scrollTop，避開 smooth scroll 卡頓） ──
  const autoScroll = (ts: number) => {
    const d = dragRef.current;
    if (!d) return;
    const dt = d.lastTs ? Math.min(ts - d.lastTs, 50) : 16;
    d.lastTs = ts;

    const vh = window.innerHeight;
    const isMobile = window.innerWidth < 768;
    const topEdge = 64;
    const bottomEdge = vh - (isMobile ? 92 : 20);
    const topZone = Math.min(110, vh * 0.24);
    const bottomZone = Math.min(120, vh * 0.26);

    let v = 0;
    if (d.lastY < topEdge + topZone && d.lastY < d.originY - 8) {
      const ratio = Math.min(1.5, Math.max(0.15, (topEdge + topZone - d.lastY) / topZone));
      v = -ratio * 850;
    } else if (d.lastY > bottomEdge - bottomZone && d.lastY > d.originY + 8) {
      const ratio = Math.min(1.5, Math.max(0.15, (d.lastY - (bottomEdge - bottomZone)) / bottomZone));
      v = ratio * 850;
    }

    if (v !== 0) {
      const scroller = getScroller();
      const before = scroller.scrollTop;
      scroller.scrollTop = before + (v * dt) / 1000;
      if (scroller.scrollTop !== before) {
        updateDrag();
      }
    }
    d.raf = requestAnimationFrame(autoScroll);
  };

  function preventTouchScroll(e: TouchEvent) {
    if (dragRef.current) {
      e.preventDefault();
    }
  }

  const endDrag = (commit: boolean) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    d.listeners.abort();
    cancelAnimationFrame(d.raf);
    document.documentElement.classList.remove('reorder-dragging');
    try {
      if (d.handleEl?.hasPointerCapture?.(d.pointerId)) {
        d.handleEl.releasePointerCapture(d.pointerId);
      }
    } catch {
      // ignore release errors
    }
    if (markerRef.current) markerRef.current.style.display = 'none';
    if (markerLabelRef.current) markerLabelRef.current.style.display = 'none';
    // 讓位的列立即歸零：重排後的位置正好等於位移後的位置
    d.rows?.forEach(({ el: row }) => {
      row.style.translate = '';
    });
    const el = rowRefs.current.get(`i:${d.id}`);
    if (el && d.self) {
      const slotDoc = commit ? d.slotDocTop : d.self.top;
      flipRef.current = {
        id: d.id,
        top: el.getBoundingClientRect().top,
        slotTop: slotDoc - getScroller().scrollTop,
      };
      el.style.translate = '';
    }
    if (commit && d.drop !== null && d.drop !== d.origIndex) {
      announce(onMoveRef.current(d.id, d.drop));
    } else if (!commit) {
      announce(`已取消移動「${itemLabel(d.id)}」`);
    }
    setActiveDropSec(null);
    setLiftedId(null);
  };

  function onPointerMove(e: PointerEvent) {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    d.lastY = e.clientY;
    updateDrag();
  }
  function onPointerUp(e: PointerEvent) {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    d.lastY = e.clientY;
    updateDrag();
    endDrag(true);
  }
  function onPointerCancel(e: PointerEvent) {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    endDrag(false);
  }
  function onWindowBlur() {
    if (dragRef.current) endDrag(false);
  }
  function onDragKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      endDrag(false);
    }
  }

  const startDrag = (
    id: string,
    pointerId: number,
    startY: number,
    lastY: number,
    handleEl: HTMLButtonElement | null
  ) => {
    const origIndex = tokensRef.current.findIndex((t) => tokenKey(t) === `i:${id}`);
    const row = rowRefs.current.get(`i:${id}`);
    if (origIndex === -1 || !row) return;
    const scrollTop = getScroller().scrollTop;
    const listeners = new AbortController();
    const { signal } = listeners;
    dragRef.current = {
      listeners,
      id,
      pointerId,
      handleEl,
      startY,
      startScroll: scrollTop,
      lastY,
      drop: null,
      dropSec: null,
      origIndex,
      raf: 0,
      lastTs: 0,
      originY: startY,
      liftDocTop: row.getBoundingClientRect().top + scrollTop,
      rows: null,
      self: null,
      step: 0,
      slotDocTop: 0,
    };
    document.addEventListener('pointermove', onPointerMove, { signal });
    document.addEventListener('pointerup', onPointerUp, { signal });
    document.addEventListener('pointercancel', onPointerCancel, { signal });
    document.addEventListener('touchmove', preventTouchScroll, { passive: false, signal });
    document.addEventListener('keydown', onDragKey, { signal });
    window.addEventListener('blur', onWindowBlur, { signal });
    document.documentElement.classList.add('reorder-dragging');
    dragRef.current.raf = requestAnimationFrame(autoScroll);
    setSettled(true);
    setLiftedId(id);
  };

  // ── 長按整列拿起 ──
  function cancelPress() {
    const p = pressRef.current;
    if (!p) return;
    window.clearTimeout(p.timer);
    p.listeners.abort();
    pressRef.current = null;
  }
  const liftFromPress = (lastY: number) => {
    const p = pressRef.current;
    if (!p) return;
    cancelPress();
    suppressClickRef.current = true;
    navigator.vibrate?.(18);
    startDrag(p.id, p.pointerId, p.y, lastY, null);
  };
  function onPressMove(e: PointerEvent) {
    const p = pressRef.current;
    if (!p || e.pointerId !== p.pointerId) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= PRESS_SLOP) return;
    // 滑鼠直接拖就拿起；手指移動則視為捲動
    if (p.pointerType === 'mouse') liftFromPress(e.clientY);
    else cancelPress();
  }
  const onRowPointerDown = (e: React.PointerEvent<HTMLLIElement>, id: string) => {
    suppressClickRef.current = false;
    if (pressRef.current) {
      cancelPress(); // 第二根手指：不是長按
      return;
    }
    if (!longPress || dragRef.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (!(e.target as Element).closest('.ops-entry') || canDrag?.(id) === false) return;
    const y = e.clientY;
    const listeners = new AbortController();
    const { signal } = listeners;
    pressRef.current = {
      listeners,
      id,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      x: e.clientX,
      y,
      timer: window.setTimeout(() => liftFromPress(y), LONG_PRESS_MS),
    };
    document.addEventListener('pointermove', onPressMove, { signal });
    document.addEventListener('pointerup', cancelPress, { signal });
    document.addEventListener('pointercancel', cancelPress, { signal });
    window.addEventListener('scroll', cancelPress, { signal });
  };

  const onHandlePointerDown = (e: React.PointerEvent<HTMLButtonElement>, id: string) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (dragRef.current) return; // 只跟隨第一根手指
    e.preventDefault();
    e.stopPropagation();
    const handleEl = e.currentTarget;
    try {
      handleEl.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore if capture is unavailable
    }
    startDrag(id, e.pointerId, e.clientY, e.clientY, handleEl);
  };

  // ── 鍵盤：拿起 → 移動 → 放下 ──
  const onHandleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, id: string) => {
    const idx = tokensRef.current.findIndex((t) => tokenKey(t) === `i:${id}`);
    if (grabbedId !== id) {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        kbOrigRef.current = idx;
        setGrabbedId(id);
        announce(`已拿起「${itemLabel(id)}」，用上下鍵移動，空白鍵放下，Esc 取消`);
      }
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const target = e.key === 'ArrowUp' ? idx - 1 : idx + 1;
      const max = tokensRef.current.length - 1;
      if (target < minInsertIndex || target > max) return;
      movingRef.current = true;
      refocusRef.current = id;
      announce(onMoveRef.current(id, target));
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      setGrabbedId(null);
      announce(`已放下「${itemLabel(id)}」`);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (idx !== kbOrigRef.current) {
        movingRef.current = true;
        refocusRef.current = id;
        onMoveRef.current(id, kbOrigRef.current);
      }
      setGrabbedId(null);
      announce(`已取消移動「${itemLabel(id)}」`);
    }
  };

  const isDragging = liftedId !== null;

  // 預先計算每個時段目前的項目數
  const sectionCounts = new Map<DaySection, number>();
  let curSec: DaySection = 'morning';
  for (const t of tokens) {
    if (t.kind === 'anchor') {
      curSec = t.sec;
      sectionCounts.set(curSec, 0);
    } else {
      sectionCounts.set(curSec, (sectionCounts.get(curSec) || 0) + 1);
    }
  }

  return (
    <div className="relative">
      <p id={hintId} className="visually-hidden">
        {longPress ? '長按行程後拖曳可調整順序；使用鍵盤請先開啟「調整行程順序」。' : ''}拖曳把手可調整順序與跨時段移動；鍵盤請按空白鍵拿起，上下鍵移動，空白鍵放下，Esc 取消。
      </p>
      <p role="status" className="visually-hidden">
        {status}
      </p>
      <ol
        ref={listRef}
        className={`${longPress ? 'reorder-flat' : 'space-y-2'}${settled ? ' is-settled' : ''}${isDragging ? ' is-dragging' : ''}`}
        aria-label="當日行程（可拖曳調整順序）"
      >
        {tokens.map((t, i) => {
          const key = tokenKey(t);
          if (t.kind === 'anchor') {
            const count = sectionCounts.get(t.sec) ?? 0;
            return (
              <li
                key={key}
                data-section-anchor={t.sec}
                ref={(el) => {
                  if (el) rowRefs.current.set(key, el);
                  else rowRefs.current.delete(key);
                }}
                className={longPress ? 'reorder-flat-head' : 'pt-1 first:pt-0'}
              >
                {renderAnchor(t.sec, {
                  isDragging,
                  isDropTarget: isDragging && activeDropSec === t.sec,
                  count,
                })}
              </li>
            );
          }
          const lifted = liftedId === t.id;
          const grabbed = grabbedId === t.id;
          const handle = (
            <button
              type="button"
              ref={(el) => {
                if (el) handleRefs.current.set(t.id, el);
                else handleRefs.current.delete(t.id);
              }}
              aria-label={`拖曳調整「${itemLabel(t.id)}」的順序`}
              aria-describedby={hintId}
              aria-pressed={grabbed}
              onPointerDown={(e) => onHandlePointerDown(e, t.id)}
              onKeyDown={(e) => onHandleKeyDown(e, t.id)}
              onBlur={() => {
                if (grabbedId === t.id && !movingRef.current) setGrabbedId(null);
              }}
              className={`reorder-handle flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition print:hidden ${
                lifted
                  ? 'bg-emerald-600 text-white shadow'
                  : grabbed
                    ? 'bg-amber-300 text-amber-950'
                    : 'bg-white/80 text-slate-500 ring-1 ring-slate-200 hover:bg-slate-200 hover:text-slate-800 focus-visible:bg-slate-200'
              }`}
            >
              <GripVertical className="h-5 w-5" aria-hidden="true" />
            </button>
          );
          return (
            <li
              key={key}
              data-schedule-item-id={t.id}
              ref={(el) => {
                if (el) rowRefs.current.set(key, el);
                else rowRefs.current.delete(key);
              }}
              data-last={tokens[i + 1]?.kind !== 'item' ? 'true' : undefined}
              onPointerDown={(e) => onRowPointerDown(e, t.id)}
              onClickCapture={(e) => {
                if (!suppressClickRef.current) return;
                suppressClickRef.current = false; // 拖曳放開後的 click 不展開卡片
                e.preventDefault();
                e.stopPropagation();
              }}
              onContextMenu={(e) => {
                if (pressRef.current || dragRef.current) e.preventDefault();
              }}
              className={`relative scroll-my-24 ${longPress ? 'reorder-flat-row' : 'rounded-2xl'} ${
                lifted ? 'reorder-lifted z-30' : ''
              } ${grabbed ? 'ring-4 ring-amber-400' : ''}`}
            >
              {renderItem(t.id, handle)}
            </li>
          );
        })}
      </ol>
      <div ref={markerRef} aria-hidden="true" className="reorder-slot" style={{ display: 'none' }} />
      <span ref={markerLabelRef} aria-hidden="true" className="reorder-hint" style={{ display: 'none' }} />
    </div>
  );
};
