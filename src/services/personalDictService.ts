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

/** 常用行程統一依開始時間排序（有四碼時間的由早到晚，時間待定／未填排在最後） */
export function compareSavedTemplates(a: SavedItemTemplate, b: SavedItemTemplate): number {
  const aStart = a.item?.startTime && /^\d{4}$/.test(a.item.startTime) && !a.item.isTBD ? a.item.startTime : '9999';
  const bStart = b.item?.startTime && /^\d{4}$/.test(b.item.startTime) && !b.item.isTBD ? b.item.startTime : '9999';
  if (aStart !== bStart) return aStart.localeCompare(bStart);

  const aEnd = a.item?.endTime && /^\d{4}$/.test(a.item.endTime) ? a.item.endTime : '9999';
  const bEnd = b.item?.endTime && /^\d{4}$/.test(b.item.endTime) ? b.item.endTime : '9999';
  if (aEnd !== bEnd) return aEnd.localeCompare(bEnd);

  const nameCmp = (a.name || '').localeCompare(b.name || '', 'zh-Hant');
  if (nameCmp !== 0) return nameCmp;
  return (a.createdAt || 0) - (b.createdAt || 0);
}

export function sortSavedTemplates(list: SavedItemTemplate[]): SavedItemTemplate[] {
  return [...list].sort(compareSavedTemplates);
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
      savedItems: sortSavedTemplates(
        Array.isArray(parsed.savedItems) ? parsed.savedItems : DEFAULT_PERSONAL_DICTIONARY.savedItems || []
      ),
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

export interface DictUndoEntry {
  id: string;
  label: string;
  snapshot: PersonalDictionary;
  deletedAt: number;
}

const DICT_UNDO_KEY = 'daily_ops_dict_undo_v1';
const MAX_DICT_UNDO = 15;
const DICT_UNDO_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function readDictUndoStack(): DictUndoEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw =
      window.localStorage.getItem(DICT_UNDO_KEY) || window.sessionStorage.getItem(DICT_UNDO_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - DICT_UNDO_TTL_MS;
    return (parsed as DictUndoEntry[]).filter((e) => e && (!e.deletedAt || e.deletedAt >= cutoff));
  } catch {
    return [];
  }
}

function writeDictUndoStack(stack: DictUndoEntry[]): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify(stack.slice(0, MAX_DICT_UNDO));
  try {
    window.localStorage.setItem(DICT_UNDO_KEY, serialized);
    window.sessionStorage.removeItem(DICT_UNDO_KEY);
  } catch {
    try {
      window.sessionStorage.setItem(DICT_UNDO_KEY, serialized);
    } catch {
      /* ignore quota errors */
    }
  }
}

