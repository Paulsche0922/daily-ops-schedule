import { DEFAULT_PERSONAL_DICTIONARY } from '../data/defaultSeeds';
import { hashText, LEGACY_DEFAULT_HASHES } from '../data/legacyDefaults';
import type { ContactPerson, PersonalDictionary, QuickKey, SavedItemTemplate } from '../types/schedule';
import { formatCarry, splitCarry, type CarryRow, type PersonRow, type PlaceRow, type VehicleRow } from '../utils/dictPaste';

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
      groups: Array.isArray(parsed.groups) ? parsed.groups.filter((x) => typeof x === 'string') : [],
      quick: parsed.quick && typeof parsed.quick === 'object' ? parsed.quick : {},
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
        groups: Array.isArray(incoming.groups) ? incoming.groups.filter((x) => typeof x === 'string') : [],
        quick: incoming.quick && typeof incoming.quick === 'object' ? incoming.quick : {},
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
    merged.groups = mergeUnique(current.groups || [], incoming.groups || []);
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

// ───────── v6：貼上新增、快選（最多 15 個）、地區／營區＋某某處、物品＊數量 ─────────
export const QUICK_MAX = 15;
export const PLACE_SEP = '－';

/** 記錄最近用過的值（最新的排最前面，最多 15 個，超過自動移除最舊） */
export function touchQuick(key: QuickKey, values: string[]): void {
  const clean = cleanUnique(values);
  if (clean.length === 0) return;
  const dict = getPersonalDictionary();
  const quick = { ...(dict.quick || {}) };
  quick[key] = cleanUnique([...clean, ...(quick[key] || [])]).slice(0, QUICK_MAX);
  savePersonalDictionary({ ...dict, quick });
}

/** 快選清單：最近用過的排前面，不足 15 個再用常用儲存補滿；只顯示常用儲存裡有的 */
export function quickList(dict: PersonalDictionary, key: QuickKey, directory: string[]): string[] {
  const dir = cleanUnique(directory);
  const recent = (dict.quick?.[key] || []).filter((v) => dir.includes(v));
  return cleanUnique([...recent, ...dir]).slice(0, QUICK_MAX);
}

/** 👤 貼上人員：同名就更新單位／電話（有填才覆寫） */
export function importPeople(rows: PersonRow[]): { added: number; updated: number } {
  const dict = getPersonalDictionary();
  let added = 0;
  let updated = 0;
  const fresh: ContactPerson[] = [];
  for (const r of rows) {
    const name = r.rankName.trim();
    if (!name) continue;
    const idx = dict.people.findIndex((p) => p.rankName === name);
    if (idx >= 0) {
      dict.people[idx] = {
        ...dict.people[idx],
        ...(r.unit ? { unit: r.unit } : {}),
        ...(r.phone ? { phone: r.phone } : {}),
      };
      updated++;
    } else {
      fresh.push({ rankName: name, ...(r.unit ? { unit: r.unit } : {}), ...(r.phone ? { phone: r.phone } : {}) });
      added++;
    }
  }
  dict.people = [...fresh, ...dict.people];
  savePersonalDictionary(dict);
  return { added, updated };
}

export function vehicleIconFor(type?: string): '🚗' | '🚛' {
  return /🚛|大|卡|貨|噸|\d(?:\.\d+)?T$/i.test(type || '') ? '🚛' : '🚗';
}

/** 🚗 貼上車輛（單位＋車號＋車型都要有）：同車號就更新 */
export function importVehicles(rows: VehicleRow[]): { added: number; updated: number } {
  const dict = getPersonalDictionary();
  let added = 0;
  let updated = 0;
  const fresh: PersonalDictionary['vehicles'] = [];
  for (const r of rows) {
    const plate = r.plate.trim().toUpperCase();
    if (!plate || !r.unit.trim() || !r.vehicleType.trim()) continue;
    const next = {
      plate,
      icon: vehicleIconFor(r.vehicleType),
      purpose: '',
      custodianUnit: r.unit.trim(),
      vehicleType: r.vehicleType.trim(),
    };
    const idx = dict.vehicles.findIndex((v) => v.plate.toUpperCase() === plate);
    if (idx >= 0) {
      dict.vehicles[idx] = { ...dict.vehicles[idx], ...next };
      updated++;
    } else {
      fresh.push(next);
      added++;
    }
  }
  dict.vehicles = [...fresh, ...dict.vehicles];
  savePersonalDictionary(dict);
  return { added, updated };
}

