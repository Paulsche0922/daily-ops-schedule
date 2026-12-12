import type { DailyScheduleDoc } from '../types/schedule';

/**
 * 🛡 留職編組：貼上別人整理好的訊息 → 自動判定分組與「職稱：姓名」→ 整理成統一格式全文。
 * 認不出的行原樣保留（不猜），只去掉分隔線、工管表標題等雜訊。
 */
export interface RosterRow {
  role: string; // 職稱（認不出時為空字串，name 放整行原文）
  name: string;
}
export interface RosterGroup {
  title: string;
  rows: RosterRow[];
}
export interface RosterParseResult {
  groups: RosterGroup[];
  text: string;
  dutyRoster: DailyScheduleDoc['dutyRoster'];
  commandPostRoster: DailyScheduleDoc['commandPostRoster'];
  /** 已辨識出「職稱：姓名」的筆數 */
  recognized: number;
  /** 認不出職稱、原樣保留的行 */
  unrecognized: string[];
  /** 略過的雜訊行（分隔線、工管表標題、行程內容等） */
  skipped: string[];
}

const DEFAULT_GROUP = '留職編組';

// 沒有冒號時，用常見職稱判斷「值日官 上尉王小明」這種寫法
const ROLE_WORDS = [
  '戰情中心高勤官',
  '戰情中心留守主官',
  '總值日官',
  '副值日官',
  '留守主官',
  '值日官',
  '值星官',
  '高勤官',
  '指管長',
  '安全士官',
  '衛哨長',
  '督察官',
  '值勤官',
  '值班官',
  '值日士官',
  '值星士官',
  '留守人員',
];
const ROLE_SPACE_RE = new RegExp(`^(${ROLE_WORDS.join('|')})\\s+(.+)$`);

const DECO_HEAD_RE = /^[\s\u3000\p{Extended_Pictographic}\uFE0F\u200d▫▪•●◆◇■□○◎☆★·・\-*>＞]+/u;
const NUMBER_HEAD_RE = /^(?:\d{1,2}\s*[.、．)）]|[（(]\s*\d{1,2}\s*[)）]|[一二三四五六七八九十]{1,3}\s*[、.．])\s*/;
const SEPARATOR_RE = /^[\s━─—=\-_*~.。．·・]{3,}$/;
const TIME_LEAD_RE = /^\D{0,4}(?:[01]\d|2[0-3])[0-5]\d(?:\s*[-~～至]\s*\d{4})?\s*\S/;
const ROSTER_HINT_RE = /留職編組|留守編組|戰情中心|值勤編組|留守名單|值日編組/;

function stripDeco(s: string): string {
  return s.replace(DECO_HEAD_RE, '').replace(NUMBER_HEAD_RE, '').replace(DECO_HEAD_RE, '').trim();
}

function headingOf(line: string): string | null {
  const raw = line.trim();
  const t = stripDeco(raw);
  if (!t) return null;
  const br = t.match(/^[【[〔〈《<＜](.+?)[】\]〕〉》>＞]\s*[：:]?$/);
  if (br) return br[1].trim();
  if (/[：:]/.test(t.replace(/[：:]\s*$/, ''))) return null;
  if (ROLE_SPACE_RE.test(t)) return null;
  const title = t.replace(/[：:]\s*$/, '').trim();
  if (title.length > 16) return null;
  if (/^(?:[上中少]將|[上中少]校|[上中少]尉|准尉|士官長|[上中下]士|[一二上]兵)/.test(title)) return null;
  const decorated = /^[🌟⭐✨◎■□◆◇]/u.test(raw);
  if (decorated || ROSTER_HINT_RE.test(title) || /編組|名單|輪值|值勤|留守$/.test(title)) return title;
  return null;
}

function splitPairs(t: string): string[] {
  return t
    .split(/[｜|]/)
    .flatMap((seg) => seg.split(/[\s\u3000]+(?=[^\s\u3000：:｜|]{1,10}[：:])/))
    .map((s) => s.trim())
    .filter(Boolean);
}

function isEmptyValue(v: string): boolean {
  const t = v.trim();
  return !t || t === '無' || t === '—' || t === '-';
}

