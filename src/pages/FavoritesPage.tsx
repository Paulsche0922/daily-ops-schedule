import React, { useEffect, useState } from 'react';
import { ArrowLeft, Copy, CornerDownLeft, Trash2, Upload } from 'lucide-react';
import {
  exportDictionaryBackupCode,
  findLegacyDefaults,
  getCarryOptions,
  getPersonalDictionary,
  importDictionaryBackupCode,
  parseOptionLines,
  removeLegacyDefaults,
  removeSavedItem,
  setDictOptionList,
  setDictPeopleNames,
  setDictPlates,
  subscribePersonalDictionary,
} from '../services/personalDictService';
import type { PersonalDictionary } from '../types/schedule';
import { copyText } from '../utils/clipboard';
import { setPendingPick, type FavPick, type FavReturn } from '../utils/favBridge';
import { KIND_META } from '../utils/unified';

type Tab = 'people' | 'vehicles' | 'locations' | 'carry' | 'items';

const addBtnCls =
  'inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white hover:bg-emerald-700';
const delBtnCls =
  'inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-sm font-bold text-red-700 hover:bg-red-50';

/** 🗂 下拉選項：貼上多行文字（一行一個），存檔後各表單的下拉選單就會出現這些選項 */
const OptionListEditor: React.FC<{
  id: string;
  label: string;
  hint: string;
  placeholder: string;
  saved: string[];
  onSave: (list: string[]) => void;
  upper?: boolean;
}> = ({ id, label, hint, placeholder, saved, onSave, upper }) => {
  const [text, setText] = useState(saved.join('\n'));
  const savedText = saved.join('\n');
  useEffect(() => setText(savedText), [savedText]);
  const preview = parseOptionLines(upper ? text.toUpperCase() : text);
  const dirty = preview.join('\n') !== savedText;
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-base font-extrabold text-slate-900">
          {label}
        </label>
        <span className="text-xs font-bold text-slate-500">目前 {saved.length} 個選項</span>
      </div>
      <p id={`${id}-hint`} className="text-xs text-slate-600">
        {hint}
      </p>
      <textarea
        id={id}
        rows={6}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-describedby={`${id}-hint`}
        placeholder={placeholder}
        autoCapitalize={upper ? 'characters' : undefined}
        spellCheck={false}
        className={`min-h-[140px] w-full rounded-xl border border-slate-400 bg-white p-3 text-base leading-relaxed text-slate-900 placeholder:text-slate-400 ${
          upper ? 'font-mono uppercase' : ''
        }`}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => onSave(preview)} disabled={!dirty} className={`${addBtnCls} disabled:opacity-50`}>
          💾 存檔（{preview.length} 個）
        </button>
        {dirty && <span className="text-xs font-bold text-amber-700">尚未存檔</span>}
      </div>
    </div>
  );
};

const ListRow: React.FC<{
  children: React.ReactNode;
  onDelete: () => void;
  label: string;
  pickText?: string;
  onPick?: () => void;
}> = ({ children, onDelete, label, pickText, onPick }) => (
  <li className="rounded-xl border border-slate-200 bg-white px-3 py-2">
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0 flex-1 break-words text-sm">{children}</div>
      <button type="button" onClick={onDelete} aria-label={`刪除 ${label}`} className={delBtnCls}>
        <Trash2 className="h-4 w-4" aria-hidden="true" />
        刪除
      </button>
    </div>
    {pickText && onPick && (
      <div className="mt-1.5">
        <button
          type="button"
          onClick={onPick}
          aria-label={`${pickText}：${label}`}
          className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-amber-400 px-3.5 text-sm font-extrabold text-amber-950 hover:bg-amber-300"
        >
          <CornerDownLeft className="h-4 w-4" aria-hidden="true" />
          {pickText}
        </button>
      </div>
    )}
  </li>
);

interface FavoritesPageProps {
  /** 從新增表單按「＋常用」進來：可挑一筆常用行程帶回表單 */
  pickFor?: FavReturn | null;
  onPicked?: () => void;
  onBack?: () => void;
}

