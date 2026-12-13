import { useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { BottomNav, type ActiveTab } from './components/BottomNav';
import { AddPage } from './pages/AddPage';
import { BoardPage } from './pages/BoardPage';
import { FavoritesPage } from './pages/FavoritesPage';
import type { FavReturn } from './utils/favBridge';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('board');
  /** 從表單按「＋常用」進入常用儲存時，記住要帶回哪個表單 */
  const [favReturn, setFavReturn] = useState<FavReturn | null>(null);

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
  const [boardDate, setBoardDate] = useState<string>(() => dayjs().format('YYYY-MM-DD'));

  useEffect(() => {
    const titleMap: Record<ActiveTab, string> = {
      board: '工管表｜每日工管表系統',
      add: '新增行程／會議｜每日工管表系統',
      favorites: '常用儲存｜每日工管表系統',
    };
    document.title = titleMap[activeTab];
  }, [activeTab]);

  return (
    <div id="app-shell" className="min-h-dvh w-full max-w-full bg-slate-50">
      <a href="#main-content" className="visually-hidden">
        跳至主要內容區
      </a>

      <BottomNav activeTab={activeTab} onChangeTab={changeTab} />

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-5xl px-3 py-4 pb-28 sm:px-6 sm:py-6 md:pb-8 print:max-w-none print:p-0"
      >
        {activeTab === 'board' && (
          <BoardPage selectedDate={boardDate} onChangeDate={setBoardDate} onOpenFavorites={openFavorites} />
        )}
        {activeTab === 'add' && (
          <AddPage
            onOpenFavorites={openFavorites}
            onGoBoard={(d) => {
              setBoardDate(d);
              setActiveTab('board');
            }}
          />
        )}
        {activeTab === 'favorites' && (
          <FavoritesPage pickFor={favReturn} onPicked={backFromFavorites} onBack={backFromFavorites} />
        )}
      </main>
    </div>
  );
}

export default App;
