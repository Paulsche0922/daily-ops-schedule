import React, { useEffect, useState } from 'react';
import { ArrowLeft, Copy, CornerDownLeft, Plus, Trash2, Upload } from 'lucide-react';
import {
  addStringItemToDict,
  exportDictionaryBackupCode,
  findLegacyDefaults,
  getPersonalDictionary,
  importDictionaryBackupCode,
  parseOptionLines,
  removeLegacyDefaults,
  removePersonFromDict,
  removeSavedItem,
  removeStringItemFromDict,
  removeVehicleFromDict,
  setDictOptionList,
  subscribePersonalDictionary,
  upsertPersonInDict,
  upsertVehicleInDict,
} from '../services/personalDictService';
import type { PersonalDictionary } from '../types/schedule';
import { copyText } from '../utils/clipboard';
import { setPendingPick, type FavPick, type FavReturn } from '../utils/favBridge';
import { KIND_META } from '../utils/unified';

type Tab = 'people' | 'vehicles' | 'items' | 'locations' | 'carry' | 'options';

const inputCls =
  'min-h-[48px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400';
const addBtnCls =
  'inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white hover:bg-emerald-700';
const delBtnCls =
  'inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-sm font-bold text-red-700 hover:bg-red-50';

type PickBtn = { text: string; pick: FavPick };

/** 🗂 下拉選項：可貼上多行文字（一行一個），存檔後各表單的下拉選單才會出現這些選項 */
const OptionListEditor: React.FC<{
  id: string;
  label: string;
  hint: string;
  placeholder: string;
  saved: string[];
  onSave: (list: string[]) => void;
}> = ({ id, label, hint, placeholder, saved, onSave }) => {
  const [text, setText] = useState(saved.join('\n'));
  const savedText = saved.join('\n');
  useEffect(() => setText(savedText), [savedText]);
  const preview = parseOptionLines(text);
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
        className="min-h-[140px] w-full rounded-xl border border-slate-400 bg-white p-3 text-base leading-relaxed text-slate-900 placeholder:text-slate-400"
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
  picks?: PickBtn[];
  onPick?: (p: FavPick) => void;
}> = ({ children, onDelete, label, picks, onPick }) => (
  <li className="rounded-xl border border-slate-200 bg-white px-3 py-2">
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0 flex-1 break-words text-sm">{children}</div>
      <button type="button" onClick={onDelete} aria-label={`刪除 ${label}`} className={delBtnCls}>
        <Trash2 className="h-4 w-4" aria-hidden="true" />
        刪除
      </button>
    </div>
    {picks && onPick && (
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {picks.map((b) => (
          <button
            key={b.text}
            type="button"
            onClick={() => onPick(b.pick)}
            aria-label={`${b.text}：${label}`}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-amber-400 px-3.5 text-sm font-extrabold text-amber-950 hover:bg-amber-300"
          >
            <CornerDownLeft className="h-4 w-4" aria-hidden="true" />
            {b.text}
          </button>
        ))}
      </div>
    )}
  </li>
);

interface FavoritesPageProps {
  /** 從新增表單按「＋常用」進來：可挑一項帶回表單 */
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
  const pickProps = (picks: PickBtn[]) => (picking ? { picks, onPick: handlePick } : {});
  const [msg, setMsg] = useState('');

  // 表單狀態
  const [pName, setPName] = useState('');
  const [pUnit, setPUnit] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [vPlate, setVPlate] = useState('');
  const [vIcon, setVIcon] = useState<'🚗' | '🚛'>('🚗');
  const [vUnit, setVUnit] = useState<string>('');
  const [vNote, setVNote] = useState('');
  const [lCamp, setLCamp] = useState('');
  const [lSpot, setLSpot] = useState('');
  const [carry, setCarry] = useState('');
  const [importCode, setImportCode] = useState('');
  const [legacyConfirm, setLegacyConfirm] = useState(false);