export const FavoritesPage: React.FC<FavoritesPageProps> = ({ pickFor = null, onPicked, onBack }) => {
  const [dict, setDict] = useState<PersonalDictionary>(() => getPersonalDictionary());
  const [tab, setTab] = useState<Tab>(() => (pickFor && (getPersonalDictionary().savedItems || []).length ? 'items' : 'people'));
  const picking = Boolean(pickFor);
  const handlePick = (p: FavPick) => {
    setPendingPick(p);
    onPicked?.();
  };
  const [msg, setMsg] = useState('');
  const [importCode, setImportCode] = useState('');
  const [legacyConfirm, setLegacyConfirm] = useState(false);

  useEffect(() => subscribePersonalDictionary(() => setDict(getPersonalDictionary())), []);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(''), 2400);
  };

  const peopleNames = dict.people.map((p) => p.rankName);
  const plates = dict.vehicles.map((v) => v.plate);
  const carryOptions = getCarryOptions(dict);
  const campOptions = dict.camps || [];
  const unitOptions = dict.units || [];
  const typeOptions = dict.vehicleTypes || [];

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'people', label: '👤 人員', count: peopleNames.length + unitOptions.length },
    { id: 'vehicles', label: '🚗 車輛', count: plates.length + typeOptions.length },
    { id: 'locations', label: '📍 地點', count: dict.locations.length + campOptions.length },
    { id: 'carry', label: '🎒 物品', count: carryOptions.length },
    { id: 'items', label: '⭐ 常用行程', count: dict.savedItems?.length || 0 },
  ];
  const legacy = findLegacyDefaults(dict);
  const saveMsg = (name: string, n: number) => flash(`已存檔${name} ${n} 個`);

  return (
    <div className="space-y-3 pb-28 md:pb-10">
      {picking && (
        <section
          aria-label="挑選常用帶回表單"
          className="sticky top-[3.6rem] z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 shadow-card"
        >
          <p className="text-sm font-extrabold text-amber-950">
            在「⭐ 常用行程」挑一筆按「帶入整筆」，會自動回到剛才的表單（已填的內容都還在）。人員、車輛、地點、物品存檔後，回表單就能從下拉選單選。
          </p>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            返回表單
          </button>
        </section>
      )}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">⭐ 常用儲存</h1>
        <p className="text-sm text-slate-600">
          人員、車輛、地點、物品都是<strong>下拉選項清單</strong>：一行一個，可直接貼上多行文字，存檔後新增／編輯行程的下拉選單就會出現。常用行程可一次帶入整筆。
        </p>
        <div role="group" aria-label="常用分類" className="mt-3 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`min-h-[48px] rounded-xl px-2 text-sm font-bold ${
                tab === t.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.label}
              <span className="ml-1 font-mono text-xs opacity-75">{t.count}</span>
            </button>
          ))}
        </div>
        <p role="status" className="mt-2 min-h-[1.25rem] text-sm font-bold text-emerald-700">
          {msg}
        </p>
      </section>

      {/* 舊版內建範例（只在本機還有時顯示） */}
      {legacy.total > 0 && (
        <section aria-label="清除舊內建範例" className="space-y-2 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-amber-950">
          <p className="text-sm font-extrabold">🧹 這支手機還留著 {legacy.total} 筆舊版內建範例</p>
          <p className="text-xs">
            是舊版第一次開啟時自動放進來的示範資料。清除只影響這支手機，你自己新增的資料不會被刪。
          </p>
          {legacyConfirm ? (
            <>
              <ul className="list-disc space-y-0.5 pl-5 text-sm">
                {legacy.people.length > 0 && <li>人員：{legacy.people.join('、')}</li>}
                {legacy.vehicles.length > 0 && <li>車輛：{legacy.vehicles.join('、')}</li>}
                {legacy.locations.length > 0 && <li>地點：{legacy.locations.join('、')}</li>}
                {legacy.carry.length > 0 && <li>物品：{legacy.carry.join('、')}</li>}
                {legacy.savedItems.length > 0 && <li>行程：{legacy.savedItems.join('、')}</li>}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const n = removeLegacyDefaults();
                    setLegacyConfirm(false);
                    flash(`已清除 ${n} 筆舊內建範例`);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-red-600 px-4 text-sm font-extrabold text-white hover:bg-red-700"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  確認清除以上 {legacy.total} 筆
                </button>
                <button
                  type="button"
                  onClick={() => setLegacyConfirm(false)}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700"
                >
                  取消
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setLegacyConfirm(true)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border-2 border-amber-400 bg-white px-4 text-sm font-extrabold text-amber-900 hover:bg-amber-100"
            >
              🧹 清除舊內建範例
            </button>
          )}
        </section>
      )}

      {/* 人員 */}
      {tab === 'people' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <OptionListEditor
            id="fav-opt-people"
            label="👤 人員"
            hint="用在：主持長官、承辦人、與會人員、車長、駕駛的下拉選單。"
            placeholder={'例：\n中尉王小明\n上士李大華\n下士陳小強'}
            saved={peopleNames}
            onSave={(list) => {
              setDictPeopleNames(list);
              saveMsg('人員', list.length);
            }}
          />
          <OptionListEditor
            id="fav-opt-units"
            label="🏢 單位"
            hint="用在：承辦人單位、車輛管理單位。"
            placeholder={'例：\n甲單位\n乙單位\n丙單位'}
            saved={unitOptions}
            onSave={(list) => {
              setDictOptionList('units', list);
              saveMsg('單位', list.length);
            }}
          />
        </section>
      )}

      {/* 車輛 */}
      {tab === 'vehicles' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <OptionListEditor
            id="fav-opt-plates"
            label="🚗 車號"
            hint="用在：派車的「車號」下拉選單。只存車號，不綁人名（車長、駕駛派車時再選）。"
            placeholder={'例：\nAB-1234\nCD-5678'}
            saved={plates}
            upper
            onSave={(list) => {
              setDictPlates(list);
              saveMsg('車號', list.length);
            }}
          />
          <OptionListEditor
            id="fav-opt-types"
            label="🚙 車型"
            hint="用在：派車的「車型」下拉選單。名稱含「大」「卡」「貨」或 🚛 會用 🚛 圖示，其餘用 🚗。"
            placeholder={'例：\n小客車\n廂型車\n大貨車'}
            saved={typeOptions}
            onSave={(list) => {
              setDictOptionList('vehicleTypes', list);
              saveMsg('車型', list.length);
            }}
          />
        </section>
      )}

      {/* 地點 */}
      {tab === 'locations' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <OptionListEditor
            id="fav-opt-locs"
            label="📍 地點"
            hint="用在：行程地點、派車 🚩集合點、➡️ 前往地點的下拉選單。營區內地點可寫成「營區－位置」。"
            placeholder={'例：\n甲營區－甲棟前集合場\n甲營區－中山室\n某某車站前站'}
            saved={dict.locations}
            onSave={(list) => {
              setDictOptionList('locations', list);
              saveMsg('地點', list.length);
            }}
          />
          <OptionListEditor
            id="fav-opt-camps"
            label="🏕 營區"
            hint="用在：新增行程「地點」的營區下拉選單（選了營區，地點選單只列該營區的位置）。"
            placeholder={'例：\n甲營區\n乙營區'}
            saved={campOptions}
            onSave={(list) => {
              setDictOptionList('camps', list);
              saveMsg('營區', list.length);
            }}
          />
        </section>
      )}

      {/* 物品 */}
      {tab === 'carry' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <OptionListEditor
            id="fav-opt-carry"
            label="🎒 攜帶物品"
            hint="用在：攜帶物品的下拉選單。"
            placeholder={'例：\n筆記本\n會議資料\n摺疊桌*1張'}
            saved={carryOptions}
            onSave={(list) => {
              setDictOptionList('materialsAndRules', list);
              saveMsg('物品', list.length);
            }}
          />
        </section>
      )}

      {/* 常用行程 */}
      {tab === 'items' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs text-slate-600">
            在工管表卡片按「⭐ 存常用」即可加入；新增時按「＋常用」→ 這裡按「帶入整筆」，一次填好全部欄位（時間、人員請再確認）。
          </p>
          {(dict.savedItems || []).length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
              還沒有常用行程
            </p>
          ) : (
            <ul className="space-y-1.5">
              {(dict.savedItems || []).map((t) => {
                const k = t.item.kind ?? 'task';
                return (
                  <ListRow
                    key={t.id}
                    label={t.name}
                    onDelete={() => removeSavedItem(t.id)}
                    {...(picking ? { pickText: '帶入整筆', onPick: () => handlePick({ type: 'template', id: t.id }) } : {})}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-bold ring-1 ${KIND_META[k].badge}`}>
                        {KIND_META[k].icon}
                        {KIND_META[k].label}
                      </span>
                      <strong>{t.name}</strong>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600">
                      {[
                        t.item.startTime ? `${t.item.startTime}${t.item.endTime ? `-${t.item.endTime}` : ''}` : '',
                        (t.item.locations || []).join(' ➡️ '),
                        t.item.host?.rankName ? `主持：${t.item.host.rankName}` : '',
                        t.item.needVehicle ? '需派車' : '',
                      ]
                        .filter(Boolean)
                        .join('｜')}
                    </div>
                  </ListRow>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* 換手機備份 */}
      <details className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <summary className="min-h-[44px] cursor-pointer text-sm font-extrabold text-slate-900">
          📲 換手機：備份／還原我的常用
        </summary>
        <div className="mt-2 space-y-2">
          <button
            type="button"
            onClick={async () => {
              const ok = await copyText(exportDictionaryBackupCode());
              flash(ok ? '已複製備份碼，貼到 LINE 傳給新手機' : '複製失敗');
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
            複製備份碼
          </button>
          <label htmlFor="fav-import" className="block text-xs font-bold text-slate-600">
            在新手機貼上備份碼
          </label>
          <textarea
            id="fav-import"
            rows={3}
            value={importCode}
            onChange={(e) => setImportCode(e.target.value)}
            spellCheck={false}
            placeholder="OPS-DICT-V1:..."
            className="w-full rounded-xl border border-slate-400 p-3 font-mono text-sm"
          />
          <button
            type="button"
            onClick={() => {
              const ok = importDictionaryBackupCode(importCode, true);
              flash(ok ? '✅ 已合併還原常用資料' : '❌ 備份碼格式錯誤');
              if (ok) setImportCode('');
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-800"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            還原（合併）
          </button>
        </div>
      </details>
    </div>
  );
};
