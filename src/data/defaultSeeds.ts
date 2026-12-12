import type { DailyScheduleDoc, ManpowerConfig, PersonalDictionary, ScenarioSnippet, ScheduleItem } from '../types/schedule';

/**
 * 內建預設值（v5）
 * - 不內建任何單位、營區、人員、車號、地點或範本內容。
 * - 下拉選單（營區、單位）一開始沒有選項，請先到「常用儲存 → 下拉選項」貼上設定。
 * - 畫面上的「例：…」提示一律使用虛構範例。
 */

/** 舊版解析器相容用（已不再內建單位；實際選項來自「常用儲存」） */
export const UNIT_LIST: readonly string[] = [];
export const COMPANY_UNITS: string[] = [];
export const INDEPENDENT_CAMP_ZONES: { zone: string; keywords: string[] }[] = [];

export function createEmptyManpower(quotaText = ''): ManpowerConfig {
  return {
    mode: 'quota',
    quotaText,
    unitCounts: {},
    includeVehicleCrew: false,
    namedByUnit: {},
  };
}

/** 不內建情境範本 */
export const DEFAULT_SCENARIO_SNIPPETS: ScenarioSnippet[] = [];

/** 常用儲存預設全空：人員、車輛、地點、物品、行程範本、下拉選項都由使用者自行建立 */
export const DEFAULT_PERSONAL_DICTIONARY: PersonalDictionary = {
  people: [],
  vehicles: [],
  locations: [],
  uniforms: [],
  materialsAndRules: [],
  savedItems: [],
  camps: [],
  units: [],
  groups: [],
};

/** 新的一天：留職編組預設空白，不帶入任何人名 */
export function createDefaultScheduleDoc(date: string, status: 'open' | 'locked' = 'open'): DailyScheduleDoc {
  return {
    date,
    status,
    dutyRoster: {
      unitCommander: '',
      dutyOfficer: '',
    },
    commandPostRoster: {
      commander: '',
      seniorOfficer: '',
      controller: '',
    },
    approvedAt: status === 'locked' ? Date.now() : undefined,
    updatedAt: Date.now(),
  };
}

/** 本機模式首次啟動不再塞入示範行程 */
export function buildInitialDemoItems(_todayDate: string, _tomorrowDate: string): Record<string, ScheduleItem[]> {
  return {};
}
