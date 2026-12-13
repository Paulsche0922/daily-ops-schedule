import type { ScheduleItem } from '../types/schedule';
import { stripDuplicateLeadingTime } from './lineFormatter';

export interface DeletedScheduleBatch {
  id: string;
  date: string;
  items: ScheduleItem[];
  label: string;
  deletedAt: number;
}

const STORAGE_KEY = 'daily_ops_deleted_schedule_undo_v1';
const MAX_BATCHES = 15;
const UNDO_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((cb) => cb());
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) emit();
  });
}

function readStack(): DeletedScheduleBatch[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw =
      window.localStorage.getItem(STORAGE_KEY) || window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - UNDO_TTL_MS;
    return (parsed as DeletedScheduleBatch[]).filter(
      (b) => b && Array.isArray(b.items) && (!b.deletedAt || b.deletedAt >= cutoff)
    );
  } catch {
    return [];
  }
}

function writeStack(stack: DeletedScheduleBatch[]): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify(stack.slice(0, MAX_BATCHES));
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      /* ignore quota errors */
    }
  }
  emit();
}

export function getDeletedScheduleBatches(): DeletedScheduleBatch[] {
  return readStack();
}

export function pushDeletedScheduleBatch(date: string, items: ScheduleItem[]): void {
  if (!items.length) return;
  const cloned = JSON.parse(JSON.stringify(items)) as ScheduleItem[];
  const names = cloned
    .slice(0, 2)
    .map((it) => stripDuplicateLeadingTime(it.title, it.startTime, it.endTime) || (it.title || '未填名稱').trim())
    .join('、');
  const label =
    cloned.length <= 2 ? names : `${names} 等 ${cloned.length} 筆`;
  const entry: DeletedScheduleBatch = {
    id: `undo-sched-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    date,
    items: cloned,
    label,
    deletedAt: Date.now(),
  };
  writeStack([entry, ...readStack()]);
}

export function popDeletedScheduleBatch(id?: string): DeletedScheduleBatch | null {
  const stack = readStack();
  if (stack.length === 0) return null;
  const idx = id ? stack.findIndex((b) => b.id === id) : 0;
  if (idx === -1) return null;
  const [picked] = stack.splice(idx, 1);
  writeStack(stack);
  return picked;
}

export function dismissDeletedScheduleBatch(id: string): void {
  const stack = readStack().filter((b) => b.id !== id);
  writeStack(stack);
}

export function subscribeScheduleUndo(callback: () => void): () => void {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}
