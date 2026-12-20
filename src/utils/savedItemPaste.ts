import type { PersonalDictionary, SavedItemTemplate, ScheduleItem } from '../types/schedule';
import { buildSavedTemplate } from '../components/UnifiedEditor';
import type { PasteBad, PasteResult } from './dictPaste';
import { entryToScheduleItem, parsePastedSchedule } from './pasteParser';
import { computeEndTime, createBlankUnifiedItem, kindOf, KIND_META, splitMulti } from './unified';

/**
 * ⭐ 常用行程「整段貼上批次建立」解析器（不需綁定日期、不寫入任何日期的工管表）
 *
 * 主格式：【LINE 一鍵複製簡訊版本】（支援單筆或多筆連貼）：
 *   📋0750-0820 體重與專案檢測📍甲營區－醫務室
 *   🎖主持長官：少校張大明
 *   👤承辦人：甲單位 中尉王小明
 *   👥與會人員：A1、A2、A3組人員
 *   🎒攜帶物品：錄影器與腳架*1組
 *   （亦支援 📌會議、🚗派車明細、📝備註；即使原文含日期標題或項次編號也會自動忽略日期與編號，僅存為常用行程範本）
 *
 * 向下相容：若整段文字明確為舊版「時間/名稱/地點/...」斜線欄位格式，仍可正常匯入。
 */

const TIME_TOKEN_RE =
  /^(?:(待定|時間待定|未定|待確認)|(\d{1,2})[:：]?(\d{2})(?:\s*[-~～至到]\s*(\d{1,2})[:：]?(\d{2}))?)$/;

const MULTILINE_SIGNAL_RE =
  /(?:^|\n)\s*(?:[🟥🟧🟨⬛📋📌🎖👤👥🎒🚗📝🚩▫️▪️]|.*📍|(?:時間|地點|主持(?:人|長官)?|承辦(?:人)?|聯絡(?:人)?|與會(?:人員)?|參加(?:人員)?|攜帶(?:物品)?|派車|用車|集合點|集結上車|備註|注意事項)\s*[：:])/u;

/** 判斷單行是否為「時間＋空白＋標題」的 LINE 簡訊首行（例：0750-0820 驗尿/BMI量體重、待確認 專案會議） */
const LINE_SPACE_HEADER_RE =
  /^\s*(?:\d{1,2}[.、)）]\s*)?(?:待定|時間待定|待確認|時間待確認|未定|\d{1,2}[:：]?\d{2}(?:\s*[-~～至到]\s*\d{1,2}[:：]?\d{2})?)\s+\S/u;

/** 判斷是否明確為舊版「時間/名稱/地點/...」斜線分隔格式 */
function isLegacySlashFormat(trimmed: string): boolean {
  if (MULTILINE_SIGNAL_RE.test(trimmed)) return false;
  const contentLines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^[=─—\-_~～.。…]{2,}$/.test(l));
  if (contentLines.length === 0) return false;
  return contentLines.every((l) => {
    if (LINE_SPACE_HEADER_RE.test(l)) return false;
    const cols = l.split(/[/／｜|]/).map((c) => c.trim());
    if (cols.length < 2) return false;
    const firstTime = parseTimeCol(cols[0] ?? '');
    return (firstTime.matched && Boolean(cols[0])) || cols.length >= 3;
  });
}

function parseTimeCol(raw: string): {
  matched: boolean;
  startTime: string;
  endTime: string;
  isTBD: boolean;
  customTimeLabel?: string;
} {
  const s = raw.trim();
  if (!s) return { matched: true, startTime: '', endTime: '', isTBD: true };
  const m = s.match(TIME_TOKEN_RE);
  if (!m) return { matched: false, startTime: '', endTime: '', isTBD: false };
  if (m[1]) return { matched: true, startTime: '', endTime: '', isTBD: true, customTimeLabel: '待定' };
  const sh = Number(m[2]);
  const sm = Number(m[3]);
  if (sh > 23 || sm > 59) return { matched: false, startTime: '', endTime: '', isTBD: false };
  const startTime = `${String(sh).padStart(2, '0')}${String(sm).padStart(2, '0')}`;
  let endTime = '';
  if (m[4] !== undefined && m[5] !== undefined) {
    const eh = Number(m[4]);
    const em = Number(m[5]);
    if (eh > 23 || em > 59) return { matched: false, startTime: '', endTime: '', isTBD: false };
    endTime = `${String(eh).padStart(2, '0')}${String(em).padStart(2, '0')}`;
  }
  return { matched: true, startTime, endTime, isTBD: false };
}