export function parseRosterText(raw: string): RosterParseResult {
  let lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const skipped: string[] = [];

  // 整份工管表貼進來時：只取留職編組那段之後的內容
  const firstHint = lines.findIndex((l) => ROSTER_HINT_RE.test(l) && headingOf(l) !== null);
  if (firstHint > 0) {
    const before = lines.slice(0, firstHint);
    const looksLikeSchedule = before.some((l) => /工管表/.test(l) || TIME_LEAD_RE.test(stripDeco(l)));
    if (looksLikeSchedule) {
      skipped.push(...before.map((l) => l.trim()).filter(Boolean));
      lines = lines.slice(firstHint);
    }
  }

  const groups: RosterGroup[] = [];
  const unrecognized: string[] = [];
  let current: RosterGroup | null = null;
  let recognized = 0;
  const ensureGroup = () => {
    if (!current) {
      current = { title: DEFAULT_GROUP, rows: [] };
      groups.push(current);
    }
    return current;
  };
  const pushRow = (row: RosterRow) => {
    const g = ensureGroup();
    if (!g.rows.some((r) => r.role === row.role && r.name === row.name)) g.rows.push(row);
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (SEPARATOR_RE.test(trimmed) || /工管表/.test(trimmed) || /^共\s*\d+\s*項/.test(trimmed)) {
      skipped.push(trimmed);
      continue;
    }
    const heading = headingOf(trimmed);
    if (heading) {
      const existing = groups.find((g) => g.title === heading);
      current = existing || { title: heading, rows: [] };
      if (!existing) groups.push(current);
      continue;
    }
    const t = stripDeco(trimmed);
    if (!t) continue;
    for (const seg of splitPairs(t)) {
      const kv = seg.match(/^([^：:]{1,14})[：:]\s*(.*)$/);
      if (kv) {
        const role = stripDeco(kv[1]).replace(/[\s\u3000]/g, '');
        const name = kv[2].trim();
        if (isEmptyValue(name)) continue;
        if (role) {
          pushRow({ role, name });
          recognized += 1;
          continue;
        }
      }
      const rs = seg.match(ROLE_SPACE_RE);
      if (rs) {
        if (!isEmptyValue(rs[2])) {
          pushRow({ role: rs[1], name: rs[2].trim() });
          recognized += 1;
        }
        continue;
      }
      pushRow({ role: '', name: seg });
      unrecognized.push(seg);
    }
  }

  const nonEmpty = groups.filter((g) => g.rows.length > 0);
  const text = rosterGroupsToText(nonEmpty);

  const duty = { unitCommander: '', dutyOfficer: '' };
  const cp = { commander: '', seniorOfficer: '', controller: '' };
  for (const g of nonEmpty) {
    const isCp = /戰情/.test(g.title);
    for (const r of g.rows) {
      if (!r.role) continue;
      if (/留守主官/.test(r.role) || r.role === '主官') {
        if (isCp || /戰情/.test(r.role)) cp.commander ||= r.name;
        else duty.unitCommander ||= r.name;
      } else if (/^值日官$/.test(r.role)) duty.dutyOfficer ||= r.name;
      else if (/高勤官/.test(r.role)) cp.seniorOfficer ||= r.name;
      else if (/指管長/.test(r.role)) cp.controller ||= r.name;
    }
  }

  return { groups: nonEmpty, text, dutyRoster: duty, commandPostRoster: cp, recognized, unrecognized, skipped };
}

export function rosterGroupsToText(groups: RosterGroup[], compact = false): string {
  return groups
    .filter((g) => g.rows.length > 0)
    .map((g) => [`🌟${g.title}`, ...g.rows.map((r) => (r.role ? `${r.role}：${r.name}` : r.name))].join('\n'))
    .join(compact ? '\n' : '\n\n');
}

/** 單日留職編組全文：優先用貼上整理過的全文，沒有就用舊欄位組出來 */
export function rosterTextOf(doc: Pick<DailyScheduleDoc, 'dutyRoster' | 'commandPostRoster' | 'rosterText'> | null | undefined, compact = false): string {
  if (!doc) return '';
  const saved = (doc.rosterText || '').trim();
  if (saved) return compact ? saved.replace(/\n{2,}/g, '\n') : saved;
  const groups: RosterGroup[] = [];
  const d = doc.dutyRoster;
  const c = doc.commandPostRoster;
  const dutyRows: RosterRow[] = [];
  if (d?.unitCommander?.trim()) dutyRows.push({ role: '留守主官', name: d.unitCommander.trim() });
  if (d?.dutyOfficer?.trim()) dutyRows.push({ role: '值日官', name: d.dutyOfficer.trim() });
  if (dutyRows.length) groups.push({ title: '留職編組', rows: dutyRows });
  const cpRows: RosterRow[] = [];
  if (c?.commander?.trim()) cpRows.push({ role: '留守主官', name: c.commander.trim() });
  if (c?.seniorOfficer?.trim()) cpRows.push({ role: '戰情中心高勤官', name: c.seniorOfficer.trim() });
  if (c?.controller?.trim()) cpRows.push({ role: '指管長', name: c.controller.trim() });
  if (cpRows.length) groups.push({ title: '防衛部戰情中心', rows: cpRows });
  return rosterGroupsToText(groups, compact);
}
