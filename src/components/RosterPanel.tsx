import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, ClipboardPaste, Copy, Shield } from 'lucide-react';
import type { DailyScheduleDoc } from '../types/schedule';
import { copyText } from '../utils/clipboard';
import { parseRosterText, rosterTextOf } from '../utils/rosterParser';

const btn =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold';
const PREVIEW_LINES = 4;

/**
 * 🛡 留職編組：貼上別人整理好的訊息 → 自動判定整理 → 一鍵複製／看全文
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

  const fullText = rosterTextOf(doc);
  const lines = fullText ? fullText.split('\n') : [];
  const longText = lines.length > PREVIEW_LINES + 1;
  const parsed = useMemo(() => parseRosterText(draft), [draft]);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(''), 2600);
  };

  const startPaste = (prefill: string) => {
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

  const save = async () => {
    setSaving(true);
    try {
      await onSave({
        ...doc,
        rosterText: parsed.text,
        dutyRoster: parsed.dutyRoster,
        commandPostRoster: parsed.commandPostRoster,
      });
      setEditing(false);
      setShowAll(true);
      flash(parsed.text ? '✅ 留職編組已整理存檔' : '✅ 已清空留職編組');
    } catch {
      flash('❌ 存檔失敗，請再試一次');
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
          {editing ? (
            <>
              <label htmlFor="roster-paste" className="block text-sm font-extrabold text-slate-900">
                貼上別人整理好的留職編組訊息
              </label>
              <p id="roster-paste-hint" className="text-xs text-slate-600">
                整段貼上即可（含整份工管表也行），網頁會自動找出分組與「職稱：姓名」，整理成統一格式。認不出的行會原樣保留，不會亂猜。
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
                  <p className="text-sm text-slate-500">（尚無內容；存檔會清空本日留職編組）</p>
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
                <button type="button" onClick={() => startPaste('')} className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`}>
                  <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
                  {fullText ? '貼上新訊息（取代）' : '貼上訊息'}
                </button>
                {fullText && (
                  <button type="button" onClick={() => startPaste(fullText)} className={`${btn} border border-slate-300 text-slate-700`}>
                    ✏️ 修改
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
