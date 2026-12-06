import type React from 'react';
import { UNIT_LIST } from '../data/defaultSeeds';
import type { ContactPerson } from '../types/schedule';

export interface ParsedVehicleQuickItem {
  plate: string;
  icon: '🚗' | '🚛';
  purpose: string;
  custodianUnit: string;
  custodianName?: string;
  custodianPhone?: string;
}

const TW_MOBILE_REGEX = /(09\d{2})[-\s]?(\d{3})[-\s]?(\d{3})/;
const PRIMARY_SPLIT_REGEX = /[/;；、,，\n]+/;
const PLATE_REGEX = /(軍[0-9A-Z]-[0-9]{4,6}|[A-Z0-9]{2,4}-[0-9A-Z]{2,5})/i;

/**
 * IME-safe Enter key check (prevents splitting while composing Zhuyin/Cangjie/Pinyin in Safari/Edge/Chrome)
 */
export function isIMESafeEnter(e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): boolean {
  if (e.key !== 'Enter' || e.shiftKey) return false;
  if (e.nativeEvent.isComposing || e.keyCode === 229) return false;
  return true;
}

export function formatTaiwanPhone(raw: string): string | undefined {
  const match = raw.match(TW_MOBILE_REGEX);
  if (!match) return undefined;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * 將連打字串切分為乾淨陣列（支援 / ; ； 、 , ， 換行，或無分隔符時的雙空白切分）
 */
export function splitBatchTokens(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) return [];

  let parts: string[];
  if (PRIMARY_SPLIT_REGEX.test(trimmed)) {
    parts = trimmed.split(PRIMARY_SPLIT_REGEX);
  } else if (/\s{2,}/.test(trimmed)) {
    parts = trimmed.split(/\s{2,}/);
  } else {
    parts = [trimmed];
  }

  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * 解析單筆或連打人員字串（自動萃取手機號碼與連隊歸屬）
 * 例："上兵賴清德 0912345678；下士韓國瑜、砲二連 少尉蔡英文"
 */
export function splitAndParsePeople(input: string, defaultUnit?: string): ContactPerson[] {
  const tokens = splitBatchTokens(input);
  const results: ContactPerson[] = [];

  for (const raw of tokens) {
    let working = raw;
    let phone: string | undefined;

    const phoneMatch = working.match(TW_MOBILE_REGEX);
    if (phoneMatch) {
      phone = `${phoneMatch[1]}-${phoneMatch[2]}-${phoneMatch[3]}`;
      working = working.replace(phoneMatch[0], ' ').trim();
    }

    // 偵測是否夾帶連隊名稱，例如 "砲二連 中尉楊華仲" 或 "中尉楊華仲(砲二連)"
    let detectedUnit = defaultUnit;
    for (const u of UNIT_LIST) {
      const parenRegex = new RegExp(`[（(]${u}[)）]`);
      const prefixRegex = new RegExp(`^${u}\\s+`);
      if (parenRegex.test(working)) {
        detectedUnit = u;
        working = working.replace(parenRegex, '').trim();
        break;
      }
      if (prefixRegex.test(working)) {
        detectedUnit = u;
        working = working.replace(prefixRegex, '').trim();
        break;
      }
    }

    // 清除多餘電話符號或括號殘留
    const rankName = working
      .replace(/[📞📱()（）]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (rankName) {
      results.push({
        rankName,
        unit: detectedUnit,
        phone,
      });
    }
  }

  return results;
}

/**
 * 車號快速連打解析
 * 例："軍3-24146 愛民打掃車 營部連 中士林大明 0933111222"
 */
export function splitAndParseVehicles(input: string): ParsedVehicleQuickItem[] {
  const tokens = splitBatchTokens(input);
  const results: ParsedVehicleQuickItem[] = [];

  const heavyKeywords = ['彈藥', '打掃', '載運', '中戰', '大貨', '卡車', '油罐', '工程'];
  const knownPurposes = [
    '彈藥車',
    '人員載運',
    '採買車',
    '愛民打掃車',
    '便當運送車',
    '行政車',
    '救護車',
    '督導車',
    '押運車',
  ];

  for (const raw of tokens) {
    let working = raw;
    let custodianPhone: string | undefined;

    const phoneMatch = working.match(TW_MOBILE_REGEX);
    if (phoneMatch) {
      custodianPhone = `${phoneMatch[1]}-${phoneMatch[2]}-${phoneMatch[3]}`;
      working = working.replace(phoneMatch[0], ' ').trim();
    }

    const plateMatch = working.match(PLATE_REGEX);
    if (!plateMatch) continue;

    const plate = plateMatch[1].toUpperCase();
    working = working.replace(plateMatch[0], ' ').trim();

    let custodianUnit = '營部連';
    for (const u of UNIT_LIST) {
      if (working.includes(u)) {
        custodianUnit = u;
        working = working.replace(u, ' ').trim();
        break;
      }
    }

    let purpose = '';
    for (const kp of knownPurposes) {
      if (working.includes(kp)) {
        purpose = kp;
        working = working.replace(kp, ' ').trim();
        break;
      }
    }

    const remainingParts = working
      .replace(/[｜|()（）]/g, ' ')
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (!purpose && remainingParts.length > 0) {
      purpose = remainingParts.shift() || '行政勤務';
    }
    if (!purpose) {
      purpose = '行政勤務';
    }

    const custodianName = remainingParts.join('') || undefined;
    const isHeavy = heavyKeywords.some((kw) => purpose.includes(kw)) || raw.includes('🚛');

    results.push({
      plate,
      icon: isHeavy ? '🚛' : '🚗',
      purpose,
      custodianUnit,
      custodianName,
      custodianPhone,
    });
  }

  return results;
}
