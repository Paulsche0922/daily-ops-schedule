import type { ScheduleItem } from '../types/schedule';
import { toUnified } from './unified';

export type RoleBadgeTier = 'commander' | 'battalion' | 'company';

export interface RoleBadgeMeta {
  tier: RoleBadgeTier;
  label: string;
  /** 淺底卡片色標（刻意避開「已修改」高亮使用的琥珀黃色） */
  cls: string;
  /** 核定後深色反白高亮卡片上維持高對比的色標樣式 */
  invertedCls: string;
}

export const ROLE_BADGE_META: Record<RoleBadgeTier, RoleBadgeMeta> = {
  commander: {
    tier: 'commander',
    label: '防衛部高勤',
    cls: 'bg-purple-700 text-white ring-1 ring-purple-800/30',
    invertedCls: 'bg-purple-300 text-purple-950 ring-1 ring-purple-200',
  },
  battalion: {
    tier: 'battalion',
    label: '營級',
    cls: 'bg-blue-600 text-white ring-1 ring-blue-700/30',
    invertedCls: 'bg-blue-300 text-blue-950 ring-1 ring-blue-200',
  },
  company: {
    tier: 'company',
    label: '連級',
    cls: 'bg-cyan-100 text-cyan-900 ring-1 ring-cyan-500/80',
    invertedCls: 'bg-cyan-200 text-cyan-950 ring-1 ring-cyan-100',
  },
};

const COMMANDER_RE = /(?:副?指揮官|副?參謀長|政戰副?主任|(?:防衛部|指揮部)高勤)(?!室)/;
const BATTALION_RE = /(?:副?營長|參謀主任|營輔導長|營士官(?:督導)?長|營士督長|營督導長)(?!室)/;
const NON_COMPANY_COUNSELOR_RE = /(?:營|旅|群|指|總)輔導長室?/g;
const COMPANY_RE = /(?:副?連長|連士官(?:督導)?長|連士督長|連督導長|連?輔導長|連級?主[官管])(?!室)/;

/**
 * 依「主持長官」「與會人員」「承辦人」三個欄位偵測所有符合的職務層級：
 * 同一行程若同時出現多個層級，依序回傳全部符合層級（防衛部高勤、營級、連級）。
 */
export function detectRoleTiersFromTexts(
  texts: readonly (string | undefined | null)[]
): RoleBadgeTier[] {
  const cleaned = texts
    .map((t) => (t || '').replace(/\s+/g, '').trim())
    .filter((t) => t !== '' && t !== '無');

  if (cleaned.length === 0) return [];

  const tiers: RoleBadgeTier[] = [];
  if (cleaned.some((t) => COMMANDER_RE.test(t))) tiers.push('commander');
  if (cleaned.some((t) => BATTALION_RE.test(t))) tiers.push('battalion');
  if (cleaned.some((t) => COMPANY_RE.test(t.replace(NON_COMPANY_COUNSELOR_RE, '')))) {
    tiers.push('company');
  }
  return tiers;
}

export const ROLE_SQUARE_BY_TIER: Record<RoleBadgeTier, string> = {
  commander: '🟥',
  battalion: '🟧',
  company: '🟨',
};

export const DEFAULT_ROLE_SQUARE = '⬛️';

export const ROLE_SQUARE_LEGEND: readonly { square: string; label: string }[] = [
  { square: '🟥', label: '防衛部高勤' },
  { square: '🟧', label: '營級' },
  { square: '🟨', label: '連級' },
  { square: '⬛️', label: '其餘行程' },
];

const TIER_ORDER: readonly RoleBadgeTier[] = ['commander', 'battalion', 'company'];
const EMOJI_STRIP_RE = /(?:\p{Extended_Pictographic}|\u{FE0F}|\u{200D}|\u{20E3})/gu;

/** 依層級清單輸出單一最高層級方塊（🟥 防衛部高勤 ＞ 🟧 營級 ＞ 🟨 連級；皆無時回傳 ⬛️） */
export function roleTopSquareFromTiers(tiers: readonly RoleBadgeTier[]): string {
  for (const t of TIER_ORDER) {
    if (tiers.includes(t)) return ROLE_SQUARE_BY_TIER[t];
  }
  return DEFAULT_ROLE_SQUARE;
}

export function roleBadgesOf(item: ScheduleItem): RoleBadgeMeta[] {
  const u = toUnified(item);
  return detectRoleTiersFromTexts([u.host, ...u.attendees, u.convenorName]).map(
    (tier) => ROLE_BADGE_META[tier]
  );
}

/** 依「主持長官、與會人員、承辦人」輸出單一最高層級方塊（供 LINE／簡訊純文字使用） */
export function roleTopSquareOf(item: ScheduleItem): string {
  const u = toUnified(item);
  return roleTopSquareFromTiers(detectRoleTiersFromTexts([u.host, ...u.attendees, u.convenorName]));
}

/** 將行程日期 YYYY-MM-DD 轉為 MM/DD（無效或空字串回傳空字串） */
export function formatItemShortDate(date: string | undefined): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  return `${date.slice(5, 7)}/${date.slice(8, 10)}`;
}

/** 移除除四種方塊以外的行程內文 Emoji（先將箭頭 Emoji 轉為純文字 →，完整保留行程文字） */
export function stripScheduleEmojis(text: string): string {
  return text.replace(/➡️|➡/gu, '→').replace(EMOJI_STRIP_RE, '');
}
