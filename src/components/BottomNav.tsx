import React from 'react';
import { CalendarDays, Cloud, HardDrive, PlusCircle, Settings, Star } from 'lucide-react';

export type ActiveTab = 'board' | 'add' | 'favorites';

interface BottomNavProps {
  activeTab: ActiveTab;
  onChangeTab: (tab: ActiveTab) => void;
  cloudConnected: boolean;
  onOpenCloudModal: () => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onChangeTab,
  cloudConnected,
  onOpenCloudModal,
}) => {
  const navItems: {
    id: ActiveTab;
    label: string;
    shortLabel: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = [
    {
      id: 'board',
      label: '📅 工管表',
      shortLabel: '工管表',
      icon: <CalendarDays className="h-5 w-5" aria-hidden="true" />,
    },
    {
      id: 'add',
      label: '➕ 新增',
      shortLabel: '新增',
      icon: <PlusCircle className="h-5 w-5" aria-hidden="true" />,
    },
    {
      id: 'favorites',
      label: '⭐ 常用',
      shortLabel: '常用',
      icon: <Star className="h-5 w-5" aria-hidden="true" />,
    },
  ];

  return (
    <>
      {/* 頂部系統品牌與雲端連線狀態列 */}
      <header className="sticky top-0 z-30 print:hidden border-b border-slate-800 bg-ops-900 text-white shadow-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 font-mono text-sm font-bold tracking-tight text-white shadow-sm">
              OPS
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-bold tracking-tight sm:text-base">
                每日工管表系統
              </div>
              <div className="truncate text-xs text-slate-300">
                時間自動排序・會議行程合一・一鍵輸出
              </div>
            </div>
          </div>

          {/* 桌面版三大主分頁切換列 */}
          <nav aria-label="桌面主選單" className="hidden items-center gap-1.5 md:flex">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  id={`desktop-nav-${item.id}`}
                  type="button"
                  onClick={() => onChangeTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                    active
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.badge !== undefined && (
                    <span className="ml-0.5 inline-flex min-w-[20px] items-center justify-center rounded-full bg-amber-400 px-1.5 py-0.5 text-xs font-bold text-slate-950">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* 雲端連線設定按鈕 */}
          <button
            id="btn-cloud-config"
            type="button"
            onClick={onOpenCloudModal}
            className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition sm:text-sm ${
              cloudConnected
                ? 'border-emerald-500/40 bg-emerald-950/70 text-emerald-200 hover:bg-emerald-900/80'
                : 'border-amber-500/40 bg-slate-800 text-amber-200 hover:bg-slate-700'
            }`}
          >
            {cloudConnected ? (
              <Cloud className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            ) : (
              <HardDrive className="h-4 w-4 text-amber-400" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {cloudConnected ? '雲端即時同步中' : '本地備援模式'}
            </span>
            <Settings className="h-4 w-4 opacity-80" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* 手機底部固定三大主畫面導覽列 */}
      <nav
        aria-label="行動主選單"
        className="pb-safe print:hidden fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur md:hidden"
      >
        <div className="grid grid-cols-3 gap-1 px-2 pt-1.5">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                id={`mobile-nav-${item.id}`}
                type="button"
                onClick={() => onChangeTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-[48px] flex-col items-center justify-center rounded-xl px-2 py-1 text-xs font-bold transition ${
                  active
                    ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <div className="relative flex items-center justify-center">
                  {item.icon}
                  {item.badge !== undefined && (
                    <span className="absolute -right-3.5 -top-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold leading-4 text-white">
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="mt-0.5">{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
