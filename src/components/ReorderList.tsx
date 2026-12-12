import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { GripVertical } from 'lucide-react';
import { SECTION_META, type DaySection } from '../utils/unified';

/**
 * 可拖曳排序清單（手機觸控／滑鼠／鍵盤皆可）
 * - 只有左側「把手」可以拖，卡片其他地方照常捲動與點按。
 * - 拖曳中不即時重排，只顯示落點標線與目標時段高亮；放開時才移動一次。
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
  /** 最小插入位置（預設 1：不能拖到第一個時段標頭之前） */
  minInsertIndex?: number;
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
  const flipRef = useRef<{ id: string; top: number } | null>(null);
  const refocusRef = useRef<string | null>(null);
  const movingRef = useRef(false);
  const kbOrigRef = useRef<number>(0);

  const [liftedId, setLiftedId] = useState<string | null>(null);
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

  useEffect(
    () => () => {
      window.clearTimeout(statusTimer.current);
      const d = dragRef.current;
      if (d) {
        cancelAnimationFrame(d.raf);
        dragRef.current = null;
      }
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', onPointerCancel);
      document.removeEventListener('touchmove', preventTouchScroll);
      document.removeEventListener('keydown', onDragKey);
      window.removeEventListener('blur', onWindowBlur);
      document.documentElement.classList.remove('reorder-dragging');
    },
    []
  );

  // ── 由版面位置計算落點（不依 event.target） ──
  // 對於時段標頭（anchor），只要游標進入標頭上方起算區域就視為落入該時段（方便放進空時段）
  // 對於一般行程卡片（item），以中點判定放在該卡片之前或之後
  const computeDrop = (clientY: number, dragId: string) => {
    const filteredTokens = tokensRef.current.filter((t) => tokenKey(t) !== `i:${dragId}`);
    const entries = filteredTokens
      .map((t) => ({ token: t, el: rowRefs.current.get(tokenKey(t)) }))
      .filter((x): x is { token: ReorderToken; el: HTMLLIElement } => Boolean(x.el));

    let idx = entries.findIndex(({ token, el }) => {
      const r = el.getBoundingClientRect();
      const threshold =
        token.kind === 'anchor' ? r.top + Math.min(12, r.height * 0.2) : r.top + r.height / 2;
      return threshold > clientY;
    });
    if (idx === -1) idx = entries.length;
    idx = Math.max(minInsertIndex, idx);

    // 找出 idx 所屬的目標時段
    let sec: DaySection = 'morning';
    for (let i = idx - 1; i >= 0; i -= 1) {
      const tok = entries[i]?.token;
      if (tok && tok.kind === 'anchor') {
        sec = tok.sec;
        break;
      }
    }
    return { idx, entries, sec };
  };

  const updateMarker = (
    entries: { token: ReorderToken; el: HTMLLIElement }[],
    idx: number,
    sec: DaySection,
    isNoop: boolean
  ) => {
    const marker = markerRef.current;
    const list = listRef.current;
    if (!marker || !list) return;
    if (isNoop) {
      marker.style.display = 'none';
      return;
    }
    const prevEntry = entries[idx - 1];
    const nextEntry = entries[idx];
    const prev = prevEntry?.el.getBoundingClientRect();
    const next = nextEntry?.el.getBoundingClientRect();

    // 若目標為空時段（前一個是 anchor，後一個是下一個 anchor 或清單尾端），把標線放在該空時段框內
    const isIntoEmptySection =
      prevEntry?.token.kind === 'anchor' && (!nextEntry || nextEntry.token.kind === 'anchor');

    let y: number;
    if (isIntoEmptySection && prev) {
      y = prev.bottom - 14;
    } else if (prev && next) {
      y = (prev.bottom + next.top) / 2;
    } else if (prev) {
      y = prev.bottom + 6;
    } else if (next) {
      y = next.top - 6;
    } else {
      y = 0;
    }

    const lr = list.getBoundingClientRect();
    marker.style.display = 'block';
    marker.style.top = `${y - 2}px`;
    marker.style.left = `${lr.left}px`;
    marker.style.width = `${lr.width}px`;
    if (markerLabelRef.current) {
      markerLabelRef.current.textContent = `放到「${SECTION_META[sec].label}」`;
    }
  };

  const updateDrag = () => {
    const d = dragRef.current;
    if (!d) return;
    const el = rowRefs.current.get(`i:${d.id}`);
    const scrollNow = getScroller().scrollTop;
    const dy = d.lastY - d.startY + (scrollNow - d.startScroll);
    if (el) el.style.translate = `0 ${dy}px`;

    const list = listRef.current;
    let y = d.lastY;
    if (list) {
      const lr = list.getBoundingClientRect();
      y = Math.min(Math.max(y, lr.top), lr.bottom);
    }
    const { idx, entries, sec } = computeDrop(y, d.id);
    d.drop = idx;
    const isNoop = idx === d.origIndex;
    const nextDropSec = isNoop ? null : sec;
    if (d.dropSec !== nextDropSec) {
      d.dropSec = nextDropSec;
      setActiveDropSec(nextDropSec);
    }
    updateMarker(entries, idx, sec, isNoop);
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
    if (d.lastY < topEdge + topZone) {
      const ratio = Math.min(1.5, Math.max(0.15, (topEdge + topZone - d.lastY) / topZone));
      v = -ratio * 850;
    } else if (d.lastY > bottomEdge - bottomZone) {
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
    cancelAnimationFrame(d.raf);
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onPointerCancel);
    document.removeEventListener('touchmove', preventTouchScroll);
    document.removeEventListener('keydown', onDragKey);
    window.removeEventListener('blur', onWindowBlur);
    document.documentElement.classList.remove('reorder-dragging');
    try {
      if (d.handleEl?.hasPointerCapture?.(d.pointerId)) {
        d.handleEl.releasePointerCapture(d.pointerId);
      }
    } catch {
      // ignore release errors
    }
    if (markerRef.current) markerRef.current.style.display = 'none';
    const el = rowRefs.current.get(`i:${d.id}`);
    if (el) {
      flipRef.current = { id: d.id, top: el.getBoundingClientRect().top };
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
    const origIndex = tokensRef.current.findIndex((t) => tokenKey(t) === `i:${id}`);
    dragRef.current = {
      id,
      pointerId: e.pointerId,
      handleEl,
      startY: e.clientY,
      startScroll: getScroller().scrollTop,
      lastY: e.clientY,
      drop: origIndex,
      dropSec: null,
      origIndex,
      raf: 0,
      lastTs: 0,
    };
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerCancel);
    document.addEventListener('touchmove', preventTouchScroll, { passive: false });
    document.addEventListener('keydown', onDragKey);
    window.addEventListener('blur', onWindowBlur);
    document.documentElement.classList.add('reorder-dragging');
    dragRef.current.raf = requestAnimationFrame(autoScroll);
    setLiftedId(id);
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
        拖曳把手可調整順序與跨時段移動；鍵盤請按空白鍵拿起，上下鍵移動，空白鍵放下，Esc 取消。
      </p>
      <p role="status" className="visually-hidden">
        {status}
      </p>
      <ol ref={listRef} className="space-y-2" aria-label="當日行程（可拖曳調整順序）">
        {tokens.map((t) => {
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
                className="pt-1 first:pt-0"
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
              className={`relative scroll-my-24 rounded-2xl ${
                lifted ? 'z-30 scale-[1.01] opacity-95 shadow-2xl ring-2 ring-emerald-500' : ''
              } ${grabbed ? 'ring-4 ring-amber-400' : ''}`}
            >
              {renderItem(t.id, handle)}
            </li>
          );
        })}
      </ol>
      <div
        ref={markerRef}
        aria-hidden="true"
        className="pointer-events-none fixed z-40 hidden h-1 rounded-full bg-emerald-600 shadow-[0_0_0_3px_rgba(16,185,129,0.28)]"
        style={{ display: 'none' }}
      >
        <span className="absolute -left-1 -top-1.5 h-4 w-4 rounded-full border-4 border-emerald-600 bg-white" />
        <span
          ref={markerLabelRef}
          className="absolute -top-3.5 right-2 rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-extrabold text-white shadow"
        />
      </div>
    </div>
  );
};
