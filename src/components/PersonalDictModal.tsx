import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Plus, Trash2, Upload } from 'lucide-react';
import { UNIT_LIST } from '../data/defaultSeeds';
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
  const [defaultUnit, setDefaultUnit] = useState<string>('砲二連');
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
    setTimeout(() => setStatusMsg((prev) => (prev === msg ? '' : prev)), 2500);
  };

  const handleBatchAdd = () => {
    if (!batchInput.trim()) return;

    if (tab === 'people') {
      const parsed = splitAndParsePeople(batchInput, defaultUnit);
      parsed.forEach((p) => upsertPersonInDict(p));
      flashMsg(`已加入 ${parsed.length} 員常用人員`);
    } else if (tab === 'vehicles') {
      const parsed = splitAndParseVehicles(batchInput);
      parsed.forEach((v) => upsertVehicleInDict(v));
      flashMsg(
        parsed.length > 0
          ? `已加入 ${parsed.length} 輛常用保管車`
          : '請確認包含車號格式（例：軍3-24146 採買車 營部連）'
      );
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
    { id: 'locations', label: '📍 常用地點', count: dict.locations.length },
    { id: 'uniforms', label: '👕 服裝配件', count: dict.uniforms.length },
    { id: 'materialsAndRules', label: '🛠️ 器材律定', count: dict.materialsAndRules.length },
  ];

  const placeholderMap: Record<DictTab, string> = {
    people: '支援一框連打！例：上兵賴清德 0912345678；下士韓國瑜、中士王小明 0933111222',
    vehicles: '例：軍3-24146 愛民打掃車 營部連 中士林大明 0933111222；軍3-24142 採買車 營部連',
    locations: '例：危機庫房、104前方草皮、麻園親水公園（以頓號、分號或換行連打）',
    uniforms: '例：著整齊服裝、S腰帶、反光背心、交管衣',
    materialsAndRules: '例：割草機*2台(砲二連負責)；貝殼桌*1張(砲二連)；返營向戰情室回報',
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="⚙️ 我的個人專屬常用詞庫"
      subtitle="儲存在您的手機本機，填報時可一鍵點選自動帶入級職、電話與保管車號"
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
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="dict-batch-input" className="text-sm font-bold text-emerald-950">
              ⚡ 一框連打快速新增（自動識別手機號碼與多符號切分）
            </label>
            {tab === 'people' && (
              <div className="flex items-center gap-1.5 text-xs">
                <label htmlFor="dict-default-unit" className="font-semibold text-slate-700">
                  預設歸屬單位：
                </label>
                <select
                  id="dict-default-unit"
                  value={defaultUnit}
                  onChange={(e) => setDefaultUnit(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-800"
                >
                  {UNIT_LIST.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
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
            <button
              type="button"
              onClick={handleBatchAdd}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              拆分加入詞庫
            </button>
          </div>
          {statusMsg && (
            <p role="status" className="mt-2 text-xs font-bold text-emerald-800">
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
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-slate-900">
                      {v.icon} {v.plate}（{v.purpose}）
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600">
                      保管：{v.custodianUnit}
                      {v.custodianName ? `・${v.custodianName}` : ''}
                      {v.custodianPhone ? ` (${v.custodianPhone})` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeVehicleFromDict(v.plate)}
                    aria-label={`刪除常用車輛 ${v.plate}`}
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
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
                匯出單行備份碼貼到 LINE Keep，在另一台裝置貼回即可一鍵合併全部人名電話與車號。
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
