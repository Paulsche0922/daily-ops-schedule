import React, { useEffect, useState } from 'react';
import { ArrowLeft, ClipboardPaste, Copy, CornerDownLeft, FileEdit, Phone, Trash2, Upload } from 'lucide-react';
import {
  exportDictionaryBackupCode,
  findLegacyDefaults,
  getAreas,
  getCarryCatalog,
  getPersonalDictionary,
  getSpots,
  getUnitOptions,
  importCarry,
  importDictionaryBackupCode,
  importGroups,
  importPeople,
  importPlaces,
  importVehicles,
  isVehicleComplete,
  movePersonToGroup,
  removeArea,
  removeCarry,
  removeGroupFromDict,
  removeLegacyDefaults,
  removePersonFromDict,
  removeSavedItem,
  removeSpot,
  removeVehicleFromDict,
  subscribePersonalDictionary,
} from '../services/personalDictService';
import type { PersonalDictionary } from '../types/schedule';
import { copyText } from '../utils/clipboard';
import {
  looksLikeGroupEntry,
  parseCarryPaste,
  parseGroupsPaste,
  parsePeoplePaste,
  parsePlacesPaste,
  parseVehiclesPaste,
  type PasteResult,
} from '../utils/dictPaste';
import { setPendingPick, type FavPick, type FavReturn } from '../utils/favBridge';
import { KIND_META } from '../utils/unified';

type Tab = 'people' | 'vehicles' | 'locations' | 'carry' | 'items';

const delBtnCls =
  'inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-sm font-bold text-red-700 hover:bg-red-50';

/**
 * 📋 貼上新增：先給清楚的固定格式與範例，使用者可以一鍵帶入／複製範例改成自己的內容再存入。
 * 全站不用「空格」猜欄位，統一用明確符號（/ 或 *），一眼就懂、不容易誤判。
 */