/** 車輛三樣是否齊全（單位＋車號＋車型） */
export function isVehicleComplete(v: PersonalDictionary['vehicles'][number]): boolean {
  return Boolean(v.plate?.trim() && v.custodianUnit?.trim() && v.vehicleType?.trim());
}

/** 📍 地區／營區清單（大地方）：營區清單＋「營區－某某處」的前綴＋舊版單一地點 */
export function getAreas(dict: PersonalDictionary = getPersonalDictionary()): string[] {
  const out: string[] = [...(dict.camps || [])];
  for (const l of dict.locations) {
    const i = l.indexOf(PLACE_SEP);
    out.push(i > 0 ? l.slice(0, i) : l);
  }
  return cleanUnique(out);
}

/** 某地區／營區底下的某某處（小地方） */
export function getSpots(area: string, dict: PersonalDictionary = getPersonalDictionary()): string[] {
  const a = area.trim();
  if (!a) return [];
  return cleanUnique(
    dict.locations.filter((l) => l.startsWith(`${a}${PLACE_SEP}`)).map((l) => l.slice(a.length + PLACE_SEP.length))
  );
}

/** 全部完整地點（給集合點／前往地點用）：有某某處的寫成「營區－某某處」，沒有的只寫地區 */
export function getAllPlaces(dict: PersonalDictionary = getPersonalDictionary()): string[] {
  const out: string[] = [];
  for (const a of getAreas(dict)) {
    const spots = getSpots(a, dict);
    out.push(a);
    for (const s of spots) out.push(`${a}${PLACE_SEP}${s}`);
  }
  return cleanUnique(out);
}

export function placeText(area: string, spot?: string): string {
  const a = area.trim();
  const s = (spot || '').trim();
  return s ? `${a}${PLACE_SEP}${s}` : a;
}

/** 把「營區－某某處」或「營區/某某處」拆回大、小地方 */
export function splitPlace(text: string): PlaceRow {
  const t = text.trim();
  const m = t.match(/^([^－/／:：]+)[－/／:：](.+)$/);
  return m ? { area: m[1].trim(), spot: m[2].trim() } : { area: t };
}

export function isKnownPlace(text: string, dict: PersonalDictionary = getPersonalDictionary()): boolean {
  const { area, spot } = splitPlace(text);
  if (!area) return false;
  if (!spot) return getAreas(dict).includes(area);
  return getSpots(area, dict).includes(spot);
}

/** 📍 貼上地點（新增的排最前面，方便出現在 15 格快選） */
export function importPlaces(rows: PlaceRow[]): number {
  const dict = getPersonalDictionary();
  const newCamps: string[] = [];
  const newLocs: string[] = [];
  const existingCamps = dict.camps || [];
  let n = 0;
  for (const r of rows) {
    const area = r.area.trim();
    if (!area) continue;
    if (!existingCamps.includes(area) && !newCamps.includes(area)) {
      newCamps.push(area);
      if (!r.spot) n++;
    }
    if (r.spot?.trim()) {
      const full = placeText(area, r.spot);
      if (!dict.locations.includes(full) && !newLocs.includes(full)) {
        newLocs.push(full);
        n++;
      }
    }
  }
  savePersonalDictionary({
    ...dict,
    camps: [...newCamps, ...existingCamps],
    locations: [...newLocs, ...dict.locations],
  });
  return n;
}

export function removeArea(area: string): void {
  const dict = getPersonalDictionary();
  savePersonalDictionary({
    ...dict,
    camps: (dict.camps || []).filter((c) => c !== area),
    locations: dict.locations.filter((l) => l !== area && !l.startsWith(`${area}${PLACE_SEP}`)),
  });
}

