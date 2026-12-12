import { DEFAULT_PERSONAL_DICTIONARY } from '../data/defaultSeeds';
import { hashText, LEGACY_DEFAULT_HASHES } from '../data/legacyDefaults';
import type { ContactPerson, PersonalDictionary, SavedItemTemplate } from '../types/schedule';

const DICT_STORAGE_KEY = 'daily_ops_personal_dict_v2';
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((cb) => cb());
}

function freshDefaults(): PersonalDictionary {
  return JSON.parse(JSON.stringify(DEFAULT_PERSONAL_DICTIONARY)) as PersonalDictionary;
}

export function getPersonalDictionary(): PersonalDictionary {
  if (typeof window === 'undefined') return freshDefaults();
  try {
    const raw = window.localStorage.getItem(DICT_STORAGE_KEY);
    if (!raw) {
      return freshDefaults();
    }
    const parsed = JSON.parse(raw) as Partial<PersonalDictionary>;
    return {
      people: Array.isArray(parsed.people) ? parsed.people : DEFAULT_PERSONAL_DICTIONARY.people,
      vehicles: Array.isArray(parsed.vehicles) ? parsed.vehicles : DEFAULT_PERSONAL_DICTIONARY.vehicles,
      locations: Array.isArray(parsed.locations) ? parsed.locations : DEFAULT_PERSONAL_DICTIONARY.locations,
      uniforms: Array.isArray(parsed.uniforms) ? parsed.uniforms : DEFAULT_PERSONAL_DICTIONARY.uniforms,
      materialsAndRules: Array.isArray(parsed.materialsAndRules)
        ? parsed.materialsAndRules
        : DEFAULT_PERSONAL_DICTIONARY.materialsAndRules,
      savedItems: Array.isArray(parsed.savedItems) ? parsed.savedItems : DEFAULT_PERSONAL_DICTIONARY.savedItems || [],
      camps: Array.isArray(parsed.camps) ? parsed.camps.filter((x) => typeof x === 'string') : [],
      units: Array.isArray(parsed.units) ? parsed.units.filter((x) => typeof x === 'string') : [],
      vehicleTypes: Array.isArray(parsed.vehicleTypes) ? parsed.vehicleTypes.filter((x) => typeof x === 'string') : [],
    };
  } catch {
    return freshDefaults();
  }
}

export function savePersonalDictionary(dict: PersonalDictionary): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(DICT_STORAGE_KEY, JSON.stringify(dict));
  notify();
}

export function subscribePersonalDictionary(callback: () => void): () => void {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}

export function upsertPersonInDict(person: ContactPerson): void {
  const dict = getPersonalDictionary();
  const cleanName = person.rankName.trim();
  if (!cleanName) return;

  const idx = dict.people.findIndex((p) => p.rankName === cleanName);
  if (idx >= 0) {
    dict.people[idx] = {
      ...dict.people[idx],
      ...person,
      rankName: cleanName,
    };
  } else {
    dict.people.unshift({
      ...person,
      rankName: cleanName,
    });
  }
  savePersonalDictionary(dict);
}

export function removePersonFromDict(rankName: string): void {
  const dict = getPersonalDictionary();
  dict.people = dict.people.filter((p) => p.rankName !== rankName);
  savePersonalDictionary(dict);
}

export function upsertVehicleInDict(vehicle: PersonalDictionary['vehicles'][number]): void {
  const dict = getPersonalDictionary();
  const cleanPlate = vehicle.plate.trim().toUpperCase();
  if (!cleanPlate) return;

  const idx = dict.vehicles.findIndex((v) => v.plate.toUpperCase() === cleanPlate);
  const next = { ...vehicle, plate: cleanPlate };
  if (idx >= 0) {
    dict.vehicles[idx] = next;
  } else {
    dict.vehicles.unshift(next);
  }
  savePersonalDictionary(dict);
}

export function removeVehicleFromDict(plate: string): void {
  const dict = getPersonalDictionary();
  dict.vehicles = dict.vehicles.filter((v) => v.plate.toUpperCase() !== plate.toUpperCase());
  savePersonalDictionary(dict);
}

export function addStringItemToDict(
  category: 'locations' | 'uniforms' | 'materialsAndRules',
  value: string
): void {
  const clean = value.trim();
  if (!clean) return;
  const dict = getPersonalDictionary();
  if (!dict[category].includes(clean)) {
    dict[category] = [clean, ...dict[category]];
    savePersonalDictionary(dict);
  }
}

