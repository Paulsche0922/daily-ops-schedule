import { DEFAULT_PERSONAL_DICTIONARY } from '../data/defaultSeeds';
import type { ContactPerson, PersonalDictionary, SavedItemTemplate } from '../types/schedule';

const DICT_STORAGE_KEY = 'daily_ops_personal_dict_v2';
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((cb) => cb());
}

export function getPersonalDictionary(): PersonalDictionary {
  if (typeof window === 'undefined') return DEFAULT_PERSONAL_DICTIONARY;
  try {
    const raw = window.localStorage.getItem(DICT_STORAGE_KEY);
    if (!raw) {
      window.localStorage.setItem(DICT_STORAGE_KEY, JSON.stringify(DEFAULT_PERSONAL_DICTIONARY));
      return DEFAULT_PERSONAL_DICTIONARY;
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
    };
  } catch {
    return DEFAULT_PERSONAL_DICTIONARY;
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