export function removeSpot(area: string, spot: string): void {
  const dict = getPersonalDictionary();
  const full = placeText(area, spot);
  savePersonalDictionary({ ...dict, locations: dict.locations.filter((l) => l !== full) });
}

/** 🎒 物品目錄：品項＋常用數量（舊資料沒有數量的，數量留空待補） */
export interface CarryEntry {
  name: string;
  qty: string;
  raw: string;
}
export function getCarryCatalog(dict: PersonalDictionary = getPersonalDictionary()): CarryEntry[] {
  const out: CarryEntry[] = [];
  for (const raw of [...dict.materialsAndRules, ...dict.uniforms]) {
    const c = splitCarry(raw);
    const name = c ? c.name : raw.trim();
    if (!name || out.some((x) => x.name === name)) continue;
    out.push({ name, qty: c ? c.qty : '', raw });
  }
  return out;
}

/** 🎒 貼上物品（品項＊數量）：同品項就更新數量 */
export function importCarry(rows: CarryRow[]): { added: number; updated: number } {
  const dict = getPersonalDictionary();
  const catalog = getCarryCatalog(dict);
  let added = 0;
  let updated = 0;
  const map = new Map(catalog.map((c) => [c.name, c.qty ? formatCarry(c.name, c.qty) : c.raw]));
  const fresh: string[] = [];
  for (const r of rows) {
    if (!r.name.trim() || !r.qty.trim()) continue;
    if (map.has(r.name)) updated++;
    else {
      added++;
      fresh.push(r.name);
    }
    map.set(r.name, formatCarry(r.name, r.qty));
  }
  const ordered = [...fresh, ...catalog.map((c) => c.name).filter((n) => !fresh.includes(n))];
  savePersonalDictionary({ ...dict, materialsAndRules: ordered.map((n) => map.get(n) as string), uniforms: [] });
  return { added, updated };
}

export function removeCarry(name: string): void {
  const dict = getPersonalDictionary();
  const keep = (raw: string) => (splitCarry(raw)?.name ?? raw.trim()) !== name;
  savePersonalDictionary({
    ...dict,
    materialsAndRules: dict.materialsAndRules.filter(keep),
    uniforms: dict.uniforms.filter(keep),
  });
}

/** 單位清單（承辦人、車輛管理單位的輸入提示）：人員＋車輛＋舊版單位清單 */
export function getUnitOptions(dict: PersonalDictionary = getPersonalDictionary()): string[] {
  return cleanUnique([
    ...dict.people.map((p) => p.unit || ''),
    ...dict.vehicles.map((v) => v.custodianUnit || ''),
    ...(dict.units || []),
  ]);
}

/** 👥 貼上團體／公差（只用在與會人員，不列長官／承辦人／車長／駕駛） */
export function importGroups(names: string[]): { added: number; skipped: number } {
  const dict = getPersonalDictionary();
  const existing = dict.groups || [];
  const fresh: string[] = [];
  let skipped = 0;
  for (const raw of cleanUnique(names)) {
    if (existing.includes(raw)) skipped++;
    else fresh.push(raw);
  }
  if (fresh.length) {
    savePersonalDictionary({ ...dict, groups: [...fresh, ...existing] });
  }
  return { added: fresh.length, skipped };
}

export function removeGroupFromDict(name: string): void {
  const dict = getPersonalDictionary();
  savePersonalDictionary({
    ...dict,
    groups: (dict.groups || []).filter((g) => g !== name),
  });
}

/** 把原本存錯在「個人名單」的公差／團體，一鍵搬到「團體／公差」 */
export function movePersonToGroup(rankName: string): void {
  const clean = rankName.trim();
  if (!clean) return;
  const dict = getPersonalDictionary();
  const people = dict.people.filter((p) => p.rankName !== clean);
  const groups = cleanUnique([clean, ...(dict.groups || [])]);
  const quick = { ...(dict.quick || {}) };
  quick.group = cleanUnique([clean, ...(quick.group || [])]).slice(0, QUICK_MAX);
  savePersonalDictionary({ ...dict, people, groups, quick });
}