export function removeStringItemFromDict(
  category: 'locations' | 'uniforms' | 'materialsAndRules',
  value: string
): void {
  const dict = getPersonalDictionary();
  dict[category] = dict[category].filter((item) => item !== value);
  savePersonalDictionary(dict);
}

/**
 * 匯出個人詞庫為跨手機備份碼（UTF-8 安全 Base64）
 */
export function exportDictionaryBackupCode(): string {
  const dict = getPersonalDictionary();
  const json = JSON.stringify(dict);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return `OPS-DICT-V1:${btoa(binary)}`;
}

/**
 * 從備份碼或純 JSON 還原／合併個人詞庫
 */
export function importDictionaryBackupCode(code: string, merge = true): boolean {
  const trimmed = code.trim();
  if (!trimmed) return false;

  try {
    let jsonStr = trimmed;
    if (trimmed.startsWith('OPS-DICT-V1:')) {
      const b64 = trimmed.slice('OPS-DICT-V1:'.length).trim();
      const binary = atob(b64);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      jsonStr = new TextDecoder().decode(bytes);
    }

    const incoming = JSON.parse(jsonStr) as Partial<PersonalDictionary>;
    const current = getPersonalDictionary();

    if (!merge) {
      savePersonalDictionary({
        people: Array.isArray(incoming.people) ? incoming.people : [],
        vehicles: Array.isArray(incoming.vehicles) ? incoming.vehicles : [],
        locations: Array.isArray(incoming.locations) ? incoming.locations : [],
        uniforms: Array.isArray(incoming.uniforms) ? incoming.uniforms : [],
        materialsAndRules: Array.isArray(incoming.materialsAndRules) ? incoming.materialsAndRules : [],
        savedItems: Array.isArray(incoming.savedItems) ? incoming.savedItems : [],
        camps: Array.isArray(incoming.camps) ? incoming.camps : [],
        units: Array.isArray(incoming.units) ? incoming.units : [],
        vehicleTypes: Array.isArray(incoming.vehicleTypes) ? incoming.vehicleTypes : [],
      });
      return true;
    }

    for (const p of incoming.people || []) {
      if (p?.rankName) upsertPersonInDict(p);
    }
    for (const v of incoming.vehicles || []) {
      if (v?.plate) upsertVehicleInDict(v);
    }
    const merged = getPersonalDictionary();
    const mergeUnique = (a: string[], b: string[] = []) => Array.from(new Set([...b, ...a]));
    merged.locations = mergeUnique(current.locations, incoming.locations);
    merged.uniforms = mergeUnique(current.uniforms, incoming.uniforms);
    merged.materialsAndRules = mergeUnique(current.materialsAndRules, incoming.materialsAndRules);
    merged.camps = Array.from(new Set([...(current.camps || []), ...(incoming.camps || [])]));
    merged.units = Array.from(new Set([...(current.units || []), ...(incoming.units || [])]));
    merged.vehicleTypes = Array.from(new Set([...(current.vehicleTypes || []), ...(incoming.vehicleTypes || [])]));
    const savedMap = new Map<string, SavedItemTemplate>();
    for (const t of [...(current.savedItems || []), ...(incoming.savedItems || [])]) {
      if (t?.id) savedMap.set(t.id, t);
    }
    merged.savedItems = Array.from(savedMap.values());
    savePersonalDictionary(merged);
    return true;
  } catch {
    return false;
  }
}

/** ⭐ 常用行程：新增或覆寫（同名覆寫） */
export function upsertSavedItem(template: SavedItemTemplate): void {
  const dict = getPersonalDictionary();
  const list = dict.savedItems ? [...dict.savedItems] : [];
  const idx = list.findIndex((t) => t.id === template.id || t.name === template.name);
  if (idx >= 0) {
    list[idx] = { ...template, id: list[idx].id };
  } else {
    list.unshift(template);
  }
  dict.savedItems = list;
  savePersonalDictionary(dict);
}

export function removeSavedItem(id: string): void {
  const dict = getPersonalDictionary();
  dict.savedItems = (dict.savedItems || []).filter((t) => t.id !== id);
  savePersonalDictionary(dict);
}