  useEffect(() => subscribePersonalDictionary(() => setDict(getPersonalDictionary())), []);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(''), 2400);
  };

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'people', label: '👤 人員', count: dict.people.length },
    { id: 'vehicles', label: '🚗 車輛', count: dict.vehicles.length },
    { id: 'items', label: '⭐ 行程', count: dict.savedItems?.length || 0 },
    { id: 'locations', label: '📍 地點', count: dict.locations.length },
    { id: 'carry', label: '🎒 物品', count: dict.materialsAndRules.length },
    { id: 'options', label: '🗂 下拉選項', count: (dict.camps?.length || 0) + (dict.units?.length || 0) },
  ];
  const legacy = findLegacyDefaults(dict);
  const campOptions = dict.camps || [];
  const unitOptions = dict.units || [];

  return (
    <div className="space-y-3 pb-28 md:pb-10">
      {picking && (
        <section
          aria-label="挑選常用帶回表單"
          className="sticky top-[3.6rem] z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 shadow-card"
        >
          <p className="text-sm font-extrabold text-amber-950">挑一項按「帶入」，會自動回到剛才的表單（已填的內容都還在）</p>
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
          存好的人員、車輛、行程、地點、物品，以及各表單的下拉選項（營區、單位）。新增／編輯行程時按表單上方「＋常用」來這裡，按「帶入」就填進表單；手填過的內容也會在輸入時出現提示。
        </p>
        <div role="group" aria-label="常用分類" className="mt-3 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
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
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!pName.trim()) return;
              upsertPersonInDict({
                rankName: pName.trim(),
                ...(pUnit ? { unit: pUnit } : {}),
                ...(pPhone.trim() ? { phone: pPhone.trim() } : {}),
              });
              flash(`已存入「${pName.trim()}」`);
              setPName('');
              setPPhone('');
            }}
            className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_9rem_11rem_auto]"
          >
            <div>
              <label htmlFor="fav-p-name" className="mb-1 block text-xs font-bold text-slate-600">
                級職姓名
              </label>
              <input id="fav-p-name" value={pName} onChange={(e) => setPName(e.target.value)} placeholder="例：中尉王小明" className={inputCls} />
            </div>
            <div>
              <label htmlFor="fav-p-unit" className="mb-1 block text-xs font-bold text-slate-600">
                單位
              </label>
              <select id="fav-p-unit" value={pUnit} onChange={(e) => setPUnit(e.target.value)} className={inputCls}>
                <option value="">（不填）</option>
                {unitOptions.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="fav-p-phone" className="mb-1 block text-xs font-bold text-slate-600">
                電話（選填）
              </label>
              <input id="fav-p-phone" type="tel" inputMode="tel" value={pPhone} onChange={(e) => setPPhone(e.target.value)} placeholder="0912-345-678" className={`${inputCls} font-mono`} />
            </div>
            <button type="submit" className={`${addBtnCls} sm:self-end`}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              加入
            </button>
          </form>
          <ul className="space-y-1.5">
            {dict.people.map((p) => (
              <ListRow
                key={p.rankName}
                label={p.rankName}
                onDelete={() => removePersonFromDict(p.rankName)}
                {...pickProps([
                  { text: '當承辦人', pick: { type: 'person', name: p.rankName, role: 'convenor' } },
                  { text: '當主持長官', pick: { type: 'person', name: p.rankName, role: 'host' } },
                  { text: '加入與會', pick: { type: 'person', name: p.rankName, role: 'attendee' } },
                ])}
              >
                <strong>{p.rankName}</strong>
                {p.unit && <span className="ml-2 text-slate-600">{p.unit}</span>}
                {p.phone && <span className="ml-2 font-mono text-slate-600">{p.phone}</span>}
              </ListRow>
            ))}
          </ul>
        </section>
      )}

      {/* 車輛 */}
      {tab === 'vehicles' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs text-slate-600">只存「車號＋管理單位」，不綁人名（人會輪調，派車時再填車長、駕駛）。</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!vPlate.trim()) return;
              upsertVehicleInDict({
                plate: vPlate.trim(),
                icon: vIcon,
                purpose: '',
                custodianUnit: vUnit.trim(),
                ...(vNote.trim() ? { note: vNote.trim() } : {}),
              });
              flash(`已存入車號「${vPlate.trim().toUpperCase()}」`);
              setVPlate('');
              setVNote('');
            }}
            className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_7rem_9rem_1fr_auto]"
          >
            <div>
              <label htmlFor="fav-v-plate" className="mb-1 block text-xs font-bold text-slate-600">
                車號
              </label>
              <input id="fav-v-plate" value={vPlate} onChange={(e) => setVPlate(e.target.value)} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="例：AB-1234" className={`${inputCls} font-mono`} />
            </div>
            <div>
              <label htmlFor="fav-v-icon" className="mb-1 block text-xs font-bold text-slate-600">
                車型
              </label>
              <select id="fav-v-icon" value={vIcon} onChange={(e) => setVIcon(e.target.value as '🚗' | '🚛')} className={inputCls}>
                <option value="🚗">🚗 小車</option>
                <option value="🚛">🚛 大車</option>
              </select>
            </div>
            <div>
              <label htmlFor="fav-v-unit" className="mb-1 block text-xs font-bold text-slate-600">
                管理單位
              </label>
              <select id="fav-v-unit" value={vUnit} onChange={(e) => setVUnit(e.target.value)} className={inputCls}>
                <option value="">（不填）</option>
                {unitOptions.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="fav-v-note" className="mb-1 block text-xs font-bold text-slate-600">
                備註（選填）
              </label>
              <input id="fav-v-note" value={vNote} onChange={(e) => setVNote(e.target.value)} placeholder="例：附尾門" className={inputCls} />
            </div>
            <button type="submit" className={`${addBtnCls} sm:self-end`}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              加入
            </button>
          </form>
          <ul className="space-y-1.5">
            {dict.vehicles.map((v) => (
              <ListRow
                key={v.plate}
                label={v.plate}
                onDelete={() => removeVehicleFromDict(v.plate)}
                {...pickProps([{ text: '帶入派車', pick: { type: 'vehicle', plate: v.plate } }])}
              >
                <strong className="font-mono">
                  {v.icon}
                  {v.plate}
                </strong>
                {v.custodianUnit && <span className="ml-2 text-slate-600">{v.custodianUnit}</span>}
                {v.note && <span className="ml-2 text-slate-500">（{v.note}）</span>}
              </ListRow>
            ))}
          </ul>
        </section>
      )}

      {/* 行程 */}
      {tab === 'items' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs text-slate-600">
            在工管表卡片按「⭐ 存常用」即可加入；新增時按「＋常用」→ 這裡按「帶入」，一次填好全部欄位（時間、人員請再確認）。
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
                    {...pickProps([{ text: '帶入整筆', pick: { type: 'template', id: t.id } }])}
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

      {/* 地點 */}
      {tab === 'locations' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!lSpot.trim()) return;
              const loc = lCamp ? `${lCamp}－${lSpot.trim()}` : lSpot.trim();
              addStringItemToDict('locations', loc);
              flash(`已存入「${loc}」`);
              setLSpot('');
            }}
            className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_1fr_auto]"
          >
            <div>
              <label htmlFor="fav-l-camp" className="mb-1 block text-xs font-bold text-slate-600">
                營區
              </label>
              <select id="fav-l-camp" value={lCamp} onChange={(e) => setLCamp(e.target.value)} className={`${inputCls} font-bold`}>
                <option value="">（不分營區）</option>
                {campOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="fav-l-spot" className="mb-1 block text-xs font-bold text-slate-600">
                精準位置
              </label>
              <input id="fav-l-spot" value={lSpot} onChange={(e) => setLSpot(e.target.value)} placeholder={lCamp ? '例：甲棟前集合場' : '例：某某車站前站'} className={inputCls} />
            </div>
            <button type="submit" className={`${addBtnCls} sm:self-end`}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              加入
            </button>
          </form>
          <ul className="space-y-1.5">
            {dict.locations.map((l) => (
              <ListRow
                key={l}
                label={l}
                onDelete={() => removeStringItemFromDict('locations', l)}
                {...pickProps([{ text: '帶入地點', pick: { type: 'location', value: l } }])}
              >
                {l}
              </ListRow>
            ))}
          </ul>
        </section>
      )}

      {/* 物品 */}
      {tab === 'carry' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!carry.trim()) return;
              addStringItemToDict('materialsAndRules', carry.trim());
              flash(`已存入「${carry.trim()}」`);
              setCarry('');
            }}
            className="flex gap-2"
          >
            <label htmlFor="fav-carry" className="visually-hidden">
              攜帶物品
            </label>
            <input id="fav-carry" value={carry} onChange={(e) => setCarry(e.target.value)} placeholder="例：會議資料、摺疊桌*1張" className={inputCls} />
            <button type="submit" className={addBtnCls}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              加入
            </button>
          </form>
          <ul className="space-y-1.5">
            {dict.materialsAndRules.map((c) => (
              <ListRow
                key={c}
                label={c}
                onDelete={() => removeStringItemFromDict('materialsAndRules', c)}
                {...pickProps([{ text: '帶入物品', pick: { type: 'carry', value: c } }])}
              >
                {c}
              </ListRow>
            ))}
          </ul>
        </section>
      )}

      {/* 下拉選項 */}
      {tab === 'options' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-sm text-slate-700">
            各表單的「營區」「單位」下拉選單只會出現這裡設定的選項（一開始是空的）。可直接貼上多行文字，<strong>一行一個</strong>，空行與重複會自動略過。
          </p>
          <OptionListEditor
            id="fav-opt-camps"
            label="🏕 營區"
            hint="用在：新增行程的地點、常用地點。"
            placeholder={'例：\n甲營區\n乙營區\n營外'}
            saved={campOptions}
            onSave={(list) => {
              setDictOptionList('camps', list);
              flash(`已存檔營區選項 ${list.length} 個`);
            }}
          />
          <OptionListEditor
            id="fav-opt-units"
            label="🏢 單位"
            hint="用在：承辦人單位、車輛管理單位、常用人員／車輛。"
            placeholder={'例：\n甲單位\n乙單位\n丙單位'}
            saved={unitOptions}
            onSave={(list) => {
              setDictOptionList('units', list);
              flash(`已存檔單位選項 ${list.length} 個`);
            }}
          />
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
