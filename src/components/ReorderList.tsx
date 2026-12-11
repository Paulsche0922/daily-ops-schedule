import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { GripVertical } from 'lucide-react';
import type { DaySection } from '../utils/unified';

/**
 * 可拖曳排序清單（手機觸控／滑鼠／鍵盤皆可）
 * - 只有左側「把手」可以拖，卡片其他地方照常捲動與點按。
 * - 拖曳中不即時重排，只顯示落點標線；放開時才移動一次。
 * - 時段標頭（上午／下午／晚上／待定）也是落點，可拖到別的時段。
 * - 鍵盤：在把手上按空白鍵拿起 → 上下鍵移動 → 空白鍵放下；Esc 取消。
 */

export type ReorderToken = { kind: 'anchor'; sec: DaySection } | { kind: 'item'; id: string };

export const tokenKey = (t: ReorderToken): string => (t.kind === 'anchor' ? `a:${t.sec}` : `i:${t.id}`);

interface ReorderListProps {
  tokens: ReorderToken[];
  renderAnchor: (sec: DaySection) => React.ReactNode;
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
  startY: number;
  startScroll: number;
  lastY: number;
  drop: number | null;
  origIndex: number;
  raf: number;
  lastTs: number;
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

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
      document.documentElement.classList.remove('reorder-dragging');
    },
    []
  );

  // ── 由版面中點計算落點（不依 event.target） ──
  const computeDrop = (clientY: number, dragId: string) => {
    const rows = tokensRef.current
      .filter((t) => tokenKey(t) !== `i:${dragId}`)
      .map((t) => rowRefs.current.get(tokenKey(t)))
      .filter((el): el is HTMLLIElement => Boolean(el));
    let idx = rows.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2 > clientY;
    });
    if (idx === -1) idx = rows.length;
    idx = Math.max(minInsertIndex, idx);
    return { idx, rows };
  };

  const updateMarker = (rows: HTMLLIElement[], idx: number, isNoop: boolean) => {
    const marker = markerRef.current;
    const list = listRef.current;
    if (!marker || !list) return;
    if (isNoop) {
      marker.style.display = 'none';
      return;
    }
    const prev = rows[idx - 1]?.getBoundingClientRect();
    const next = rows[idx]?.getBoundingClientRect();
    const y = prev && next ? (prev.bottom + next.top) / 2 : prev ? prev.bottom + 6 : next ? next.top - 6 : 0;
    const lr = list.getBoundingClientRect();
    marker.style.display = 'block';
    marker.style.top = `${y - 2}px`;
    marker.style.left = `${lr.left}px`;
    marker.style.width = `${lr.width}px`;
  };

  const updateDrag = () => {
    const d = dragRef.current;
    if (!d) return;
    const el = rowRefs.current.get(`i:${d.id}`);
    const dy = d.lastY - d.startY + (window.scrollY - d.startScroll);
    if (el) el.style.translate = `0 ${dy}px`;
    const list = listRef.current;
    let y = d.lastY;
    if (list) {
      const lr = list.getBoundingClientRect();
      y = Math.min(Math.max(y, lr.top), lr.bottom);
    }
    const { idx, rows } = computeDrop(y, d.id);
    d.drop = idx;
    updateMarker(rows, idx, idx === d.origIndex);
  };

  // ── 靠近畫面上下緣時自動捲動 ──
  const autoScroll = (ts: number) => {
    const d = dragRef.current;
    if (!d) return;
    const dt = d.lastTs ? Math.min(ts - d.lastTs, 50) : 16;
    d.lastTs = ts;
    const topEdge = 72; // 頂部標題列
    const bottomEdge = window.innerHeight - (window.innerWidth < 768 ? 80 : 16); // 手機底部導覽列
    const zone = Math.min(96, window.innerHeight / 3);
    let v = 0;
    if (d.lastY < topEdge + zone) v = -Math.min(1, (topEdge + zone - d.lastY) / zone) * 900;
    else if (d.lastY > bottomEdge - zone) v = Math.min(1, (d.lastY - (bottomEdge - zone)) / zone) * 900;
    if (v !== 0) {
      const before = window.scrollY;
      window.scrollBy(0, (v * dt) / 1000);
      if (window.scrollY !== before) updateDrag();
    }
    d.raf = requestAnimationFrame(autoScroll);
  };

  const endDrag = (commit: boolean) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    cancelAnimationFrame(d.raf);
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onPointerCancel);
    document.removeEventListener('keydown', onDragKey);
    document.documentElement.classList.remove('reorder-dragging');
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
    endDrag(true);
  }
  function onPointerCancel(e: PointerEvent) {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    endDrag(false);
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
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const origIndex = tokensRef.current.findIndex((t) => tokenKey(t) === `i:${id}`);
    dragRef.current = {
      id,
      pointerId: e.pointerId,
      startY: e.clientY,
      startScroll: window.scrollY,
      lastY: e.clientY,
      drop: null,
      origIndex,
      raf: 0,
      lastTs: 0,
    };
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerCancel);
    document.addEventListener('keydown', onDragKey);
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

  return (
    <div className="relative">
      <p id={hintId} className="visually-hidden">
        拖曳把手可調整順序；鍵盤請按空白鍵拿起，上下鍵移動，空白鍵放下，Esc 取消。
      </p>
      <p role="status" className="visually-hidden">
        {status}
      </p>
      <ol ref={listRef} className="space-y-2" aria-label="當日行程（可拖曳調整順序）">
        {tokens.map((t) => {
          const key = tokenKey(t);
          if (t.kind === 'anchor') {
            return (
              <li
                key={key}
                ref={(el) => {
                  if (el) rowRefs.current.set(key, el);
                  else rowRefs.current.delete(key);
                }}
              >
                {renderAnchor(t.sec)}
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
              aria-label={`調整「${itemLabel(t.id)}」的順序`}
              aria-describedby={hintId}
              aria-pressed={grabbed}
              onPointerDown={(e) => onHandlePointerDown(e, t.id)}
              onKeyDown={(e) => onHandleKeyDown(e, t.id)}
              onBlur={() => {
                if (grabbedId === t.id && !movingRef.current) setGrabbedId(null);
              }}
              className={`reorder-handle mb-0.5 flex h-11 w-11 items-center justify-center rounded-lg print:hidden ${
                grabbed ? 'bg-amber-300 text-amber-950' : 'text-slate-500 hover:bg-slate-200 focus-visible:bg-slate-200'
              }`}
            >
              <GripVertical className="h-5 w-5" aria-hidden="true" />
            </button>
          );
          return (
            <li
              key={key}
              ref={(el) => {
                if (el) rowRefs.current.set(key, el);
                else rowRefs.current.delete(key);
              }}
              className={`relative scroll-my-24 rounded-2xl ${
                lifted ? 'pointer-events-none z-30 scale-[1.02] shadow-2xl' : ''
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
        className="pointer-events-none fixed z-40 hidden h-1 rounded-full bg-emerald-600 shadow-[0_0_0_3px_rgba(16,185,129,0.25)]"
        style={{ display: 'none' }}
      >
        <span className="absolute -left-1 -top-1.5 h-4 w-4 rounded-full border-4 border-emerald-600 bg-white" />
      </div>
    </div>
  );
};
