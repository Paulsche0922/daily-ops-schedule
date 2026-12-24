import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';
import { BottomNav, type ActiveTab } from './components/BottomNav';
import { AddPage } from './pages/AddPage';
import { BoardPage } from './pages/BoardPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { clearStashedDrafts, type FavReturn } from './utils/favBridge';

export type OpsTheme = 'day' | 'night';
const THEME_STORAGE_KEY = 'ops.board.theme';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('board');
  /** 從表單或工管表進入常用儲存時，記住要返回的位置 */
  const [favReturn, setFavReturn] = useState<FavReturn | null>(null);
  const [opsTheme, setOpsTheme] = useState<OpsTheme>(() => {
    try {
      return window.localStorage.getItem(THEME_STORAGE_KEY) === 'night' ? 'night' : 'day';
    } catch {
      return 'day';
    }
  });

  const switchTheme = () => {
    setOpsTheme((prev) => {
      const next: OpsTheme = prev === 'day' ? 'night' : 'day';
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        /* 私密瀏覽 */
      }
      return next;
    });
  };

  /** 日夜切換：新顏色從按鈕位置像水波一樣漫開；不支援或開了「減少動態」就直接換 */
  const toggleTheme = () => {
    const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
    const btn = document.querySelector('.ops-theme-btn')?.getBoundingClientRect();
    if (!doc.startViewTransition || !btn || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      switchTheme();
      return;
    }
    const x = btn.left + btn.width / 2;
    const y = btn.top + btn.height / 2;
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    document.documentElement.classList.add('ops-theme-wave');
    const done = () => document.documentElement.classList.remove('ops-theme-wave');
    doc.startViewTransition(() => flushSync(switchTheme)).ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 480, easing: 'cubic-bezier(.4, 0, .2, 1)', pseudoElement: '::view-transition-new(root)' }
      ).finished.then(done, done);
    }, done);
  };

  useEffect(() => {
    document.documentElement.dataset.opsTheme = opsTheme;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) {
      meta.content = opsTheme === 'night' ? '#08111a' : '#0e2233';
    }
  }, [opsTheme]);

  const openFavorites = (where: FavReturn) => {
    setFavReturn(where);
    setActiveTab('favorites');
    window.scrollTo({ top: 0 });
  };
  const backFromFavorites = () => {
    setActiveTab(favReturn === 'add' ? 'add' : 'board');
    setFavReturn(null);
  };
  const changeTab = (t: ActiveTab) => {
    setFavReturn(null);
    setActiveTab(t);
  };
  const [boardDate, setBoardDateRaw] = useState<string>(() => dayjs().format('YYYY-MM-DD'));
  const enterTimer = useRef(0);
  /** 換日期時，行程從前進的方向滑進來（往後翻從右邊、往前翻從左邊） */
  const setBoardDate = (next: string) => {
    const root = document.documentElement;
    root.style.setProperty('--enter-x', next === boardDate ? '0px' : next > boardDate ? '36px' : '-36px');
    window.clearTimeout(enterTimer.current);
    enterTimer.current = window.setTimeout(() => root.style.setProperty('--enter-x', '0px'), 900);
    setBoardDateRaw(next);
  };

  useEffect(() => {
    const titleMap: Record<ActiveTab, string> = {
      board: '工管表｜每日工管表系統',
      add: '新增行程／會議｜每日工管表系統',
      favorites: '常用儲存｜每日工管表系統',
    };
    document.title = titleMap[activeTab];
  }, [activeTab]);

  return (
    <div id="app-shell" data-ops-theme={opsTheme} className="ops-shell min-h-dvh w-full max-w-full">
      <a href="#main-content" className="visually-hidden">
        跳至主要內容區
      </a>

      <BottomNav activeTab={activeTab} onChangeTab={changeTab} />

      <main
        id="main-content"
        tabIndex={-1}
        className={`mx-auto px-3 py-4 pb-28 sm:px-6 sm:py-5 md:pb-10 print:max-w-none print:p-0 ${
          activeTab === 'board' ? 'max-w-6xl' : 'max-w-5xl'
        }`}
      >
        {activeTab === 'board' && (
          <BoardPage
            onNavigate={changeTab}
            selectedDate={boardDate}
            onChangeDate={setBoardDate}
            onOpenFavorites={openFavorites}
            theme={opsTheme}
            onToggleTheme={toggleTheme}
          />
        )}
        {activeTab === 'add' && (
          <AddPage
            selectedDate={boardDate}
            onChangeDate={setBoardDate}
            onOpenFavorites={openFavorites}
            onGoBoard={(d) => {
              setBoardDate(d);
              setActiveTab('board');
            }}
          />
        )}
        {activeTab === 'favorites' && (
          <FavoritesPage
            pickFor={favReturn}
            defaultTargetDate={boardDate}
            onBack={backFromFavorites}
            onBatchScheduled={(targetDate) => {
              clearStashedDrafts();
              setBoardDate(targetDate);
              setFavReturn(null);
              setActiveTab('board');
              window.scrollTo({ top: 0 });
            }}
          />
        )}
      </main>
    </div>
  );
}

export default App;