/** 將多行文字拆成清單：一行一個、去前後空白、去空行、去重複（保留原順序） */
export function parseOptionLines(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const clean = line.replace(/^[\s•・\-*、，,]+/, '').trim();
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

function cleanUnique(list: string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const clean = raw.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

export type DictOptionKey = 'camps' | 'units' | 'vehicleTypes' | 'locations' | 'materialsAndRules';

/** 🗂 下拉選項：整批覆寫某一份清單（只影響本機這一份清單） */
export function setDictOptionList(key: DictOptionKey, list: string[]): void {
  const dict = getPersonalDictionary();
  dict[key] = cleanUnique(list);
  // 物品：舊版分成「服裝」「物品」兩份，改成單一清單後一併收進來，避免藏著看不到的選項
  if (key === 'materialsAndRules') dict.uniforms = [];
  savePersonalDictionary(dict);
}

/** 👤 人員：一行一個姓名；仍在清單上的人保留原本的單位／電話 */
export function setDictPeopleNames(names: string[]): void {
  const dict = getPersonalDictionary();
  dict.people = cleanUnique(names).map((n) => dict.people.find((p) => p.rankName === n) || { rankName: n });
  savePersonalDictionary(dict);
}

/** 🚗 車號：一行一個；仍在清單上的車保留原本的管理單位等資料 */
export function setDictPlates(plates: string[]): void {
  const dict = getPersonalDictionary();
  const list = cleanUnique(plates.map((p) => p.toUpperCase()));
  dict.vehicles = list.map(
    (pl) =>
      dict.vehicles.find((v) => v.plate.toUpperCase() === pl) || { plate: pl, icon: '🚗' as const, purpose: '', custodianUnit: '' }
  );
  savePersonalDictionary(dict);
}

/** 🎒 物品清單（舊版「服裝」也算在內） */
export function getCarryOptions(dict: PersonalDictionary = getPersonalDictionary()): string[] {
  return cleanUnique([...dict.materialsAndRules, ...dict.uniforms]);
}

// ───────── 清除舊內建範例（只比對舊版自動複製到本機的範例，使用者自建資料不受影響） ─────────
export interface LegacyDefaultsFound {
  people: string[];
  vehicles: string[];
  locations: string[];
  carry: string[];
  savedItems: string[];
  total: number;
}

export function findLegacyDefaults(dict: PersonalDictionary = getPersonalDictionary()): LegacyDefaultsFound {
  const H = LEGACY_DEFAULT_HASHES;
  const has = (list: readonly string[], v: string) => list.includes(hashText(v.trim()));
  const people = dict.people.filter((p) => has(H.people, p.rankName)).map((p) => p.rankName);
  const vehicles = dict.vehicles.filter((v) => has(H.plates, v.plate.toUpperCase())).map((v) => v.plate);
  const locations = dict.locations.filter((l) => has(H.locations, l));
  const carry = [
    ...dict.uniforms.filter((u) => has(H.uniforms, u)),
    ...dict.materialsAndRules.filter((m) => has(H.materials, m)),
  ];
  const savedItems = (dict.savedItems || [])
    .filter((t) => (H.savedIds as readonly string[]).includes(t.id))
    .map((t) => t.name);
  return {
    people,
    vehicles,
    locations,
    carry,
    savedItems,
    total: people.length + vehicles.length + locations.length + carry.length + savedItems.length,
  };
}

/** 只移除本機的舊內建範例，回傳移除筆數 */
export function removeLegacyDefaults(): number {
  const dict = getPersonalDictionary();
  const found = findLegacyDefaults(dict);
  if (found.total === 0) return 0;
  const H = LEGACY_DEFAULT_HASHES;
  const has = (list: readonly string[], v: string) => list.includes(hashText(v.trim()));
  savePersonalDictionary({
    ...dict,
    people: dict.people.filter((p) => !has(H.people, p.rankName)),
    vehicles: dict.vehicles.filter((v) => !has(H.plates, v.plate.toUpperCase())),
    locations: dict.locations.filter((l) => !has(H.locations, l)),
    uniforms: dict.uniforms.filter((u) => !has(H.uniforms, u)),
    materialsAndRules: dict.materialsAndRules.filter((m) => !has(H.materials, m)),
    savedItems: (dict.savedItems || []).filter((t) => !(H.savedIds as readonly string[]).includes(t.id)),
  });
  return found.total;
}
