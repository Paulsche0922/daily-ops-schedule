import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Plus, Trash2, Upload } from 'lucide-react';
import { CAMP_AREA_PREFIXES, UNIT_LIST } from '../data/defaultSeeds';
import {
  addStringItemToDict,
  exportDictionaryBackupCode,
  getPersonalDictionary,
  importDictionaryBackupCode,
  removePersonFromDict,
  removeStringItemFromDict,
  removeVehicleFromDict,
  subscribePersonalDictionary,
  upsertPersonInDict,
  upsertVehicleInDict,
} from '../services/personalDictService';
import type { PersonalDictionary } from '../types/schedule';
import {
  isIMESafeEnter,
  splitAndParsePeople,
  splitAndParseVehicles,
  splitBatchTokens,
} from '../utils/batchSplitter';
import { ModalDialog } from './ModalDialog';

interface PersonalDictModalProps {
  open: boolean;
  onClose: () => void;
}

type DictTab = 'people' | 'vehicles' | 'locations' | 'uniforms' | 'materialsAndRules';

export const PersonalDictModal: React.FC<PersonalDictModalProps> = ({ open, onClose }) => {
  const [dict, setDict] = useState<PersonalDictionary>(() => getPersonalDictionary());
  const [tab, setTab] = useState<DictTab>('people');
  const [defaultUnit, setDefaultUnit] = useState<string>('營部連');
  const [vehicleIcon, setVehicleIcon] = useState<'🚗' | '🚛'>('🚛');
  const [vehicleFlexTag, setVehicleFlexTag] = useState<string>('');
  const [locPrefix, setLocPrefix] = useState<string>('南埔營區');
  const [batchInput, setBatchInput] = useState('');
  const [backupText, setBackupText] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [copiedBackup, setCopiedBackup] = useState(false);

  useEffect(() => {
    setDict(getPersonalDictionary());
    return subscribePersonalDictionary(() => {
      setDict(getPersonalDictionary());
    });
  }, []);

  const flashMsg = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg((prev) => (prev === msg ? '' : prev)), 2600);
  };

  const handleBatchAdd = () => {
    if (!batchInput.trim()) return;

    if (tab === 'people') {
      const parsed = splitAndParsePeople(batchInput, defaultUnit);
      parsed.forEach((p) => upsertPersonInDict(p));
      flashMsg(`已加入 ${parsed.length} 員常用人員`);
    } else if (tab === 'vehicles') {
      const parsed = splitAndParseVehicles(batchInput, defaultUnit, vehicleFlexTag.trim());
      parsed.forEach((v) =>
        upsertVehicleInDict({
          plate: v.plate,
          icon: v.purpose || v.note ? v.icon : vehicleIcon,
          purpose: v.purpose,
          custodianUnit: v.custodianUnit,
          note: v.note,
        })
      );
      if (parsed.length > 0) {
        flashMsg(`已加入 ${parsed.length} 輛保管車號（僅綁定保管單位，不綁死人名）`);
        setVehicleFlexTag('');
      } else {
        flashMsg('請輸入車號格式（例：軍3-24146 或 軍3-24146 營部連）');
      }
    } else if (tab === 'locations') {
      const items = splitBatchTokens(batchInput).map((loc) => {
        if (/營區|營外|應變中心/.test(loc)) return loc;
        return `${locPrefix}－${loc}`;
      });
      items.forEach((val) => addStringItemToDict('locations', val));
      flashMsg(`已加入 ${items.length} 筆精準集合地點`);
    } else {
      const items = splitBatchTokens(batchInput);
      items.forEach((val) => addStringItemToDict(tab, val));
      flashMsg(`已加入 ${items.length} 筆常用詞條`);
    }

    setBatchInput('');
  };

  const handleExportCode = async () => {
    const code = exportDictionaryBackupCode();
    setBackupText(code);
    try {
      await navigator.clipboard.writeText(code);
      setCopiedBackup(true);
      setTimeout(() => setCopiedBackup(false), 2200);
      flashMsg('備份碼已產生並複製到剪貼簿！可貼至 LINE Keep 跨手機還原');
    } catch {
      flashMsg('已產生備份碼，請手動全選複製');
    }
  };

  const handleImportCode = () => {
    const ok = importDictionaryBackupCode(backupText, true);
    if (ok) {
      flashMsg('✅ 詞庫備份碼匯入合併成功！');
      setBackupText('');
    } else {
      flashMsg('❌ 備份碼格式無法辨識，請確認完整貼上 OPS-DICT-V1:... 字串');
    }
  };

  const tabs: { id: DictTab; label: string; count: number }[] = [
    { id: 'people', label: '👤 常派人員', count: dict.people.length },
    { id: 'vehicles', label: '🚗 保管車號', count: dict.vehicles.length },
    { id: 'locations', label: '📍 精準地點', count: dict.locations.length },
    { id: 'uniforms', label: '👕 服裝配件', count: dict.uniforms.length },
    { id: 'materialsAndRules', label: '🛠️ 器材律定', count: dict.materialsAndRules.length },
  ];

  const placeholderMap: Record<DictTab, string> = {
    people: '支援一框連打！例：上兵賴清德 0912345678；下士韓國瑜、中士王小明 0933111222',
    vehicles: '只需填車號（可多台連打）！例：軍3-24146；軍3-24142 砲一連（免填人名，出勤時再選車長駕駛）',
    locations: '請輸入明確建築／集合點！例：營部值日室（104營舍1樓）、大門哨會客室前',
    uniforms: '例：著整齊服裝、S腰帶、反光背心、交管衣',
    materialsAndRules: '例：割草機*2台(砲二連負責)；貝殼桌*1張(砲二連)；返營向戰情室回報',
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="⚙️ 我的個人專屬常用詞庫"
      subtitle="儲存在您的手機本機；保管車號僅綁定「車號＋保管單位」不綁死人名，每次派車更彈性"
      maxWidthClass="w-full max-w-3xl"
    >
      <div className="space-y-4">
        {/* 五大分類切換列 */}
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition sm:text-sm ${
                tab === t.id
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span>{t.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                  tab === t.id ? 'bg-emerald-500 text-slate-950' : 'bg-white text-slate-600'
                }`}
              >
                {t.count}
              </span>
            </button>
          ))}
        </div>

        {/* 一框連打新增區 */}
        <div className="space-y-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="dict-batch-input" className="text-sm font-bold text-emerald-950">
              {tab === 'vehicles'
                ? '🚗 新增保管車號（只需「車號＋保管單位」，免填人名，保留車型／用途選填彈性）'
                : tab === 'locations'
                  ? '📍 新增精準集合地點（自動冠上營區或營外地區，避免找不到集合處）'
                  : '⚡ 一框連打快速新增（自動識別手機號碼與多符號切分）'}
            </label>

            {(tab === 'people' || tab === 'vehicles') && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <label htmlFor="dict-default-unit" className="font-semibold text-slate-700">
                  {tab === 'vehicles' ? '保管單位：' : '預設歸屬單位：'}
                </label>
                <select
                  id="dict-default-unit"
                  value={defaultUnit}
                  onChange={(e) => setDefaultUnit(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-800"
                >
                  {UNIT_LIST.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
                {tab === 'vehicles' && (
                  <select
                    aria-label="預設車種圖示"
                    value={vehicleIcon}
                    onChange={(e) => setVehicleIcon(e.target.value as '🚗' | '🚛')}
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-800"
                  >
                    <option value="🚛">🚛 大貨/中戰</option>
                    <option value="🚗">🚗 輕型/行政</option>
                  </select>
                )}
              </div>
            )}
          </div>

          {tab === 'locations' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-700">選擇營區／區域前綴：</span>
              {CAMP_AREA_PREFIXES.map((prefix) => (
                <button
                  key={prefix}
                  type="button"
                  onClick={() => setLocPrefix(prefix)}
                  className={`min-h-[38px] rounded-xl px-2.5 py-1 text-xs font-bold ${
                    locPrefix === prefix
                      ? 'bg-emerald-700 text-white'
                      : 'bg-white text-slate-700 ring-1 ring-slate-300'
                  }`}
                >
                  {prefix}－
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="dict-batch-input"
              type="text"
              value={batchInput}
              onChange={(e) => setBatchInput(e.target.value)}
              onKeyDown={(e) => {
                if (isIMESafeEnter(e)) {
                  e.preventDefault();
                  handleBatchAdd();
                }
              }}
              placeholder={placeholderMap[tab]}
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 placeholder:text-slate-400"
            />
            {tab === 'vehicles' && (
              <input
                type="text"
                aria-label="選填彈性車型或用途標籤"
                value={vehicleFlexTag}
                onChange={(e) => setVehicleFlexTag(e.target.value)}
                placeholder="彈性車型/用途(選填，可留空)"
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 sm:w-52"
              />
            )}
            <button
              type="button"
              onClick={handleBatchAdd}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              加入詞庫
            </button>
          </div>
          {statusMsg && (
            <p role="status" className="text-xs font-bold text-emerald-800">
              {statusMsg}
            </p>
          )}
        </div>

        {/* 現有詞條列表 */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
          {tab === 'people' && (
            <div className="flex flex-wrap gap-2">
              {dict.people.length === 0 && (
                <p className="text-sm text-slate-500">尚無儲存常派人員，請從上方連打加入。</p>
              )}
              {dict.people.map((p) => (
                <div
                  key={p.rankName}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm shadow-sm"
                >
                  {p.unit && (
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs font-bold text-white">
                      {p.unit}
                    </span>
                  )}
                  <span className="font-bold text-slate-900">{p.rankName}</span>
                  {p.phone && (
                    <span className="font-mono text-xs text-emerald-700">📞{p.phone}</span>
                  )}
                  <button
                    type="button"
                    onClick={() => removePersonFromDict(p.rankName)}
                    aria-label={`刪除常用人員 ${p.rankName}`}
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {tab === 'vehicles' && (
            <div className="grid gap-2 sm:grid-cols-2">
              {dict.vehicles.length === 0 && (
                <p className="text-sm text-slate-500">尚無儲存保管車輛。</p>
              )}
              {dict.vehicles.map((v) => (
                <div
                  key={v.plate}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-sm"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-extrabold text-slate-900">
                        {v.icon} {v.plate}
                      </span>
                      <span className="rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-950">
                        保管單位：{v.custodianUnit}
                      </span>
                    </div>
                    {(v.purpose || v.note) && (
                      <div className="text-xs text-slate-600">
                        彈性標籤：{[v.purpose, v.note].filter(Boolean).join('・')}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <select
                      aria-label={`變更 ${v.plate} 保管單位`}
                      value={v.custodianUnit}
                      onChange={(e) =>
                        upsertVehicleInDict({ ...v, custodianUnit: e.target.value })
                      }
                      className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-bold text-slate-700"
                    >
                      {UNIT_LIST.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => removeVehicleFromDict(v.plate)}
                      aria-label={`刪除常用車輛 ${v.plate}`}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {(tab === 'locations' || tab === 'uniforms' || tab === 'materialsAndRules') && (
            <div className="flex flex-wrap gap-2">
              {dict[tab].length === 0 && (
                <p className="text-sm text-slate-500">此分類尚無自訂詞條。</p>
              )}
              {dict[tab].map((val) => (
                <div
                  key={val}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 shadow-sm"
                >
                  <span>{val}</span>
                  <button
                    type="button"
                    onClick={() => removeStringItemFromDict(tab, val)}
                    aria-label={`刪除詞條 ${val}`}
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 跨裝置備份碼匯出與匯入 */}
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">📦 換手機／跨電腦詞庫備份碼</h2>
              <p className="text-xs text-slate-500">
                匯出單行備份碼貼到 LINE Keep，在另一台裝置貼回即可一鍵合併全部人名電話與保管車號。
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportCode}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
            >
              {copiedBackup ? (
                <>
                  <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                  <span>已複製備份碼</span>
                </>
              ) : (
                <>
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>產生並複製備份碼</span>
                </>
              )}
            </button>
          </div>

          <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
            <label htmlFor="dict-backup-code" className="visually-hidden">
              詞庫備份碼輸入框
            </label>
            <input
              id="dict-backup-code"
              type="text"
              value={backupText}
              onChange={(e) => setBackupText(e.target.value)}
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="貼上 OPS-DICT-V1:... 備份碼即可匯入合併"
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs text-slate-700"
            />
            <button
              type="button"
              onClick={handleImportCode}
              disabled={!backupText.trim()}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              {backupText.startsWith('OPS-DICT') ? (
                <Upload className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4" aria-hidden="true" />
              )}
              <span>匯入合併</span>
            </button>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
};
