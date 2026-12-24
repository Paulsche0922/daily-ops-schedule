import React from 'react';
import { CalendarDays, PlusCircle, Star } from 'lucide-react';
import SlidePill from './SlidePill';

export type ActiveTab = 'board' | 'add' | 'favorites';

interface BottomNavProps {
  activeTab: ActiveTab;
  onChangeTab: (tab: ActiveTab) => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onChangeTab }) => {
  const navItems: {
    id: ActiveTab;
    label: string;
    shortLabel: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = [
    {
      id: 'board',
      label: '工管表',
      shortLabel: '工管表',
      icon: <CalendarDays className="h-[18px] w-[18px]" aria-hidden="true" />,
    },
    {
      id: 'add',
      label: '新增行程',
      shortLabel: '新增',
      icon: <PlusCircle className="h-[18px] w-[18px]" aria-hidden="true" />,
    },
    {
      id: 'favorites',
      label: '常用儲存',
      shortLabel: '常用',
      icon: <Star className="h-[18px] w-[18px]" aria-hidden="true" />,
    },
  ];

  return (
    <>
      {/* 頂部系統品牌列 */}
      <header data-board={activeTab === 'board'} className="ops-top-nav sticky top-0 z-30 print:hidden">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-3 py-2 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <img src="./favicon.svg" alt="" className="h-9 w-9 shrink-0 rounded-lg shadow-sm" aria-hidden="true" />
            <div className="min-w-0">
              <div className="truncate text-sm font-extrabold tracking-wide text-white sm:text-[15px]">
                每日工管表系統
              </div>
              <div className="ops-top-nav-sub truncate text-[11px]">
                時刻軌排序・會議勤務合一・一鍵輸出
              </div>
            </div>
          </div>

          {/* 桌面版三大主分頁切換列 */}
          <nav aria-label="桌面主選單" className="relative hidden items-center gap-1 rounded-xl bg-white/10 p-1 md:flex">
            <SlidePill active='[aria-current="page"]' on={activeTab} className="rounded-lg bg-white shadow-sm" />
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  id={`desktop-nav-${item.id}`}
                  type="button"
                  onClick={() => onChangeTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-sm font-bold transition ${
                    active
                      ? 'text-[#0e2233]'
                      : 'text-[#b7c9d8] hover:bg-white/10 hover:text-white'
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
        </div>
      </header>

      {/* 手機底部固定三大主畫面導覽列 */}
      <nav
        data-board={activeTab === 'board'}
        aria-label="行動主選單"
        className="ops-mobile-nav pb-safe fixed inset-x-0 bottom-0 z-30 backdrop-blur md:hidden print:hidden"
      >
        <div className="relative grid grid-cols-3 gap-1 px-2 pt-1.5">
          <SlidePill active='[aria-current="page"]' on={activeTab} className="ops-nav-pill rounded-xl" />
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                id={`mobile-nav-${item.id}`}
                type="button"
                onClick={() => onChangeTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`ops-mobile-nav-btn relative flex min-h-[48px] flex-col items-center justify-center rounded-xl px-2 py-1 text-xs font-bold transition ${
                  active ? 'is-active' : ''
                }`}
              >
                <div className="relative flex items-center justify-center">
                  {item.icon}
                  {item.badge !== undefined && (
                    <span className="absolute -right-3.5 -top-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-bold leading-4 text-white">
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