function recordDictUndo(label: string, before: PersonalDictionary): void {
  const snapshot = JSON.parse(JSON.stringify(before)) as PersonalDictionary;
  const entry: DictUndoEntry = {
    id: `dict-undo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label,
    snapshot,
    deletedAt: Date.now(),
  };
  writeDictUndoStack([entry, ...readDictUndoStack()]);
}

export function getLatestDictUndo(): DictUndoEntry | null {
  const stack = readDictUndoStack();
  return stack.length > 0 ? stack[0] : null;
}

export function getDictUndoCount(): number {
  return readDictUndoStack().length;
}

export function undoLastDictDelete(): DictUndoEntry | null {
  const stack = readDictUndoStack();
  if (stack.length === 0) return null;
  const [latest, ...rest] = stack;
  writeDictUndoStack(rest);
  savePersonalDictionary(latest.snapshot);
  return latest;
}

export function dismissLatestDictUndo(): void {
  const stack = readDictUndoStack();
  if (stack.length === 0) return;
  writeDictUndoStack(stack.slice(1));
  notify();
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
  if (!dict.people.some((p) => p.rankName === rankName)) return;
  recordDictUndo(`人員「${rankName}」`, dict);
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
  if (!dict.vehicles.some((v) => v.plate.toUpperCase() === plate.toUpperCase())) return;
  recordDictUndo(`車輛「${plate}」`, dict);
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
  if (!dict[category].includes(value)) return;
  recordDictUndo(`常用項目「${value}」`, dict);
  dict[category] = dict[category].filter((item) => item !== value);
  savePersonalDictionary(dict);
}

export interface DictionarySummary {
  people: number;
  groups: number;
  vehicles: number;
  places: number;
  carry: number;
  savedItems: number;
  total: number;
}

export function summarizeDictionary(dict: PersonalDictionary = getPersonalDictionary()): DictionarySummary {
  const people = dict.people.length;
  const groups = (dict.groups || []).length;
  const vehicles = dict.vehicles.length;
  const areas = getAreas(dict);
  const spots = dict.locations.filter((l) => l.includes('－')).length;
  const places = areas.length + spots;
  const carry = getCarryCatalog(dict).length;
  const savedItems = (dict.savedItems || []).length;
  return {
    people,
    groups,
    vehicles,
    places,
    carry,
    savedItems,
    total: people + groups + vehicles + places + carry + savedItems,
  };
}

export function formatDictionarySummary(s: DictionarySummary): string {
  if (s.total === 0) return '0 筆';
  const parts: string[] = [];
  if (s.people > 0) parts.push(`個人 ${s.people}`);
  if (s.groups > 0) parts.push(`團體／公差 ${s.groups}`);
  if (s.vehicles > 0) parts.push(`車輛 ${s.vehicles}`);
  if (s.places > 0) parts.push(`地點 ${s.places}`);
  if (s.carry > 0) parts.push(`物品 ${s.carry}`);
  if (s.savedItems > 0) parts.push(`常用行程 ${s.savedItems}`);
  return `共 ${s.total} 筆（${parts.join('、')}）`;
}

function compactSavedItemForExport(t: SavedItemTemplate): Record<string, unknown> {
  const it = t.item || {};
  const slimItem: Record<string, unknown> = {};
  if (it.kind && it.kind !== 'task') slimItem.kind = it.kind;
  if (it.categoryIcon && it.categoryIcon !== (it.kind === 'meeting' ? '📌' : '📋')) {
    slimItem.categoryIcon = it.categoryIcon;
  }
  if (it.title) slimItem.title = it.title;
  if (it.startTime) slimItem.startTime = it.startTime;
  if (it.endTime) slimItem.endTime = it.endTime;
  if (it.durationMinutes) slimItem.durationMinutes = it.durationMinutes;
  if (it.routeMode && it.routeMode !== 'venue') slimItem.routeMode = it.routeMode;
  if (it.locations && it.locations.length > 0) slimItem.locations = it.locations;
  if (it.host?.rankName) {
    slimItem.host = {
      rankName: it.host.rankName,
      ...(it.host.unit ? { unit: it.host.unit } : {}),
      ...(it.host.phone ? { phone: it.host.phone } : {}),
    };
  }
  if (it.convenor?.rankName) {
    slimItem.convenor = {
      rankName: it.convenor.rankName,
      ...(it.convenor.unit ? { unit: it.convenor.unit } : {}),
      ...(it.convenor.phone ? { phone: it.convenor.phone } : {}),
    };
  }
  if (it.attendees && it.attendees.length > 0) slimItem.attendees = it.attendees;
  if (it.carryItems && it.carryItems.length > 0) slimItem.carryItems = it.carryItems;
  if (it.needVehicle) slimItem.needVehicle = true;
  if (it.vehicleStatus) slimItem.vehicleStatus = it.vehicleStatus;
  if (it.vehicleGroups && it.vehicleGroups.length > 0) {
    slimItem.vehicleGroups = it.vehicleGroups
      .map((g) => ({
        ...(g.groupTitle ? { groupTitle: g.groupTitle } : {}),
        ...(g.displayStyle && g.displayStyle !== 'inline' ? { displayStyle: g.displayStyle } : {}),
        vehicles: (g.vehicles || []).map((v) => ({
          plate: v.plate,
          ...(v.icon && v.icon !== '🚗' ? { icon: v.icon } : {}),
          ...(v.vehicleType ? { vehicleType: v.vehicleType } : {}),
          ...(v.custodianUnit ? { custodianUnit: v.custodianUnit } : {}),
          ...(v.operatingUnit && v.operatingUnit !== v.custodianUnit ? { operatingUnit: v.operatingUnit } : {}),
          ...(v.purpose ? { purpose: v.purpose } : {}),
          ...(v.commander ? { commander: v.commander } : {}),
          ...(v.commanderPhone ? { commanderPhone: v.commanderPhone } : {}),
          ...(v.driver ? { driver: v.driver } : {}),
          ...(v.driverPhone ? { driverPhone: v.driverPhone } : {}),
          ...(v.assemblyPoint ? { assemblyPoint: v.assemblyPoint } : {}),
          ...(v.destination ? { destination: v.destination } : {}),
          ...(v.note ? { note: v.note } : {}),
        })),
      }))
      .filter((g) => g.vehicles.length > 0);
  }
  if (it.remark) slimItem.remark = it.remark;

  return {
    id: t.id,
    name: t.name,
    item: slimItem,
  };
}

function compactDictionaryForExport(dict: PersonalDictionary): Record<string, unknown> {
  const payload: Record<string, unknown> = { _v: 2 };
  if (dict.people.length > 0) {
    payload.people = dict.people.map((p) => ({
      rankName: p.rankName,
      ...(p.unit ? { unit: p.unit } : {}),
      ...(p.phone ? { phone: p.phone } : {}),
      ...(p.rolePrefix ? { rolePrefix: p.rolePrefix } : {}),
      ...(p.isVIP ? { isVIP: true } : {}),
    }));
  }
  if ((dict.groups || []).length > 0) payload.groups = dict.groups;
  if (dict.vehicles.length > 0) {
    payload.vehicles = dict.vehicles.map((v) => ({
      plate: v.plate,
      icon: v.icon,
      purpose: v.purpose || '',
      custodianUnit: v.custodianUnit || '',
      ...(v.vehicleType ? { vehicleType: v.vehicleType } : {}),
      ...(v.note ? { note: v.note } : {}),
      ...(v.custodianName ? { custodianName: v.custodianName } : {}),
      ...(v.custodianPhone ? { custodianPhone: v.custodianPhone } : {}),
    }));
  }
  if (dict.locations.length > 0) payload.locations = dict.locations;
  if ((dict.camps || []).length > 0) payload.camps = dict.camps;
  if ((dict.units || []).length > 0) payload.units = dict.units;
  if ((dict.vehicleTypes || []).length > 0) payload.vehicleTypes = dict.vehicleTypes;
  if (dict.materialsAndRules.length > 0) payload.materialsAndRules = dict.materialsAndRules;
  if (dict.uniforms.length > 0) payload.uniforms = dict.uniforms;
  if ((dict.savedItems || []).length > 0) {
    payload.savedItems = (dict.savedItems || []).map(compactSavedItemForExport);
  }
  if (dict.quick && Object.keys(dict.quick).length > 0) payload.quick = dict.quick;
  return payload;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(token: string): Uint8Array | null {
  const compact = token.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!compact || compact.length % 4 === 1) return null;
  const padded = compact + '='.repeat((4 - (compact.length % 4)) % 4);
  try {
    const binary = atob(padded);
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * 匯出個人詞庫為跨手機備份碼（同步版 V1：UTF-8 安全 Base64URL）
 */
export function exportDictionaryBackupCode(dict: PersonalDictionary = getPersonalDictionary()): string {
  const json = JSON.stringify(compactDictionaryForExport(dict));
  const bytes = new TextEncoder().encode(json);
  return `OPS-DICT-V1:${bytesToBase64Url(bytes)}`;
}

/**
 * 匯出高壓縮短備份碼（V2：Deflate 壓縮＋Base64URL，長度約縮短 70%～80%；若瀏覽器不支援壓縮自動退回 V1）
 */
export async function exportDictionaryCompressedCode(
  dict: PersonalDictionary = getPersonalDictionary()
): Promise<string> {
  const json = JSON.stringify(compactDictionaryForExport(dict));
  const rawBytes = new TextEncoder().encode(json);
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      void writer.write(rawBytes);
      void writer.close();
      const buf = await new Response(cs.readable).arrayBuffer();
      const compressed = new Uint8Array(buf);
      if (compressed.length < rawBytes.length) {
        return `OPS-DICT-V2:${bytesToBase64Url(compressed)}`;
      }
    } catch {
      // fallback to V1
    }
  }
  return `OPS-DICT-V1:${bytesToBase64Url(rawBytes)}`;
}

/**
 * 匯出個人詞庫為標準 JSON 備份檔文字（不受通訊軟體單則訊息字數限制）
 */
export function exportDictionaryBackupJson(dict: PersonalDictionary = getPersonalDictionary()): string {
  return JSON.stringify(
    {
      _opsBackupVersion: 2,
      exportedAt: new Date().toISOString(),
      dictionary: compactDictionaryForExport(dict),
    },
    null,
    2
  );
}

/** 偵測一段文字是否像「換手機備份碼（V1/V2）」或備份檔內容 */
export function looksLikeBackupCode(rawText: string): boolean {
  const t = rawText.replace(/[\u200B-\u200D\uFEFF\u2060]/g, '').trim();
  return /OPS-DICT-V[12]\s*[:：]/i.test(t) || /"_opsBackupVersion"\s*:/.test(t);
}

const KNOWN_DICT_KEYS = [
  '_v',
  'people',
  'vehicles',
  'locations',
  'uniforms',
  'materialsAndRules',
  'savedItems',
  'camps',
  'units',
  'vehicleTypes',
  'groups',
  'quick',
] as const;

const ALL_QUICK_KEYS: QuickKey[] = ['host', 'convenor', 'attendee', 'group', 'crew', 'area', 'loc', 'carry'];

function normalizeDictionaryPayload(raw: Partial<PersonalDictionary>): PersonalDictionary {
  const people: ContactPerson[] = [];
  const seenPeople = new Set<string>();
  for (const p of Array.isArray(raw.people) ? raw.people : []) {
    if (!p || typeof p.rankName !== 'string') continue;
    const rankName = p.rankName.trim();
    if (!rankName || seenPeople.has(rankName)) continue;
    seenPeople.add(rankName);
    people.push({
      rankName,
      ...(typeof p.unit === 'string' && p.unit.trim() ? { unit: p.unit.trim() } : {}),
      ...(typeof p.phone === 'string' && p.phone.trim() ? { phone: p.phone.trim() } : {}),
      ...(typeof p.rolePrefix === 'string' && p.rolePrefix.trim() ? { rolePrefix: p.rolePrefix.trim() } : {}),
      ...(p.isVIP ? { isVIP: true } : {}),
    });
  }

  const vehicles: PersonalDictionary['vehicles'] = [];
  const seenPlates = new Set<string>();
  for (const v of Array.isArray(raw.vehicles) ? raw.vehicles : []) {
    if (!v || typeof v.plate !== 'string') continue;
    const plate = v.plate.trim().toUpperCase();
    if (!plate || seenPlates.has(plate)) continue;
    seenPlates.add(plate);
    const vehicleType = typeof v.vehicleType === 'string' ? v.vehicleType.trim() : '';
    vehicles.push({
      plate,
      icon: v.icon === '🚛' || v.icon === '🚗' ? v.icon : vehicleIconFor(vehicleType),
      purpose: typeof v.purpose === 'string' ? v.purpose.trim() : '',
      custodianUnit: typeof v.custodianUnit === 'string' ? v.custodianUnit.trim() : '',
      ...(vehicleType ? { vehicleType } : {}),
      ...(typeof v.note === 'string' && v.note.trim() ? { note: v.note.trim() } : {}),
      ...(typeof v.custodianName === 'string' && v.custodianName.trim() ? { custodianName: v.custodianName.trim() } : {}),
      ...(typeof v.custodianPhone === 'string' && v.custodianPhone.trim()
        ? { custodianPhone: v.custodianPhone.trim() }
        : {}),
    });
  }

  const strList = (arr: unknown): string[] =>
    Array.isArray(arr) ? cleanUnique(arr.filter((x): x is string => typeof x === 'string')) : [];

  const savedItems: SavedItemTemplate[] = [];
  const seenSaved = new Set<string>();
  for (const t of Array.isArray(raw.savedItems) ? raw.savedItems : []) {
    if (!t || typeof t !== 'object') continue;
    const id = typeof t.id === 'string' && t.id.trim() ? t.id.trim() : `saved-${Date.now()}-${savedItems.length}`;
    const name = typeof t.name === 'string' ? t.name.trim() : '';
    if (!name || !t.item || typeof t.item !== 'object') continue;
    const dedupKey = `${id}::${name}`;
    if (seenSaved.has(dedupKey)) continue;
    seenSaved.add(dedupKey);
    const it = t.item;
    const kind = it.kind === 'meeting' ? 'meeting' : 'task';
    const hydratedGroups = Array.isArray(it.vehicleGroups)
      ? it.vehicleGroups.map((g, gi) => ({
          id: g.id || `vg-${gi}`,
          groupTitle: g.groupTitle || '',
          displayStyle: g.displayStyle || ('inline' as const),
          vehicles: Array.isArray(g.vehicles)
            ? g.vehicles.map((v, vi) => ({
                id: v.id || `veh-${gi}-${vi}`,
                icon: v.icon || vehicleIconFor(v.vehicleType),
                plate: (v.plate || '').trim().toUpperCase(),
                purpose: v.purpose || '',
                custodianUnit: v.custodianUnit || '',
                operatingUnit: v.operatingUnit || v.custodianUnit || '',
                commander: v.commander || '',
                ...(v.commanderPhone ? { commanderPhone: v.commanderPhone } : {}),
                driver: v.driver || '',
                ...(v.driverPhone ? { driverPhone: v.driverPhone } : {}),
                ...(v.assemblyPoint ? { assemblyPoint: v.assemblyPoint } : {}),
                ...(v.destination ? { destination: v.destination } : {}),
                ...(v.vehicleType ? { vehicleType: v.vehicleType } : {}),
                ...(v.note ? { note: v.note } : {}),
              }))
            : [],
        }))
      : [];
    savedItems.push({
      id,
      name,
      item: {
        kind,
        categoryIcon: it.categoryIcon || (kind === 'meeting' ? '📌' : '📋'),
        title: it.title || name,
        startTime: it.startTime || '',
        endTime: it.endTime || '',
        ...(it.durationMinutes ? { durationMinutes: it.durationMinutes } : {}),
        routeMode: it.routeMode === 'route' ? 'route' : 'venue',
        locations: Array.isArray(it.locations) ? it.locations : [],
        ...(it.host?.rankName ? { host: it.host } : {}),
        ...(it.convenor?.rankName ? { convenor: it.convenor } : {}),
        attendees: Array.isArray(it.attendees) ? it.attendees : [],
        carryItems: Array.isArray(it.carryItems) ? it.carryItems : [],
        needVehicle:
          it.vehicleStatus === 'none'
            ? false
            : Boolean(
                it.needVehicle ||
                  it.vehicleStatus === 'pending' ||
                  it.vehicleStatus === 'plate_tbd' ||
                  it.vehicleStatus === 'confirmed' ||
                  hydratedGroups.length > 0
              ),
        ...(it.vehicleStatus === 'none' ||
        it.vehicleStatus === 'pending' ||
        it.vehicleStatus === 'plate_tbd' ||
        it.vehicleStatus === 'confirmed'
          ? { vehicleStatus: it.vehicleStatus }
          : {}),
        vehicleGroups: hydratedGroups,
        remark: it.remark || '',
      },
      createdAt: typeof t.createdAt === 'number' ? t.createdAt : Date.now(),
    });
  }

  const quick: Partial<Record<QuickKey, string[]>> = {};
  if (raw.quick && typeof raw.quick === 'object') {
    for (const k of ALL_QUICK_KEYS) {
      const list = strList((raw.quick as Record<string, unknown>)[k]).slice(0, QUICK_MAX);
      if (list.length > 0) quick[k] = list;
    }
  }

  return {
    people,
    vehicles,
    locations: strList(raw.locations),
    uniforms: strList(raw.uniforms),
    materialsAndRules: strList(raw.materialsAndRules),
    savedItems,
    camps: strList(raw.camps),
    units: strList(raw.units),
    vehicleTypes: strList(raw.vehicleTypes),
    groups: strList(raw.groups),
    quick,
  };
}

export type BackupParseResult =
  | { ok: true; dict: PersonalDictionary; summary: DictionarySummary }
  | { ok: false; error: string };

/**
 * 解析同步備份碼（OPS-DICT-V1:...）或備份檔 JSON（容忍前後多餘訊息文字、換行、全形冒號、零寬字元）
 */
export function parseDictionaryBackupCode(rawInput: string): BackupParseResult {
  const cleaned = rawInput.replace(/[\u200B-\u200D\uFEFF\u2060]/g, '').replace(/\u00A0/g, ' ').trim();
  if (!cleaned) {
    return { ok: false, error: '請先貼上備份碼，或選擇備份檔（.json）' };
  }

  if (/OPS-DICT-V2\s*[:：]/i.test(cleaned)) {
    return { ok: false, error: '偵測到 V2 壓縮短備份碼，請使用非同步解壓縮還原。' };
  }

  let jsonStr = '';
  const markerMatch = cleaned.match(/OPS-DICT-V1\s*[:：]\s*([\s\S]*)/i);
  if (markerMatch) {
    const afterMarker = markerMatch[1].trim();
    if (!afterMarker) {
      return { ok: false, error: '備份碼後面沒有內容，請重新複製完整備份碼。' };
    }
    if (/^[A-Za-z0-9+/\-_=\s]*(?:\.\.\.|…)/.test(afterMarker)) {
      return {
        ok: false,
        error:
          '備份碼尾端出現「…」，代表在 LINE 被折疊截斷了！請回到 LINE 點開訊息的「顯示全部」再複製，或改用「6 碼移轉短碼」。',
      };
    }
    const tokenMatch = afterMarker.match(/^[A-Za-z0-9+/\-_=\s]+/);
    if (!tokenMatch) {
      return { ok: false, error: '備份碼格式不正確，請確認以 OPS-DICT-V1: 或 OPS-DICT-V2: 開頭並完整複製。' };
    }
    const bytes = base64UrlToBytes(tokenMatch[0]);
    if (!bytes) {
      return {
        ok: false,
        error: '備份碼長度不完整（可能複製時漏字，或超過通訊軟體字數上限被截斷），建議改用「6 碼移轉短碼」或「備份檔 (.json)」。',
      };
    }
    try {
      jsonStr = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return {
        ok: false,
        error: '備份碼無法解碼（可能複製時少選到尾端文字或被截斷），建議改用「6 碼移轉短碼」或「備份檔 (.json)」。',
      };
    }
  } else {
    jsonStr = cleaned;
  }

  let parsedObj: unknown;
  try {
    parsedObj = JSON.parse(jsonStr);
  } catch {
    return {
      ok: false,
      error: markerMatch
        ? '備份碼內容不完整（尾端可能被 LINE 或簡訊截斷），建議改用「6 碼移轉短碼」或「備份檔 (.json)」。'
        : '格式無法辨識：請輸入 6 碼移轉短碼、貼上「OPS-DICT-V2:...」備份碼，或選擇常用備份檔（.json）。',
    };
  }

  if (!parsedObj || typeof parsedObj !== 'object' || Array.isArray(parsedObj)) {
    return { ok: false, error: '備份資料格式不正確。' };
  }

  const record = parsedObj as Record<string, unknown>;
  const target =
    record.dictionary && typeof record.dictionary === 'object' && !Array.isArray(record.dictionary)
      ? (record.dictionary as Record<string, unknown>)
      : record;

  const hasKnownKey = KNOWN_DICT_KEYS.some((k) => k in target);
  if (!hasKnownKey) {
    return { ok: false, error: '這份資料不是常用儲存備份檔，請確認是否貼錯內容。' };
  }

  const dict = normalizeDictionaryPayload(target as Partial<PersonalDictionary>);
  return { ok: true, dict, summary: summarizeDictionary(dict) };
}

/**
 * 非同步解析備份碼：同時支援高壓縮短備份碼（OPS-DICT-V2:...）、舊版 V1 與 JSON 備份檔
 */
export async function parseDictionaryBackupCodeAsync(rawInput: string): Promise<BackupParseResult> {
  const cleaned = rawInput.replace(/[\u200B-\u200D\uFEFF\u2060]/g, '').replace(/\u00A0/g, ' ').trim();
  if (!cleaned) {
    return { ok: false, error: '請先貼上備份碼，或選擇備份檔（.json）' };
  }

  const v2Match = cleaned.match(/OPS-DICT-V2\s*[:：]\s*([\s\S]*)/i);
  if (!v2Match) {
    return parseDictionaryBackupCode(cleaned);
  }

  const afterMarker = v2Match[1].trim();
  if (!afterMarker) {
    return { ok: false, error: '備份碼後面沒有內容，請重新複製完整備份碼。' };
  }
  if (/^[A-Za-z0-9+/\-_=\s]*(?:\.\.\.|…)/.test(afterMarker)) {
    return {
      ok: false,
      error:
        '備份碼尾端出現「…」，代表在 LINE 被折疊截斷了！請回到 LINE 點開訊息的「顯示全部」再複製，或改用「6 碼移轉短碼」。',
    };
  }
  const tokenMatch = afterMarker.match(/^[A-Za-z0-9+/\-_=\s]+/);
  if (!tokenMatch) {
    return { ok: false, error: '壓縮備份碼格式不正確，請重新複製完整備份碼。' };
  }
  const compressedBytes = base64UrlToBytes(tokenMatch[0]);
  if (!compressedBytes) {
    return {
      ok: false,
      error: '壓縮備份碼長度不完整（可能複製時漏字），請重新完整複製，或改用「6 碼移轉短碼」。',
    };
  }
  if (typeof DecompressionStream === 'undefined') {
    return {
      ok: false,
      error: '此舊版瀏覽器不支援壓縮解碼，請改用「下載備份檔 (.json)」還原。',
    };
  }

  try {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const writePromise = writer.write(compressedBytes as unknown as BufferSource).then(() => writer.close());
    const [buf] = await Promise.all([new Response(ds.readable).arrayBuffer(), writePromise]);
    const jsonStr = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(buf));
    return parseDictionaryBackupCode(jsonStr);
  } catch {
    return {
      ok: false,
      error: '壓縮備份碼解碼失敗（可能複製時漏選尾端字元），請重新完整複製，或改用「6 碼移轉短碼」。',
    };
  }
}

export type RestoreResult =
  | { ok: true; mode: 'merge' | 'overwrite'; imported: DictionarySummary; after: DictionarySummary }
  | { ok: false; error: string };

function applyParsedDictionaryRestore(
  parsed: Extract<BackupParseResult, { ok: true }>,
  mode: 'merge' | 'overwrite'
): RestoreResult {
  const incoming = parsed.dict;
  const current = getPersonalDictionary();
  let nextDict: PersonalDictionary;

  if (mode === 'overwrite') {
    if (summarizeDictionary(current).total > 0) {
      recordDictUndo('覆蓋還原前的本機常用資料', current);
    }
    nextDict = incoming;
  } else {

    // 1. 個人名單（保留備份順序，同名以備份補齊／更新，並保留新手機既有其他人員）
    const curPeopleMap = new Map(current.people.map((p) => [p.rankName, p]));
    const seenPeople = new Set<string>();
    const people: ContactPerson[] = [];
    for (const p of incoming.people) {
      const prev = curPeopleMap.get(p.rankName);
      people.push(prev ? { ...prev, ...p } : { ...p });
      seenPeople.add(p.rankName);
    }
    for (const p of current.people) {
      if (!seenPeople.has(p.rankName)) people.push({ ...p });
    }

    // 2. 車輛（保留備份順序，同車號以備份更新，並保留新手機既有其他車輛）
    const curVehicleMap = new Map(current.vehicles.map((v) => [v.plate.toUpperCase(), v]));
    const seenPlates = new Set<string>();
    const vehicles: PersonalDictionary['vehicles'] = [];
    for (const v of incoming.vehicles) {
      const key = v.plate.toUpperCase();
      const prev = curVehicleMap.get(key);
      vehicles.push(prev ? { ...prev, ...v, plate: key } : { ...v, plate: key });
      seenPlates.add(key);
    }
    for (const v of current.vehicles) {
      const key = v.plate.toUpperCase();
      if (!seenPlates.has(key)) vehicles.push({ ...v });
    }

    // 3. 物品（依品項名稱合併，備份數量優先，保留順序）
    const incCarry = getCarryCatalog(incoming);
    const curCarry = getCarryCatalog(current);
    const carryMap = new Map<string, string>();
    const carryOrder: string[] = [];
    for (const c of [...incCarry, ...curCarry]) {
      if (!carryMap.has(c.name)) {
        carryMap.set(c.name, c.qty ? formatCarry(c.name, c.qty) : c.raw);
        carryOrder.push(c.name);
      } else if (c.qty && !splitCarry(carryMap.get(c.name) || '')?.qty) {
        carryMap.set(c.name, formatCarry(c.name, c.qty));
      }
    }

    // 4. 常用行程（依 id 或名稱去重，備份優先）
    const savedItems: SavedItemTemplate[] = [];
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    for (const t of [...(incoming.savedItems || []), ...(current.savedItems || [])]) {
      if (!t?.name) continue;
      if (seenIds.has(t.id) || seenNames.has(t.name)) continue;
      seenIds.add(t.id);
      seenNames.add(t.name);
      savedItems.push(t);
    }

    // 5. 快選紀錄一併合併
    const quick: Partial<Record<QuickKey, string[]>> = {};
    for (const k of ALL_QUICK_KEYS) {
      const list = cleanUnique([...(incoming.quick?.[k] || []), ...(current.quick?.[k] || [])]).slice(0, QUICK_MAX);
      if (list.length > 0) quick[k] = list;
    }

    nextDict = {
      people,
      vehicles,
      locations: cleanUnique([...incoming.locations, ...current.locations]),
      uniforms: [],
      materialsAndRules: carryOrder.map((n) => carryMap.get(n) as string),
      savedItems,
      camps: cleanUnique([...(incoming.camps || []), ...(current.camps || [])]),
      units: cleanUnique([...(incoming.units || []), ...(current.units || [])]),
      vehicleTypes: cleanUnique([...(incoming.vehicleTypes || []), ...(current.vehicleTypes || [])]),
      groups: cleanUnique([...(incoming.groups || []), ...(current.groups || [])]),
      quick,
    };
  }

  if (typeof window !== 'undefined') {
    try {
      const serialized = JSON.stringify(nextDict);
      window.localStorage.setItem(DICT_STORAGE_KEY, serialized);
      if (!window.localStorage.getItem(DICT_STORAGE_KEY)) {
        return {
          ok: false,
          error: '瀏覽器未允許寫入本機儲存空間，請關閉「無痕／私密瀏覽」後再試。',
        };
      }
      notify();
    } catch {
      return {
        ok: false,
        error: '瀏覽器阻擋寫入本機儲存空間（可能處於無痕／私密瀏覽或空間已滿），請改用一般瀏覽模式再試。',
      };
    }
  }

  return {
    ok: true,
    mode,
    imported: parsed.summary,
    after: summarizeDictionary(nextDict),
  };
}

/**
 * 同步版還原（適用於 OPS-DICT-V1:... 與 JSON）
 */
export function restorePersonalDictionary(rawInput: string, mode: 'merge' | 'overwrite' = 'merge'): RestoreResult {
  const parsed = parseDictionaryBackupCode(rawInput);
  if (!parsed.ok) return parsed;
  return applyParsedDictionaryRestore(parsed, mode);
}

/**
 * 非同步版還原（同時支援 OPS-DICT-V2:... 高壓縮短碼、OPS-DICT-V1:... 與 JSON）
 */
export async function restorePersonalDictionaryAsync(
  rawInput: string,
  mode: 'merge' | 'overwrite' = 'merge'
): Promise<RestoreResult> {
  const parsed = await parseDictionaryBackupCodeAsync(rawInput);
  if (!parsed.ok) return parsed;
  return applyParsedDictionaryRestore(parsed, mode);
}

/**
 * 相容舊呼叫介面：從備份碼或純 JSON 還原／合併個人詞庫
 */
export function importDictionaryBackupCode(code: string, merge = true): boolean {
  return restorePersonalDictionary(code, merge ? 'merge' : 'overwrite').ok;
}

/** ⭐ 常用行程：新增或覆寫（同名覆寫，並依時間自動排序） */
export function upsertSavedItem(template: SavedItemTemplate): void {
  const dict = getPersonalDictionary();
  const list = dict.savedItems ? [...dict.savedItems] : [];
  const idx = list.findIndex((t) => t.id === template.id || t.name === template.name);
  if (idx >= 0) {
    list[idx] = { ...template, id: list[idx].id };
  } else {
    list.unshift(template);
  }
  dict.savedItems = sortSavedTemplates(list);
  savePersonalDictionary(dict);
}

/** ⭐ 常用行程：批次貼上匯入（同名更新、新名稱依序加入，自動依時間排序，完全不寫入工管表） */
export function importSavedItems(templates: SavedItemTemplate[]): { added: number; updated: number } {
  const dict = getPersonalDictionary();
  const existing = dict.savedItems ? [...dict.savedItems] : [];
  let added = 0;
  let updated = 0;
  const fresh: SavedItemTemplate[] = [];

  for (const tpl of templates) {
    const cleanName = (tpl.name || tpl.item?.title || '').trim();
    if (!cleanName) continue;
    const normalized: SavedItemTemplate = {
      ...tpl,
      name: cleanName,
      item: { ...tpl.item, title: tpl.item?.title || cleanName },
    };
    const idx = existing.findIndex((t) => t.name === cleanName);
    if (idx >= 0) {
      existing[idx] = { ...normalized, id: existing[idx].id };
      updated += 1;
    } else {
      const fIdx = fresh.findIndex((t) => t.name === cleanName);
      if (fIdx >= 0) {
        fresh[fIdx] = { ...normalized, id: fresh[fIdx].id };
      } else {
        fresh.push(normalized);
        added += 1;
      }
    }
  }

  dict.savedItems = sortSavedTemplates([...fresh, ...existing]);
  savePersonalDictionary(dict);
  return { added, updated };
}

export function removeSavedItem(id: string): void {
  const dict = getPersonalDictionary();
  const target = (dict.savedItems || []).find((t) => t.id === id);
  if (!target) return;
  recordDictUndo(`常用行程「${target.name}」`, dict);
  dict.savedItems = (dict.savedItems || []).filter((t) => t.id !== id);
  savePersonalDictionary(dict);
}

export function removeSavedItems(ids: string[]): number {
  if (!ids.length) return 0;
  const idSet = new Set(ids);
  const dict = getPersonalDictionary();
  const targets = (dict.savedItems || []).filter((t) => idSet.has(t.id));
  if (targets.length === 0) return 0;
  const names = targets
    .slice(0, 2)
    .map((t) => t.name)
    .join('、');
  const label =
    targets.length === 1
      ? `常用行程「${targets[0].name}」`
      : `常用行程（${names}${targets.length > 2 ? ` 等 ${targets.length} 筆` : ''}）`;
  recordDictUndo(label, dict);
  dict.savedItems = (dict.savedItems || []).filter((t) => !idSet.has(t.id));
  savePersonalDictionary(dict);
  return targets.length;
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
  recordDictUndo(`舊版內建範例 ${found.total} 筆`, dict);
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
  recordDictUndo(`地點「${area}」`, dict);
  savePersonalDictionary({
    ...dict,
    camps: (dict.camps || []).filter((c) => c !== area),
    locations: dict.locations.filter((l) => l !== area && !l.startsWith(`${area}${PLACE_SEP}`)),
  });
}

export function removeSpot(area: string, spot: string): void {
  const dict = getPersonalDictionary();
  const full = placeText(area, spot);
  recordDictUndo(`地點「${full}」`, dict);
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
  recordDictUndo(`物品「${name}」`, dict);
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
  recordDictUndo(`團體／公差「${name}」`, dict);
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
  if (!dict.people.some((p) => p.rankName === clean)) return;
  recordDictUndo(`將「${clean}」移至團體／公差`, dict);
  const people = dict.people.filter((p) => p.rankName !== clean);
  const groups = cleanUnique([clean, ...(dict.groups || [])]);
  const quick = { ...(dict.quick || {}) };
  quick.group = cleanUnique([clean, ...(quick.group || [])]).slice(0, QUICK_MAX);
  savePersonalDictionary({ ...dict, people, groups, quick });
}
