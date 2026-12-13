import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, ClipboardPaste, Copy, Pencil, Shield, Trash2, Undo2, X } from 'lucide-react';
import type { DailyScheduleDoc } from '../types/schedule';
import { copyText } from '../utils/clipboard';
import { parseRosterText, rosterTextOf } from '../utils/rosterParser';

const btn =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold';
const PREVIEW_LINES = 4;
const ROSTER_UNDO_KEY = 'daily_ops_roster_undo_v1';

interface RosterUndoSnapshot {
  date: string;
  rosterText?: string;
  dutyRoster: DailyScheduleDoc['dutyRoster'];
  commandPostRoster: DailyScheduleDoc['commandPostRoster'];
  deletedAt: number;
}

function readRosterUndo(date: string): RosterUndoSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      window.localStorage.getItem(ROSTER_UNDO_KEY) || window.sessionStorage.getItem(ROSTER_UNDO_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, RosterUndoSnapshot>;
    const entry = map?.[date];
    if (!entry) return null;
    if (entry.deletedAt && Date.now() - entry.deletedAt > 7 * 24 * 60 * 60 * 1000) return null;
    return entry;
  } catch {
    return null;
  }
}

function writeRosterUndo(date: string, snapshot: RosterUndoSnapshot | null): void {
  if (typeof window === 'undefined') return;
  try {
    const raw =
      window.localStorage.getItem(ROSTER_UNDO_KEY) || window.sessionStorage.getItem(ROSTER_UNDO_KEY);
    const map: Record<string, RosterUndoSnapshot> = raw ? (JSON.parse(raw) as Record<string, RosterUndoSnapshot>) : {};
    if (snapshot) {
      map[date] = snapshot;
    } else {
      delete map[date];
    }
    const serialized = JSON.stringify(map);
    try {
      window.localStorage.setItem(ROSTER_UNDO_KEY, serialized);
      window.sessionStorage.removeItem(ROSTER_UNDO_KEY);
    } catch {
      window.sessionStorage.setItem(ROSTER_UNDO_KEY, serialized);
    }
  } catch {
    /* ignore storage errors */
  }
}

/**
 * 🛡 留職編組：貼上別人整理好的訊息 → 自動判定整理 → 一鍵複製／看全文（支援清除與一鍵回復）
 */
