import React, { useEffect, useId, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import { ClipboardPaste } from 'lucide-react';
import { ModalDialog } from './ModalDialog';
import { batchSaveDayItems } from '../services/storageService';
import { getPersonalDictionary } from '../services/personalDictService';
import type { ScheduleItem } from '../types/schedule';
import { entryToScheduleItem, parsePastedSchedule, type ParsedEntry } from '../utils/pasteParser';
import {
  detectRoleTiersFromTexts,
  ROLE_BADGE_META,
  stripScheduleEmojis,
} from '../utils/roleBadge';

dayjs.locale('zh-tw');

interface PasteImportModalProps {
  open: boolean;
  onClose: () => void;
  /** 沒寫日期的項目預設歸到這天 */
  defaultDate: string;
  /** defaultDate 當天已有的項目（用來標出重複） */
  existingItems: ScheduleItem[];
  onImported: (result: { count: number; dates: string[] }) => void;
}

const dupKey = (date: string, start: string, title: string) => `${date}|${start}|${title.replace(/\s+/g, '')}`;

export const PasteImportModal: React.FC<PasteImportModalProps> = ({
  open,
  onClose,
  defaultDate,
  existingItems,
  onImported,
}) => {
  const uid = useId();
  const [text, setText] = useState('');
  const [fallbackDate, setFallbackDate] = useState(defaultDate);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (open) {
      setFallbackDate(defaultDate);
      setMsg('');
    }
  }, [open, defaultDate]);

  const parsed = useMemo(
    () => (text.trim() ? parsePastedSchedule(text, fallbackDate, undefined, getPersonalDictionary()) : { entries: [] as ParsedEntry[], ignoredLines: [] }),
    [text, fallbackDate]
  );

  const existingKeys = useMemo(
    () => new Set(existingItems.map((it) => dupKey(it.date, it.isTBD ? '' : it.startTime, it.title))),
    [existingItems]
  );
  const isDup = (e: ParsedEntry) => existingKeys.has(dupKey(e.date, e.timeOk ? e.startTime : '', e.title));

  // 重新解析時，預設勾選全部（重複的預設不勾）
  useEffect(() => {
    setUnchecked(new Set(parsed.entries.filter(isDup).map((e) => e.key)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed, existingKeys]);

  const selected = parsed.entries.filter((e) => !unchecked.has(e.key));
  const pendingCount = parsed.entries.filter((e) => !e.timeOk && !e.explicitTbd).length;

  const groups = useMemo(() => {
    const map = new Map<string, ParsedEntry[]>();
    parsed.entries.forEach((e) => {
      const arr = map.get(e.date) || [];
      arr.push(e);
      map.set(e.date, arr);
    });
    return Array.from(map.entries());
  }, [parsed]);

  const toggle = (key: string) =>
    setUnchecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const pasteFromClipboard = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t.trim()) setText(t);
      else setMsg('剪貼簿是空的，請長按下方輸入框貼上');
    } catch {
      setMsg('瀏覽器不允許讀取剪貼簿，請長按下方輸入框選「貼上」');
    }
  };

  const handleImport = async () => {
    if (selected.length === 0) return;
    setSaving(true);
    try {
      const byDate = new Map<string, ScheduleItem[]>();
      const base = Date.now();
      selected.forEach((e, idx) => {
        const item = { ...entryToScheduleItem(e, 100000 + idx * 10), createdAt: base + idx, updatedAt: base + idx };
        const arr = byDate.get(e.date) || [];
        arr.push(item);
        byDate.set(e.date, arr);
      });
      for (const [date, list] of byDate) {
        await batchSaveDayItems(date, list);
      }
      const dates = Array.from(byDate.keys()).sort();
      setText('');
      onImported({ count: selected.length, dates });
      onClose();
    } catch {
      setMsg('❌ 匯入失敗，請檢查網路後再試一次');
    } finally {
      setSaving(false);
    }
  };

  const timeText = (e: ParsedEntry) => {
    if (e.timeOk) return e.endTime ? `${e.startTime}-${e.endTime}` : e.startTime;
    return '';
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="📋 貼上既有訊息"
      subtitle="把別人整理好的會議／行程文字貼進來，自動拆成各筆並依日期、時間排序"
      maxWidthClass="w-full max-w-2xl"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={selected.length === 0 || saving}
            className="min-h-[48px] rounded-xl bg-emerald-600 px-5 text-base font-extrabold text-white disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {saving ? '匯入中…' : `匯入 ${selected.length} 筆`}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <label htmlFor={`${uid}-date`} className="text-sm font-bold text-slate-700">
            沒寫日期的歸到
            <input
              id={`${uid}-date`}
              type="date"
              value={fallbackDate}
              onChange={(e) => e.target.value && setFallbackDate(e.target.value)}
              className="ml-2 min-h-[44px] rounded-xl border border-slate-400 px-2 font-mono text-base"
            />
          </label>
          <button
            type="button"
            onClick={pasteFromClipboard}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 text-sm font-bold text-slate-700"
          >
            <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
            從剪貼簿貼上
          </button>
        </div>

        <div>
          <label htmlFor={`${uid}-text`} className="mb-1 block text-sm font-extrabold text-slate-900">
            貼上文字
          </label>
          <textarea
            id={`${uid}-text`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            placeholder={'例如：\n12/12（四）\n0830-1000 週工作協調會 甲營區 會議室\n主持人：主任\n下午2點 甲單位 器材保養\n晚上 幹部座談（時間另行通知）'}
            className="w-full rounded-xl border border-slate-400 p-3 text-base leading-relaxed"
          />
          {msg && (
            <p role="alert" className="mt-1 text-sm font-bold text-rose-700">
              {msg}
            </p>
          )}
        </div>

        {text.trim() && (
          <section aria-label="拆解結果預覽" className="space-y-2">
            <p role="status" className="text-sm font-bold text-slate-800">
              認出 <strong className="text-emerald-700">{parsed.entries.length}</strong> 筆
              {pendingCount > 0 && (
                <>
                  ，其中 <strong className="text-amber-700">{pendingCount}</strong> 筆時間待定（可先匯入上表，確定後再補時間）
                </>
              )}
            </p>
            {parsed.entries.length === 0 && (
              <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                沒有認出任何行程。建議一行寫一筆，或用 1. 2. 3. 編號分筆。
              </p>
            )}
            {groups.map(([date, list]) => (
              <div key={date} className="space-y-1.5">
                <h3 className="text-sm font-extrabold text-slate-700">{dayjs(date).format('MM/DD（dd）')}</h3>
                <ul className="space-y-1.5">
                  {list.map((e) => {
                    const checked = !unchecked.has(e.key);
                    const t = timeText(e);
                    const dup = isDup(e);
                    const badges = detectRoleTiersFromTexts([e.host, ...e.attendees, e.convenorName]).map(
                      (tier) => ROLE_BADGE_META[tier]
                    );
                    return (
                      <li key={e.key}>
                        <label
                          className={`flex min-h-[48px] cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 ${
                            checked ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200 bg-white opacity-70'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggle(e.key)}
                            className="mt-1 h-5 w-5 shrink-0 accent-emerald-600"
                          />
                          <span className="min-w-0 flex-1 text-sm">
                            <span className="flex flex-wrap items-center gap-1.5">
                              {t ? (
                                <span className="font-mono text-sm font-extrabold text-slate-900">{t}</span>
                              ) : (
                                <span className="font-mono text-sm font-extrabold text-amber-700">
                                  待定{e.rawTime ? `（原文：${e.rawTime}）` : ''}
                                </span>
                              )}
                              {dup && <span className="text-xs font-bold text-rose-700">（工管表已有）</span>}
                            </span>
                            <span className="mt-0.5 block font-bold text-slate-900">
                              {stripScheduleEmojis(e.title).trim()}
                              {badges.map((b) => (
                                <em key={b.tier} className={`ops-role-badge ${b.cls}`}>
                                  {b.label}
                                </em>
                              ))}
                            </span>
                            {e.locations.length > 0 && (
                              <span className="block text-xs text-slate-600">
                                地點：{e.locations.map((x) => stripScheduleEmojis(x).trim()).filter(Boolean).join(' → ')}
                              </span>
                            )}
                            {(e.host || e.convenorName) && (
                              <span className="block text-xs text-slate-600">
                                {e.host && `主持：${stripScheduleEmojis(e.host).trim()}`}
                                {e.host && e.convenorName && '｜'}
                                {e.convenorName && `承辦：${stripScheduleEmojis(e.convenorName).trim()}`}
                              </span>
                            )}
                            {e.remarkLines.length > 0 && (
                              <span className="block truncate text-xs text-slate-500">
                                備註：{stripScheduleEmojis(e.remarkLines.join(' ')).trim()}
                              </span>
                            )}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {parsed.ignoredLines.length > 0 && (
              <details className="rounded-xl bg-slate-50 p-2.5 text-xs text-slate-600">
                <summary className="min-h-[32px] cursor-pointer font-bold">略過 {parsed.ignoredLines.length} 行（標題、統計、留守名單等）</summary>
                <pre className="mt-1 whitespace-pre-wrap font-sans">{parsed.ignoredLines.join('\n')}</pre>
              </details>
            )}
          </section>
        )}
      </div>
    </ModalDialog>
  );
};