function parseRouteLocations(raw: string): { locations: string[]; routeMode: 'venue' | 'route' } {
  const s = raw.trim();
  if (!s || s === '無') return { locations: [], routeMode: 'venue' };
  if (/(?:➡️|➡|→|->)/.test(s)) {
    const parts = s
      .split(/\s*(?:➡️|➡|→|->)\s*/)
      .map((x) => x.trim())
      .filter(Boolean);
    return { locations: parts, routeMode: parts.length > 1 ? 'route' : 'venue' };
  }
  return { locations: splitMulti(s), routeMode: 'venue' };
}

function enrichFromDict(item: ScheduleItem, dict: PersonalDictionary): ScheduleItem {
  const next = { ...item };
  if (next.convenor?.rankName) {
    const hit = dict.people.find((p) => p.rankName === next.convenor?.rankName);
    if (hit) {
      next.convenor = {
        ...next.convenor,
        unit: next.convenor.unit || hit.unit || '',
        phone: next.convenor.phone || hit.phone || '',
      };
    }
  }
  if (next.vehicleGroups?.length) {
    next.vehicleGroups = next.vehicleGroups.map((g) => ({
      ...g,
      vehicles: (g.vehicles || []).map((v) => {
        const hit = dict.vehicles.find((dv) => dv.plate.toUpperCase() === (v.plate || '').trim().toUpperCase());
        if (!hit) return v;
        return {
          ...v,
          plate: hit.plate,
          icon: v.icon || hit.icon,
          vehicleType: v.vehicleType || hit.vehicleType || '',
          custodianUnit: v.custodianUnit || hit.custodianUnit || '',
        };
      }),
    }));
  }
  return next;
}

function toTemplateWithIndex(item: ScheduleItem, idx: number, baseTs: number): SavedItemTemplate {
  const tpl = buildSavedTemplate(item);
  return {
    ...tpl,
    id: `saved-${baseTs}-${idx}`,
    createdAt: baseTs + idx,
  };
}

