import React, { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { CheckCircle2, Cloud, HardDrive, Link2, Trash2 } from 'lucide-react';
import { BottomNav, type ActiveTab } from './components/BottomNav';
import { ModalDialog } from './components/ModalDialog';
import {
  buildCloudShareUrl,
  getActiveFirebaseConfig,
  isCloudConnected,
  parseFirebaseConfigInput,
  saveRuntimeFirebaseConfig,
  subscribeFirebaseMode,
} from './lib/firebase';
import { AdminConsole } from './pages/AdminConsole';
import { HomeBoard } from './pages/HomeBoard';
import { SubmitPage } from './pages/SubmitPage';
import { subscribeDateRangeSummaries } from './services/storageService';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [cloudConnected, setCloudConnected] = useState<boolean>(() => isCloudConnected());
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [configInput, setConfigInput] = useState('');
  const [configFeedback, setConfigFeedback] = useState('');
  const [pendingTotal, setPendingTotal] = useState(0);

  const rollingWeekDates = useMemo(() => {
    const arr: string[] = [];
    for (let i = -1; i <= 6; i += 1) {
      arr.push(dayjs().add(i, 'day').format('YYYY-MM-DD'));
    }
    return arr;
  }, []);

  useEffect(() => {
    return subscribeFirebaseMode(() => {
      setCloudConnected(isCloudConnected());
    });
  }, []);

  useEffect(() => {
    return subscribeDateRangeSummaries(rollingWeekDates, (map) => {
      const sum = Object.values(map).reduce((acc, item) => acc + item.pendingCount, 0);
      setPendingTotal(sum);
    });
  }, [rollingWeekDates]);

  useEffect(() => {
    const titleMap: Record<ActiveTab, string> = {
      home: '首頁看板與歷史查詢｜每日工管表系統',
      submit: '明日行程快選回報｜每日工管表系統',
      admin: '綜整人 7 日工作台｜每日工管表系統',
    };
    document.title = titleMap[activeTab];
  }, [activeTab]);

  const activeCfgInfo = getActiveFirebaseConfig();

  const handleOpenCloudModal = () => {
    const { config } = getActiveFirebaseConfig();
    setConfigInput(config ? JSON.stringify(config, null, 2) : '');
    setConfigFeedback('');
    setCloudModalOpen(true);
  };

  const handleSaveCloudConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseFirebaseConfigInput(configInput);
    if (!parsed) {
      setConfigFeedback('❌ 格式無法解析，請確認包含 apiKey、projectId 與 appId');
      return;
    }
    await saveRuntimeFirebaseConfig(parsed);
    setCloudConnected(isCloudConnected());
    setConfigFeedback(`✅ 已成功連線至 Firebase 專案「${parsed.projectId}」即時同步模式！`);
  };

  const handleCopyShareLink = async () => {
    const { config } = getActiveFirebaseConfig();
    if (!config) return;
    const shareUrl = buildCloudShareUrl(config);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setConfigFeedback('🔗 已複製「全營一鍵自動連雲端專屬網址」！貼到 LINE 群組，同仁點開即自動完成連線設定！');
    } catch {
      setConfigFeedback(shareUrl);
    }
  };

  const handleClearRuntimeConfig = async () => {
    await saveRuntimeFirebaseConfig(null);
    setConfigInput('');
    setCloudConnected(isCloudConnected());
    setConfigFeedback('已清除瀏覽器自訂設定，回復預設環境變數或本地備援模式。');
  };

  return (
    <div id="app-shell" className="min-h-dvh w-full max-w-full overflow-x-hidden bg-slate-50">
      <a href="#main-content" className="visually-hidden">
        跳至主要內容區
      </a>

      <BottomNav
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        cloudConnected={cloudConnected}
        pendingTotal={pendingTotal}
        onOpenCloudModal={handleOpenCloudModal}
      />

      <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-3 py-4 sm:px-6 sm:py-6">
        {activeTab === 'home' && <HomeBoard />}
        {activeTab === 'submit' && <SubmitPage />}
        {activeTab === 'admin' && <AdminConsole />}
      </main>

      {/* ⚙️ 雲端連線設定彈窗（支援貼上 Firebase Config JSON 或 JS 片段即時切換雲端同步） */}
      <ModalDialog
        open={cloudModalOpen}
        onClose={() => setCloudModalOpen(false)}
        title="⚙️ 雲端資料庫連線設定 (Firebase Firestore)"
        subtitle="內建雙模儲存架構：未設定金鑰時以本機資料庫完整運作；貼上 Firebase Web SDK 設定即刻切換跨手機即時同步"
        maxWidthClass="w-full max-w-xl"
      >
        <form onSubmit={handleSaveCloudConfig} className="space-y-4">
          <div
            className={`flex items-center gap-2.5 rounded-xl border p-3 text-xs font-bold sm:text-sm ${
              cloudConnected
                ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                : 'border-amber-200 bg-amber-50 text-amber-950'
            }`}
          >
            {cloudConnected ? (
              <>
                <Cloud className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>
                  目前狀態：已連線雲端專案「{activeCfgInfo.config?.projectId}」（來源：
                  {activeCfgInfo.source === 'env' ? '.env 內建金鑰' : '瀏覽器動態設定'}）
                </span>
              </>
            ) : (
              <>
                <HardDrive className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
                <span>目前狀態：LocalStorage 本地備援模擬模式（單機完整可用）</span>
              </>
            )}
          </div>

          <div>
            <label htmlFor="firebase-cfg-textarea" className="mb-1 block text-xs font-bold text-slate-700">
              貼上 Firebase Web App Config（支援 JSON 或 const firebaseConfig = &#123;...&#125; 片段）
            </label>
            <textarea
              id="firebase-cfg-textarea"
              rows={7}
              value={configInput}
              onChange={(e) => setConfigInput(e.target.value)}
              spellCheck={false}
              placeholder={`{\n  "apiKey": "AIzaSy...",\n  "authDomain": "your-project.firebaseapp.com",\n  "projectId": "your-project",\n  "appId": "1:123456789:web:abcdef"\n}`}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:bg-white"
            />
          </div>

          {cloudConnected && activeCfgInfo.config && (
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-extrabold text-indigo-900 hover:bg-indigo-100"
            >
              <Link2 className="h-4 w-4 text-indigo-600" aria-hidden="true" />
              <span>🔗 一鍵複製「全營共用雲端專屬網址」（傳至 LINE 群組免逐機設定）</span>
            </button>
          )}

          {configFeedback && (
            <p role="status" className="text-xs font-bold text-emerald-800">
              {configFeedback}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {activeCfgInfo.source === 'runtime' ? (
              <button
                type="button"
                onClick={handleClearRuntimeConfig}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-100"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                清除自訂連線設定
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCloudModalOpen(false)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700"
              >
                關閉
              </button>
              <button
                type="submit"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-700"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                套用並連線雲端
              </button>
            </div>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

export default App;