export const RosterPanel: React.FC<{
  doc: DailyScheduleDoc;
  onSave: (next: DailyScheduleDoc) => Promise<void>;
}> = ({ doc, onSave }) => {
  const [open, setOpen] = useState(true);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [undoSnap, setUndoSnap] = useState<RosterUndoSnapshot | null>(() => readRosterUndo(doc.date));

  useEffect(() => {
    setUndoSnap(readRosterUndo(doc.date));
    setEditing(false);
  }, [doc.date]);

  const fullText = rosterTextOf(doc);
  const lines = fullText ? fullText.split('\n') : [];
  const longText = lines.length > PREVIEW_LINES + 1;
  const parsed = useMemo(() => parseRosterText(draft), [draft]);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(''), 2600);
  };

  const openEditor = (prefill: string) => {
    setDraft(prefill);
    setEditing(true);
    setOpen(true);
  };

  const pasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard?.readText?.();
      if (clip && clip.trim()) setDraft(clip);
      else flash('剪貼簿是空的，請長按輸入框貼上');
    } catch {
      flash('無法讀取剪貼簿，請長按輸入框選「貼上」');
    }
  };

  const recordUndoIfNonEmpty = () => {
    if (!fullText) return;
    const snap: RosterUndoSnapshot = {
      date: doc.date,
      rosterText: doc.rosterText,
      dutyRoster: JSON.parse(JSON.stringify(doc.dutyRoster || {})),
      commandPostRoster: JSON.parse(JSON.stringify(doc.commandPostRoster || {})),
      deletedAt: Date.now(),
    };
    writeRosterUndo(doc.date, snap);
    setUndoSnap(snap);
  };

  const save = async () => {
    setSaving(true);
    const isClearing = Boolean(fullText && !parsed.text);
    try {
      if (isClearing) {
        recordUndoIfNonEmpty();
      }
      await onSave({
        ...doc,
        rosterText: parsed.text,
        dutyRoster: parsed.dutyRoster,
        commandPostRoster: parsed.commandPostRoster,
      });
      setEditing(false);
      setShowAll(true);
      flash(parsed.text ? '✅ 留職編組已整理存檔' : '🗑 已清除留職編組（誤刪可點「回復刪除」復原）');
    } catch {
      flash('❌ 存檔失敗，請再試一次');
    } finally {
      setSaving(false);
    }
  };

  const handleClearRoster = async () => {
    if (!fullText || saving) return;
    setSaving(true);
    try {
      recordUndoIfNonEmpty();
      await onSave({
        ...doc,
        rosterText: '',
        dutyRoster: { unitCommander: '', dutyOfficer: '' },
        commandPostRoster: { commander: '', seniorOfficer: '', controller: '' },
      });
      setEditing(false);
      flash('🗑 已清除留職編組（誤刪可點「回復刪除」復原）');
    } catch {
      flash('❌ 清除失敗，請再試一次');
    } finally {
      setSaving(false);
    }
  };

  const handleUndoRoster = async () => {
    if (!undoSnap || saving) return;
    setSaving(true);
    try {
      await onSave({
        ...doc,
        rosterText: undoSnap.rosterText || '',
        dutyRoster: undoSnap.dutyRoster,
        commandPostRoster: undoSnap.commandPostRoster,
      });
      writeRosterUndo(doc.date, null);
      setUndoSnap(null);
      flash('✅ 已回復剛刪除的留職編組');
    } catch {
      flash('❌ 回復失敗，請再試一次');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-label="留職編組" className="rounded-2xl border border-slate-200 bg-white shadow-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-extrabold text-slate-900"
      >
        <span className="inline-flex items-center gap-2">
          <Shield className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          留職編組
          {fullText && !open && <span className="text-xs font-bold text-slate-500">（{lines.filter(Boolean).length} 行）</span>}
        </span>
        {open ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
      </button>

      {open && (
        <div className="space-y-3 border-t border-slate-100 p-4 text-sm">
          {undoSnap && (
            <div
              role="region"
              aria-label="回復剛清除的留職編組"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-amber-400 bg-amber-50 p-2.5 text-amber-950 print:hidden"
            >
              <span className="text-sm font-extrabold">↩ 已清除本日留職編組</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleUndoRoster()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-extrabold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                  回復刪除
                </button>
                <button
                  type="button"
                  onClick={() => {
                    writeRosterUndo(doc.date, null);
                    setUndoSnap(null);
                  }}
                  aria-label="關閉留職編組回復提示"
                  className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {editing ? (
            <>
              <label htmlFor="roster-paste" className="block text-sm font-extrabold text-slate-900">
                貼上或編輯留職編組訊息
              </label>
              <p id="roster-paste-hint" className="text-xs text-slate-600">
                按「從剪貼簿貼上」可直接取代內容（含整份工管表也行），網頁會自動整理「職稱：姓名」為統一格式；認不出的行會原樣保留。
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={pasteFromClipboard} className={`${btn} border-2 border-emerald-600 text-emerald-800 hover:bg-emerald-50`}>
                  <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
                  從剪貼簿貼上
                </button>
                {draft && (
                  <button type="button" onClick={() => setDraft('')} className={`${btn} border border-slate-300 text-slate-700`}>
                    清空輸入框
                  </button>
                )}
              </div>
              <textarea
                id="roster-paste"
                rows={8}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                aria-describedby="roster-paste-hint"
                placeholder={'例：\n🌟留職編組\n留守主官：副營長\n值日官：上尉王小明\n\n🌟戰情中心\n高勤官：少校李大華｜指管長：上士陳小強'}
                className="min-h-[180px] w-full rounded-xl border border-slate-400 bg-white p-3 text-base leading-relaxed text-slate-900 placeholder:text-slate-400"
              />

              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <p className="mb-1 text-xs font-extrabold text-emerald-900">
                  整理結果預覽（辨識 {parsed.recognized} 筆
                  {parsed.unrecognized.length > 0 ? `，${parsed.unrecognized.length} 行原樣保留` : ''}
                  {parsed.skipped.length > 0 ? `，略過 ${parsed.skipped.length} 行` : ''}）
                </p>
                {parsed.text ? (
                  <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-900">{parsed.text}</pre>
                ) : (
                  <p className="text-sm text-slate-500">（尚無內容；存檔會清空本日留職編組，清空後仍可按回復刪除救回）</p>
                )}
                {parsed.unrecognized.length > 0 && (
                  <p className="mt-2 text-xs font-bold text-amber-800">
                    ⚠️ 原樣保留（請確認）：{parsed.unrecognized.join('、')}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={save} disabled={saving} className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60`}>
                  ✅ 存檔
                </button>
                <button type="button" onClick={() => setEditing(false)} className={`${btn} border border-slate-300 text-slate-700`}>
                  取消
                </button>
              </div>
            </>
          ) : (
            <>
              {fullText ? (
                <div className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
                  <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-900">
                    {showAll || !longText ? fullText : `${lines.slice(0, PREVIEW_LINES).join('\n')}\n…`}
                  </pre>
                  {longText && (
                    <button
                      type="button"
                      onClick={() => setShowAll((v) => !v)}
                      aria-expanded={showAll}
                      className="mt-1 inline-flex min-h-[44px] items-center text-sm font-bold text-sky-800 underline"
                    >
                      {showAll ? '收合' : `看全文（共 ${lines.filter(Boolean).length} 行）`}
                    </button>
                  )}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-slate-500">
                  本日尚未填留職編組，按下方「貼上訊息」把別人整理好的內容貼進來即可。
                </p>
              )}
              <div className="flex flex-wrap gap-2 print:hidden">
                {fullText && (
                  <button
                    type="button"
                    onClick={async () => flash((await copyText(fullText)) ? '✅ 已複製留職編組全文' : '❌ 複製失敗，請長按文字手動複製')}
                    className={`${btn} bg-slate-900 text-white hover:bg-slate-800`}
                  >
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    一鍵複製
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openEditor(fullText)}
                  className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`}
                >
                  {fullText ? <Pencil className="h-4 w-4" aria-hidden="true" /> : <ClipboardPaste className="h-4 w-4" aria-hidden="true" />}
                  {fullText ? '編輯／貼上更新' : '貼上訊息'}
                </button>
                {fullText && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleClearRoster()}
                    className={`${btn} border border-red-200 bg-white text-red-700 hover:bg-red-50 disabled:opacity-50`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    清除
                  </button>
                )}
              </div>
            </>
          )}
          <p role="status" className="min-h-[1.25rem] text-sm font-bold text-emerald-700">
            {msg}
          </p>
        </div>
      )}
    </section>
  );
};