export function parseSavedItemsPaste(text: string, dict: PersonalDictionary): PasteResult<SavedItemTemplate> {
  const trimmed = text.trim();
  if (!trimmed) return { ok: [], bad: [] };

  const baseTs = Date.now();

  // 主模式：LINE 一鍵複製簡訊格式（含單行／多行、含或不含圖示皆可）
  if (!isLegacySlashFormat(trimmed)) {
    const parsed = parsePastedSchedule(trimmed, '2000-01-01', '2000-01-01', {
      units: dict.units,
      camps: dict.camps,
    });
    const ok: SavedItemTemplate[] = [];
    const bad: PasteBad[] = [];
    parsed.entries.forEach((entry, idx) => {
      const cleanTitle = (entry.title || '').trim();
      if (!cleanTitle || cleanTitle === '（未命名）') {
        bad.push({ line: entry.raw.join(' '), reason: '缺少行程／會議名稱' });
        return;
      }
      const rawItem = entryToScheduleItem(entry, (idx + 1) * 10);
      if (!entry.timeOk) {
        rawItem.startTime = '';
        rawItem.endTime = '';
        rawItem.isTBD = true;
        if (!rawItem.customTimeLabel) {
          rawItem.diagnosticWarnings = [];
        }
      }
      const enriched = enrichFromDict(rawItem, dict);
      ok.push(toTemplateWithIndex(enriched, idx, baseTs));
    });
    if (ok.length === 0 && bad.length === 0) {
      bad.push({ line: trimmed.split(/\r?\n/)[0] || trimmed, reason: '未能辨識出行程名稱，請參考上方範例格式修改' });
    }
    return { ok, bad };
  }

  // 模式 B：單行斜線格式「時間/名稱/地點/主持長官/承辦人/與會人員/攜帶物品/備註」
  const ok: SavedItemTemplate[] = [];
  const bad: PasteBad[] = [];

  const lines = trimmed.split(/\r?\n/);
  lines.forEach((rawLine, idx) => {
    const line = rawLine
      .replace(/^[\s•・·\-–—*＊]+/u, '')
      .replace(/^(?:\d{1,2}[.、)）]|[（(]\d{1,2}[)）])\s*/, '')
      .trim();
    if (!line || /^[=─—\-_~～.。…]{2,}$/.test(line)) return;

    const cols = line.split(/[/／｜|]/).map((c) => c.trim());
    let offset = 0;
    let timeInfo = parseTimeCol(cols[0] ?? '');

    // 若第一欄純粹是數字／冒號／橫線卻不是合法時間（例如誤打成 0930-01030 或 2500），直接提示修正時間格式
    if (!timeInfo.matched) {
      const col0 = (cols[0] ?? '').trim();
      if (/^[\d:：\-~～至到\s]+$/.test(col0)) {
        bad.push({
          line: rawLine.trim(),
          reason: `時間「${col0}」格式有誤（請填 4 碼如 0830-0930、0830，或寫「待定」）`,
        });
        return;
      }
      // 第一欄是一般文字名稱（例：「環境整理/甲營區」簡寫），時間預設待定
      timeInfo = { matched: true, startTime: '', endTime: '', isTBD: true };
      offset = -1;
    }

    const getCol = (pos: number): string => {
      const val = (cols[pos + offset] ?? '').trim();
      return val === '無' || val === '-' ? '' : val;
    };

    let rawTitle = getCol(1);
    if (!rawTitle) {
      bad.push({ line: rawLine.trim(), reason: '缺少行程／會議名稱（第 2 欄必填，格式：時間/名稱/地點/...）' });
      return;
    }

    let explicitKind: 'meeting' | 'task' | undefined;
    if (/^(?:📌|【會議】|\[會議\])/.test(rawTitle)) {
      explicitKind = 'meeting';
      rawTitle = rawTitle.replace(/^(?:📌|【會議】|\[會議\])\s*/, '').trim();
    } else if (/^(?:📋|【行程】|\[行程\])/.test(rawTitle)) {
      explicitKind = 'task';
      rawTitle = rawTitle.replace(/^(?:📋|【行程】|\[行程\])\s*/, '').trim();
    }

    const locCol = getCol(2);
    const hostCol = getCol(3);
    const convCol = getCol(4);
    const attCol = getCol(5);
    const carryCol = getCol(6);
    const remarkCol = cols
      .slice(7 + offset)
      .map((c) => c.trim())
      .filter((c) => c && c !== '無')
      .join('／');

    const inferredKind = explicitKind ?? kindOf({ title: rawTitle, kind: undefined, categoryIcon: '📋' });
    const base = createBlankUnifiedItem('2000-01-01', inferredKind);
    const { locations, routeMode } = parseRouteLocations(locCol);

    let durationMinutes: number | undefined;
    if (!timeInfo.isTBD && timeInfo.startTime && timeInfo.endTime) {
      const s = Number(timeInfo.startTime.slice(0, 2)) * 60 + Number(timeInfo.startTime.slice(2));
      const e = Number(timeInfo.endTime.slice(0, 2)) * 60 + Number(timeInfo.endTime.slice(2));
      if (e > s) durationMinutes = e - s;
    }

    const item: ScheduleItem = enrichFromDict(
      {
        ...base,
        kind: inferredKind,
        categoryIcon: KIND_META[inferredKind].icon,
        title: rawTitle,
        startTime: timeInfo.isTBD ? '' : timeInfo.startTime,
        endTime: timeInfo.isTBD
          ? ''
          : timeInfo.endTime || computeEndTime(timeInfo.startTime, durationMinutes),
        customTimeLabel: timeInfo.isTBD ? timeInfo.customTimeLabel : undefined,
        durationMinutes,
        isTBD: timeInfo.isTBD,
        locations,
        routeMode,
        host: hostCol ? { rankName: hostCol } : undefined,
        convenor: convCol ? { rankName: convCol } : undefined,
        attendees: attCol ? splitMulti(attCol) : [],
        carryItems: carryCol ? splitMulti(carryCol) : [],
        needVehicle: false,
        vehicleGroups: [],
        remark: remarkCol,
      },
      dict
    );

    ok.push(toTemplateWithIndex(item, idx, baseTs));
  });

  return { ok, bad };
}