function PasteBox<T>({
  id,
  label,
  formatRule,
  required,
  ruleNote,
  example,
  parse,
  renderRow,
  onSave,
}: {
  id: string;
  label: string;
  formatRule: string;
  required: string;
  ruleNote: string;
  example: string;
  parse: (text: string) => PasteResult<T>;
  renderRow: (row: T) => React.ReactNode;
  onSave: (rows: T[]) => string;
}) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const result = text.trim() ? parse(text) : { ok: [] as T[], bad: [] };
  const pasteFromClipboard = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) {
        setText((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n${t}` : t));
        setMsg('');
      }
    } catch {
      setMsg('無法讀取剪貼簿，請在輸入框裡長按「貼上」');
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
      <div className="space-y-2">
        <label htmlFor={id} className="block text-base font-extrabold text-slate-900">
          📋 貼上新增{label}
        </label>

        {/* 格式說明卡片 */}
        <div id={`${id}-hint`} className="space-y-2 rounded-xl bg-sky-50 p-3 ring-1 ring-sky-200">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="rounded-md bg-sky-700 px-2 py-0.5 text-xs font-extrabold text-white">固定格式</span>
            <span className="font-mono text-base font-extrabold text-sky-950">{formatRule}</span>
          </div>
          <p className="text-xs leading-relaxed text-slate-700">
            <strong className="text-red-700">必填：{required}</strong>。{ruleNote}
          </p>
          <div className="rounded-lg bg-white p-2.5 ring-1 ring-sky-100">
            <p className="mb-1 text-xs font-bold text-slate-500">範例（直接照這個格式改字就好）：</p>
            <pre className="whitespace-pre-wrap font-mono text-sm leading-relaxed text-slate-900">{example}</pre>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setText(example);
                setMsg('已帶入範例，把範例文字改成你的資料後，按下方「存入常用」');
                document.getElementById(id)?.focus();
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-sky-700 px-3.5 text-sm font-extrabold text-white hover:bg-sky-800"
            >
              <FileEdit className="h-4 w-4" aria-hidden="true" />
              套用範例直接改
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await copyText(example);
                setMsg(ok ? '已複製範例，可在記事本／LINE 改好再貼回來' : '複製失敗');
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-sky-300 bg-white px-3.5 text-sm font-bold text-sky-900 hover:bg-sky-100"
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              複製範例
            </button>
          </div>
        </div>
      </div>

      <textarea
        id={id}
        rows={5}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setMsg('');
        }}
        aria-describedby={`${id}-hint ${id}-status`}
        spellCheck={false}
        placeholder={`一行一筆，照格式「${formatRule}」貼上或輸入…`}
        className="min-h-[120px] w-full rounded-xl border border-slate-400 bg-white p-3 text-base leading-relaxed text-slate-900 placeholder:text-slate-400"
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={pasteFromClipboard}
          className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800 hover:bg-slate-50"
        >
          <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
          從剪貼簿貼上
        </button>
        {text && (
          <button
            type="button"
            onClick={() => {
              setText('');
              setMsg('');
            }}
            className="min-h-[44px] rounded-xl px-3 text-sm font-bold text-slate-600 hover:bg-slate-100"
          >
            清空
          </button>
        )}
      </div>

      {text.trim() !== '' && (
        <div className="space-y-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
          <p className="text-sm font-extrabold text-emerald-800">✅ 可存入 {result.ok.length} 筆</p>
          {result.ok.length > 0 && (
            <ul className="max-h-56 space-y-1 overflow-y-auto text-sm">
              {result.ok.map((r, i) => (
                <li key={i} className="rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-emerald-100">
                  {renderRow(r)}
                </li>
              ))}
            </ul>
          )}
          {result.bad.length > 0 && (
            <>
              <p className="text-sm font-extrabold text-amber-800">⚠️ 未存入 {result.bad.length} 行（請照上方格式修改後再存）</p>
              <ul className="space-y-1 text-sm text-amber-950">
                {result.bad.map((b, i) => (
                  <li key={i} className="rounded-lg bg-amber-50 px-2.5 py-1.5 ring-1 ring-amber-200">
                    <span className="font-bold">{b.reason}</span>：{b.line}
                  </li>
                ))}
              </ul>
            </>
          )}
          <button
            type="button"
            disabled={result.ok.length === 0}
            onClick={() => {
              const m = onSave(result.ok);
              setMsg(m);
              setText(result.bad.map((b) => b.line).join('\n'));
            }}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-1 rounded-xl bg-emerald-600 px-4 text-base font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50 sm:w-auto"
          >
            💾 存入常用（{result.ok.length} 筆）
          </button>
        </div>
      )}
      <p id={`${id}-status`} role="status" className="min-h-[1.25rem] text-sm font-bold text-emerald-700">
        {msg}
      </p>
    </div>
  );
}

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

const SavedHeader: React.FC<{ title: string; count: number }> = ({ title, count }) => (
  <h2 className="flex items-baseline justify-between text-base font-extrabold text-slate-900">
    {title}
    <span className="text-xs font-bold text-slate-500">共 {count} 筆</span>
  </h2>
);

const Empty: React.FC<{ text: string }> = ({ text }) => (
  <p className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center text-sm text-slate-500">{text}</p>
);

interface FavoritesPageProps {
  /** 從新增表單按「⭐ 選常用行程」進來：可挑一筆常用行程帶回表單 */
  pickFor?: FavReturn | null;
  onPicked?: () => void;
  onBack?: () => void;
}

export const FavoritesPage: React.FC<FavoritesPageProps> = ({ pickFor = null, onPicked, onBack }) => {
  const [dict, setDict] = useState<PersonalDictionary>(() => getPersonalDictionary());
  const [tab, setTab] = useState<Tab>(() => (pickFor ? 'items' : 'people'));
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

  const areas = getAreas(dict);
  const carry = getCarryCatalog(dict);
  const units = getUnitOptions(dict);
  const groups = dict.groups || [];
  const spotCount = dict.locations.filter((l) => l.includes('－')).length;

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'people', label: '👤 人員', count: dict.people.length + groups.length },
    { id: 'vehicles', label: '🚗 車輛', count: dict.vehicles.length },
    { id: 'locations', label: '📍 地點', count: areas.length + spotCount },
    { id: 'carry', label: '🎒 物品', count: carry.length },
    { id: 'items', label: '⭐ 常用行程', count: dict.savedItems?.length || 0 },
  ];
  const legacy = findLegacyDefaults(dict);
  const resultText = (r: { added: number; updated: number }) =>
    `已存入：新增 ${r.added} 筆${r.updated ? `、更新 ${r.updated} 筆` : ''}`;

  return (
    <div className="space-y-3 pb-28 md:pb-10">
      {picking && (
        <section
          aria-label="挑選常用行程帶回表單"
          className="sticky top-[3.6rem] z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 shadow-card"
        >
          <p className="text-sm font-extrabold text-amber-950">
            挑一筆常用行程按「帶入整筆」，會自動回到剛才的表單（已填的內容都還在）。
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
          點「<strong>套用範例直接改</strong>」或「<strong>複製範例</strong>」，照固定格式改完貼上就好，不用管空格；存入後新增行程就能直接快選。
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

      {/* 人員：分成「區塊 1 個人名單」與「區塊 2 團體／公差」 */}
      {tab === 'people' && (
        <div className="space-y-4">
          {/* 區塊 1：個人名單 */}
          <section aria-label="個人名單" className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="space-y-0.5">
              <h2 className="text-base font-extrabold text-slate-900">👤 區塊 1：個人名單（有寫姓名）</h2>
              <p className="text-xs text-slate-600">
                用在：<strong>主持長官、承辦人、車長、駕駛、與會人員</strong>。公差或人數（沒有寫名字的）請放到下方「區塊 2」。
              </p>
            </div>
            <PasteBox
              id="fav-paste-people"
              label="個人名單"
              formatRule="級職姓名/單位/電話"
              required="級職姓名"
              ruleNote="用「/」隔開欄位，不用管空格；單位、電話可以省略不寫（一行一位）。"
              example={'中尉王小明/甲單位/0912-345-678\n上士李大華/乙單位/0922-111-222\n下士陳小強'}
              parse={(t) => parsePeoplePaste(t, units)}
              renderRow={(r) => (
                <>
                  <strong>{r.rankName}</strong>
                  <span className="text-slate-600">
                    {r.unit ? `｜${r.unit}` : ''}
                    {r.phone ? `｜📞${r.phone}` : ''}
                  </span>
                </>
              )}
              onSave={(rows) => resultText(importPeople(rows))}
            />
            <SavedHeader title="已存個人名單（長官／承辦人／車長／駕駛／與會人員快選）" count={dict.people.length} />
            {dict.people.length === 0 ? (
              <Empty text="還沒有個人名單，點上方「套用範例直接改」最快" />
            ) : (
              <ul className="space-y-1.5">
                {dict.people.map((p) => {
                  const looksGroup = looksLikeGroupEntry(p.rankName);
                  return (
                    <ListRow key={p.rankName} label={p.rankName} onDelete={() => removePersonFromDict(p.rankName)}>
                      <strong>{p.rankName}</strong>
                      {p.unit && <span className="text-slate-600">｜{p.unit}</span>}
                      {p.phone && (
                        <a
                          href={`tel:${p.phone.replace(/[^\d+#]/g, '')}`}
                          className="ml-1 inline-flex min-h-[32px] items-center gap-0.5 font-mono text-sky-800 underline"
                        >
                          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                          {p.phone}
                        </a>
                      )}
                      {looksGroup && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-amber-800">這筆像公差／人數：</span>
                          <button
                            type="button"
                            onClick={() => {
                              movePersonToGroup(p.rankName);
                              flash(`已將「${p.rankName}」搬到團體／公差（不會再出現在長官／承辦人）`);
                            }}
                            className="inline-flex min-h-[36px] items-center rounded-lg bg-amber-100 px-2.5 text-xs font-extrabold text-amber-950 ring-1 ring-amber-300 hover:bg-amber-200"
                          >
                            移到下方「團體／公差」
                          </button>
                        </div>
                      )}
                    </ListRow>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 區塊 2：團體／公差 */}
          <section aria-label="團體與公差" className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
            <div className="space-y-0.5">
              <h2 className="text-base font-extrabold text-emerald-950">👥 區塊 2：團體／公差（沒有寫個人姓名）</h2>
              <p className="text-xs text-emerald-900">
                <strong>只用在「與會人員」快選</strong>，絕對不會出現在主持長官、承辦人、車長、駕駛。
              </p>
            </div>
            <PasteBox
              id="fav-paste-groups"
              label="團體／公差"
              formatRule="名稱 或 名稱*人數"
              required="團體或公差名稱"
              ruleNote="一行一筆，不用管空格；只出現在「與會人員」快選，不列長官與承辦人。"
              example={'各單位主管\n各單位公差*2\n乙單位公差*9員'}
              parse={parseGroupsPaste}
              renderRow={(g) => <strong>{g}</strong>}
              onSave={(rows) => {
                const r = importGroups(rows);
                return `已存入團體／公差：新增 ${r.added} 筆${r.skipped ? `（${r.skipped} 筆原本就有）` : ''}`;
              }}
            />
            <SavedHeader title="已存團體／公差（只出現在與會人員快選）" count={groups.length} />
            {groups.length === 0 ? (
              <Empty text="還沒有團體／公差，點上方「套用範例直接改」即可建立" />
            ) : (
              <ul className="space-y-1.5">
                {groups.map((g) => (
                  <ListRow key={g} label={g} onDelete={() => removeGroupFromDict(g)}>
                    <strong>👥 {g}</strong>
                  </ListRow>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* 車輛 */}
      {tab === 'vehicles' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <PasteBox
            id="fav-paste-vehicles"
            label="車輛"
            formatRule="單位/車號/車型"
            required="單位、車號、車型（三欄都要寫）"
            ruleNote="用「/」隔開三欄，不用管空格；少任何一欄就不會存入（一行一台）。"
            example={'甲單位/AB-1234/小客車\n乙單位/CD-5678/大貨車'}
            parse={(t) => parseVehiclesPaste(t, units)}
            renderRow={(r) => (
              <>
                <span className="text-slate-600">{r.unit}｜</span>
                <strong className="font-mono">{r.plate}</strong>
                <span className="text-slate-600">｜{r.vehicleType}</span>
              </>
            )}
            onSave={(rows) => resultText(importVehicles(rows))}
          />
          <SavedHeader title="已存車輛（派車時選車號，自動帶入車型、管理單位）" count={dict.vehicles.length} />
          {dict.vehicles.length === 0 ? (
            <Empty text="還沒有車輛，點上方「套用範例直接改」填「單位/車號/車型」" />
          ) : (
            <ul className="space-y-1.5">
              {dict.vehicles.map((v) => (
                <ListRow key={v.plate} label={v.plate} onDelete={() => removeVehicleFromDict(v.plate)}>
                  <span className="text-slate-600">{v.custodianUnit || '（缺單位）'}｜</span>
                  <strong className="font-mono">{v.plate}</strong>
                  <span className="text-slate-600">｜{v.vehicleType || '（缺車型）'}</span>
                  {!isVehicleComplete(v) && (
                    <span className="mt-0.5 block text-xs font-bold text-amber-700">⚠️ 舊資料缺欄位，照「單位/車號/車型」貼上同車號即可補齊</span>
                  )}
                </ListRow>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* 地點 */}
      {tab === 'locations' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <PasteBox
            id="fav-paste-places"
            label="地點"
            formatRule="地區或營區/某某處"
            required="地區或營區"
            ruleNote="用「/」把大地方和小地方隔開，不用管空格；只寫地區或營區也可以（一行一筆）。"
            example={'甲營區/中山室\n甲營區/大門口\n甲營區/甲棟前集合場\n某某市火車站'}
            parse={parsePlacesPaste}
            renderRow={(r) => (
              <>
                <strong>{r.area}</strong>
                {r.spot ? <span className="text-slate-700">－{r.spot}</span> : <span className="text-xs text-slate-500">（只有地區／營區）</span>}
              </>
            )}
            onSave={(rows) => `已存入 ${importPlaces(rows)} 個地點`}
          />
          <SavedHeader title="已存地點（大地方用快選、某某處用下拉）" count={areas.length + spotCount} />
          {areas.length === 0 ? (
            <Empty text="還沒有地點，點上方「套用範例直接改」填「地區或營區/某某處」" />
          ) : (
            <ul className="space-y-1.5">
              {areas.map((a) => {
                const spots = getSpots(a, dict);
                return (
                  <ListRow key={a} label={`${a}（含底下 ${spots.length} 個位置）`} onDelete={() => removeArea(a)}>
                    <strong>📍 {a}</strong>
                    {spots.length > 0 && (
                      <ul className="mt-1 flex flex-wrap gap-1.5">
                        {spots.map((s) => (
                          <li
                            key={s}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-slate-100 py-0.5 pl-2.5 pr-1 text-sm"
                          >
                            {s}
                            <button
                              type="button"
                              onClick={() => removeSpot(a, s)}
                              aria-label={`刪除 ${a}－${s}`}
                              className="flex h-8 w-8 items-center justify-center rounded-md text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </ListRow>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* 物品 */}
      {tab === 'carry' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <PasteBox
            id="fav-paste-carry"
            label="物品"
            formatRule="品項*數量"
            required="品項與數量（中間用 * 隔開）"
            ruleNote="一定要用「*」寫上數量，不用管空格；沒寫數量不會存入（一行一項）。"
            example={'筆記本*10本\n摺疊桌*2張\n礦泉水*3箱'}
            parse={parseCarryPaste}
            renderRow={(r) => (
              <>
                <strong>{r.name}</strong>
                <span className="text-slate-700"> ＊ {r.qty}</span>
              </>
            )}
            onSave={(rows) => resultText(importCarry(rows))}
          />
          <SavedHeader title="已存物品（新增行程時下拉選＋數量）" count={carry.length} />
          {carry.length === 0 ? (
            <Empty text="還沒有物品，點上方「套用範例直接改」填「品項*數量」" />
          ) : (
            <ul className="space-y-1.5">
              {carry.map((c) => (
                <ListRow key={c.name} label={c.name} onDelete={() => removeCarry(c.name)}>
                  <strong>{c.name}</strong>
                  {c.qty ? (
                    <span className="text-slate-700"> ＊ {c.qty}</span>
                  ) : (
                    <span className="ml-1 text-xs font-bold text-amber-700">⚠️ 缺數量，貼上「{c.name}*數量」補齊</span>
                  )}
                </ListRow>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* 常用行程 */}
      {tab === 'items' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs text-slate-600">
            新增行程時勾選「⭐ 同時存成常用行程」，或在工管表卡片按「⭐ 存常用」即可加入；之後新增時按「⭐ 選常用行程」→ 這裡按「帶入整筆」，一次填好全部欄位（時間、人員請再確認）。
          </p>
          {(dict.savedItems || []).length === 0 ? (
            <Empty text="還沒有常用行程" />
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
                        t.item.convenor?.rankName ? `承辦：${t.item.convenor.rankName}` : '',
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
