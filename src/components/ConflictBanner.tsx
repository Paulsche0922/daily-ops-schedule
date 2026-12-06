import React, { useState } from 'react';
import { AlertTriangle, Check, Copy, Info, PlusCircle, ShieldAlert } from 'lucide-react';
import type { ConflictIssue } from '../types/schedule';

interface ConflictBannerProps {
  issues: ConflictIssue[];
  onQuickAddLunchBox?: (targetItemId?: string) => void;
  compact?: boolean;
}

export const ConflictBanner: React.FC<ConflictBannerProps> = ({
  issues,
  onQuickAddLunchBox,
  compact = false,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (issues.length === 0) return null;

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warning').length;

  const handleCopyMessage = async (issue: ConflictIssue) => {
    if (!issue.coordinationMessage) return;
    try {
      await navigator.clipboard.writeText(issue.coordinationMessage);
      setCopiedId(issue.id);
      setTimeout(() => setCopiedId((prev) => (prev === issue.id ? null : prev)), 2200);
    } catch {
      // ignore clipboard fallback
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-2xl border p-3.5 sm:p-4 ${
        errorCount > 0
          ? 'border-red-200 bg-red-50/90 text-red-950'
          : warnCount > 0
            ? 'border-amber-200 bg-amber-50/90 text-amber-950'
            : 'border-sky-200 bg-sky-50/90 text-sky-950'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold">
          {errorCount > 0 ? (
            <ShieldAlert className="h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
          ) : warnCount > 0 ? (
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
          ) : (
            <Info className="h-5 w-5 shrink-0 text-sky-600" aria-hidden="true" />
          )}
          <span className="text-sm sm:text-base">
            即時防撞與抓漏雷達：共偵測到 {issues.length} 項提醒
            {errorCount > 0 && `（含 ${errorCount} 項重疊撞期）`}
          </span>
        </div>
      </div>

      <div className={`mt-2.5 space-y-2 ${compact ? 'max-h-60 overflow-y-auto' : ''}`}>
        {issues.map((issue) => {
          const isCopied = copiedId === issue.id;
          const badgeColors =
            issue.severity === 'error'
              ? 'border-red-200 bg-white text-red-900'
              : issue.severity === 'warning'
                ? 'border-amber-200 bg-white text-amber-900'
                : 'border-sky-200 bg-white text-sky-900';

          return (
            <div
              key={issue.id}
              className={`flex flex-col justify-between gap-2 rounded-xl border p-3 sm:flex-row sm:items-center ${badgeColors}`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
                  <span>
                    {issue.severity === 'error'
                      ? '🚨'
                      : issue.type === 'travel_buffer'
                        ? '🛣️'
                        : '⚠️'}
                  </span>
                  <span>{issue.title}</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600 sm:text-sm">{issue.detail}</p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {issue.coordinationMessage && (
                  <button
                    type="button"
                    onClick={() => handleCopyMessage(issue)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 transition hover:bg-slate-100"
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                        <span className="text-emerald-700">已複製協調詞</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4 text-slate-600" aria-hidden="true" />
                        <span>💬 複製協調訊息</span>
                      </>
                    )}
                  </button>
                )}

                {issue.quickFixType === 'add_lunch_box' && onQuickAddLunchBox && (
                  <button
                    type="button"
                    onClick={() => onQuickAddLunchBox(issue.targetItemId)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-amber-700"
                  >
                    <PlusCircle className="h-4 w-4" aria-hidden="true" />
                    <span>➕ 一鍵補建 1050 便當運送</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
