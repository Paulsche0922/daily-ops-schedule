import dayjs from 'dayjs';
import { createEmptyManpower, UNIT_LIST } from '../data/defaultSeeds';
import type {
  CategoryIcon,
  EarlyTimeSuggestion,
  ParsedLineSchedule,
  ScheduleItem,
  ScheduleStatus,
  TypoSuggestion,
  VehicleEntry,
  VehicleGroup,
} from '../types/schedule';
import { formatTaiwanPhone } from './batchSplitter';

// 僅當行首出現分類符號接四碼時間時，才切分為新卡片！
const CARD_HEADER_REGEX =
  /^(◾️|▪️|◼️|▪|🔴|🟥|🍚|🔰|❇️|✳️|📋|📌|⏰|🌙)\s*(\d{4})(?:\s*[-~～–—]\s*(\d{4}))?(.*)$/u;

const GUARD_SLOT_REGEX = /^(22-24|24-02|00-02|02-04|04-06)\s*[:：]?\s*(.+)$/;
const PLATE_INLINE_REGEX = /(軍[0-9A-Z]-[0-9]{4,6}|[A-Z0-9]{2,4}-[0-9A-Z]{2,5})/i;
const RANK_NAME_SCAN_REGEX =
  /(二兵|一兵|上兵|下士|中士|上士|士官長|少尉|中尉|上尉|少校|中校|上校)([\u4e00-\u9fa5]{2,4})/g;

function normalizeCategoryIcon(raw: string): CategoryIcon {
  if (raw === '◼️') return '◾️';
  if (raw === '▪') return '▪️';
  if (raw === '✳️') return '❇️';
  return raw as CategoryIcon;
}

export function sortScheduleItems(items: ScheduleItem[]): ScheduleItem[] {
  return [...items].sort((a, b) => {
    if (a.isTBD !== b.isTBD) return a.isTBD ? 1 : -1;
    const startCmp = (a.startTime || '9999').localeCompare(b.startTime || '9999');
    if (startCmp !== 0) return startCmp;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    const aEnd = a.endTime || a.startTime || '9999';
    const bEnd = b.endTime || b.startTime || '9999';
    return aEnd.localeCompare(bEnd);
  });
}

function editDistanceOne(a: string, b: string): boolean {
  if (a === b || a.length !== b.length) return false;
  let diffs = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      diffs += 1;
      if (diffs > 1) return false;
    }
  }
  return diffs === 1;
}

function detectDateAndStatus(lines: string[], fallbackDate: string): {
  detectedDate?: string;
  detectedStatus?: ScheduleStatus;
} {
  let detectedDate: string | undefined;
  let detectedStatus: ScheduleStatus | undefined;

  for (const line of lines.slice(0, 8)) {
    if (/已核定|核定版/.test(line)) {
      detectedStatus = 'locked';
    }
    // 完整日期：🌟2026年11月19日 星期四 工管表
    const fullMatch = line.match(/(20\d{2})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*日?/);
    if (fullMatch && /工管表/.test(line)) {
      const yyyy = fullMatch[1];
      const mm = fullMatch[2].padStart(2, '0');
      const dd = fullMatch[3].padStart(2, '0');
      detectedDate = `${yyyy}-${mm}-${dd}`;
      if (!detectedStatus) detectedStatus = 'open';
      break;
    }

    // 簡寫日期：12/7（一）工管表（已核定）
    const shortMatch = line.match(/(?:^|[^\d])(\d{1,2})\/(\d{1,2})\s*[（(][一二三四五六日天][)）].*工管表/);
    if (shortMatch) {
      const baseYear = dayjs(fallbackDate).year();
      const mm = shortMatch[1].padStart(2, '0');
      const dd = shortMatch[2].padStart(2, '0');
      detectedDate = `${baseYear}-${mm}-${dd}`;
      if (!detectedStatus) detectedStatus = 'open';
      break;
    }
  }

  return { detectedDate, detectedStatus };
}

function createBlankParsedItem(date: string): ScheduleItem {
  const now = Date.now();
  return {
    id: `imp-${now}-${Math.random().toString(36).slice(2, 8)}`,
    date,
    reviewStatus: 'approved',
    isEnabled: true,
    isRoutineBase: false,
    source: 'line_import',
    categoryIcon: '📋',
    startTime: '0800',
    endTime: '',
    isTBD: false,
    sortOrder: 0,
    title: '',
    routeMode: 'venue',
    locations: [],
    preTimes: [],
    vips: [],
    manpower: createEmptyManpower(),
    guardShifts: [],
    vehicleGroups: [],
    documents: [],
    tools: [],
    uniforms: [],
    extraNotes: [],
    attachmentImages: [],
    diagnosticWarnings: [],
    createdAt: now,
    updatedAt: now,
  };
}

function ensureVehicleGroup(item: ScheduleItem, groupTitle = ''): VehicleGroup {
  let group = item.vehicleGroups.find((g) => g.groupTitle === groupTitle);
  if (!group) {
    group = {
      id: `vg-${Math.random().toString(36).slice(2, 8)}`,
      groupTitle,
      displayStyle: 'inline',
      vehicles: [],
    };
    item.vehicleGroups.push(group);
  }
  return group;
}

/**
 * LINE 超長純文字智慧解析與除錯引擎
 */
export function parseLineScheduleText(rawText: string, fallbackDate: string): ParsedLineSchedule {
  const normalized = rawText.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n').map((l) => l.trim());
  const nonEmptyLines = rawLines.filter(Boolean);

  const { detectedDate, detectedStatus } = detectDateAndStatus(nonEmptyLines, fallbackDate);
  const targetDate = detectedDate || fallbackDate;

  const dutyRoster: ParsedLineSchedule['dutyRoster'] = {};
  const commandPostRoster: ParsedLineSchedule['commandPostRoster'] = {};

  const items: ScheduleItem[] = [];
  const earlyTimeSuggestions: EarlyTimeSuggestion[] = [];

  let currentCard: ScheduleItem | null = null;
  let currentVehicleGroupTitle = '';
  let lastVehicle: VehicleEntry | null = null;
  let footerSection: 'none' | 'duty' | 'cp' = 'none';

  for (const origLine of nonEmptyLines) {
    // 壞符號自動修復：(emoji) -> 📄
    const hadBrokenEmoji = /\(emoji\)/i.test(origLine);
    const line = origLine.replace(/\(emoji\)/gi, '📄').trim();

    // 跳過頂部工管表大標題行
    if (!currentCard && /工管表/.test(line) && !CARD_HEADER_REGEX.test(line)) {
      continue;
    }

    // 偵測文末留職編組與防衛部戰情中心區塊
    if (/^🌟?\s*留職編組/.test(line)) {
      footerSection = 'duty';
      currentCard = null;
      continue;
    }
    if (/^🌟?\s*(?:防衛部)?戰情中心/.test(line)) {
      footerSection = 'cp';
      currentCard = null;
      continue;
    }

    if (footerSection !== 'none' && !CARD_HEADER_REGEX.test(line)) {
      const kv = line.split(/[:：]/);
      if (kv.length >= 2) {
        const key = kv[0].replace(/[🌟▫️•\s]/g, '');
        const val = kv.slice(1).join('：').trim();
        if (footerSection === 'duty') {
          if (key.includes('留守主官') || key === '主官') dutyRoster.unitCommander = val;
          else if (key.includes('值日官')) dutyRoster.dutyOfficer = val;
        } else if (footerSection === 'cp') {
          if (key.includes('留守主官') || key === '主官') commandPostRoster.commander = val;
          else if (key.includes('高勤官')) commandPostRoster.seniorOfficer = val;
          else if (key.includes('指管長')) commandPostRoster.controller = val;
        }
      }
      continue;
    }

    // 檢查是否為新卡片首行（唯一切卡條件：行首分類符號＋四碼時間）
    const headerMatch = line.match(CARD_HEADER_REGEX);
    if (headerMatch) {
      footerSection = 'none';
      const rawIcon = headerMatch[1];
      const startTime = headerMatch[2];
      const endTime = headerMatch[3] || '';
      let restTitle = (headerMatch[4] || '').trim();

      const card = createBlankParsedItem(targetDate);
      card.categoryIcon = normalizeCategoryIcon(rawIcon);
      card.startTime = startTime;
      card.endTime = endTime;

      // 首行尾端若直接帶 ➡️ 地點
      if (restTitle.includes('➡️')) {
        const arrowParts = restTitle.split('➡️').map((s) => s.trim()).filter(Boolean);
        restTitle = arrowParts.shift() || '';
        if (arrowParts.length > 1) {
          card.routeMode = 'route';
          card.locations.push(...arrowParts);
        } else if (arrowParts.length === 1) {
          const locs = arrowParts[0].split(/[、／/]/).map((s) => s.trim()).filter(Boolean);
          card.locations.push(...locs);
        }
      }

      card.title = restTitle;
      if (/起床|部隊用餐|用餐暨午休|體能活動|就寢|軍械、高價清點|戰情交接/.test(restTitle)) {
        card.isRoutineBase = true;
      }

      items.push(card);
      currentCard = card;
      currentVehicleGroupTitle = '';
      lastVehicle = null;
      continue;
    }

    if (!currentCard) continue;

    // 壞符號修復優先歸入 documents
    if (hadBrokenEmoji || line.startsWith('📄')) {
      const docText = line
        .replace(/^📄\s*(?:攜帶資料[:：]?|帶到)?\s*/, '')
        .split(/[、,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      currentCard.documents.push(...docText);
      continue;
    }

    // 1. 箭頭地點／路線行
    if (line.startsWith('➡️')) {
      const body = line.replace(/^➡️\s*(?:路線[:：]?)?\s*/, '').trim();
      if (body.includes('➡️')) {
        currentCard.routeMode = 'route';
        const stops = body.split('➡️').map((s) => s.trim()).filter(Boolean);
        currentCard.locations.push(...stops);
      } else {
        const locs = body.split(/[、]/).map((s) => s.trim()).filter(Boolean);
        currentCard.locations.push(...locs);
      }
      continue;
    }

    // 2. 衛哨四班行（如 22-24一兵游泓哲）嚴禁誤切新卡，直接結構化為衛哨班次
    const guardMatch = line.match(GUARD_SLOT_REGEX);
    if (guardMatch) {
      if (currentCard.guardShifts.length === 0) {
        currentCard.guardShifts.push({
          id: `gs-${Math.random().toString(36).slice(2, 8)}`,
          shiftTitle: /安全士官/.test(currentCard.title) ? '安全士官暨夜哨編組' : '夜哨輪值人員',
          slots: [],
        });
      }
      const activeShift = currentCard.guardShifts[currentCard.guardShifts.length - 1];
      activeShift.slots.push({
        period: guardMatch[1] === '00-02' ? '24-02' : guardMatch[1],
        person: guardMatch[2].trim(),
      });
      continue;
    }

    // 衛哨子標題（例：彈藥庫夜哨人員、軍械室安全士官）
    if (/夜哨人員|安全士官/.test(line) && line.length <= 16 && !line.includes('：')) {
      currentCard.guardShifts.push({
        id: `gs-${Math.random().toString(36).slice(2, 8)}`,
        shiftTitle: line.replace(/^[🔰🔸▫️•\s]+/, '').trim(),
        slots: [],
      });
      continue;
    }

    // 3. 車隊分組子標題（如 成功彈庫（繳實彈） 或 🔸成功彈庫（繳實彈））
    if (
      (line.startsWith('🔸') || /(彈庫|靶場|車隊|梯次).*?[（(].+[)）]$/.test(line)) &&
      !PLATE_INLINE_REGEX.test(line)
    ) {
      currentVehicleGroupTitle = line.replace(/^🔸\s*/, '').trim();
      ensureVehicleGroup(currentCard, currentVehicleGroupTitle);
      lastVehicle = null;
      continue;
    }

    // 4. 派車識別（含 🚗/🚛 圖示行 或 無符號「車號：...」「車長：...」「駕駛：...」）
    if (
      line.startsWith('🚗') ||
      line.startsWith('🚛') ||
      /^車號\s*[:：]/.test(line) ||
      (PLATE_INLINE_REGEX.test(line) && /車長|駕駛|採買|彈藥|打掃|載運|便當/.test(line))
    ) {
      const plateMatch = line.match(PLATE_INLINE_REGEX);
      const plate = plateMatch ? plateMatch[1].toUpperCase() : '';
      const icon: '🚗' | '🚛' = line.startsWith('🚛') || /彈藥|打掃|載運/.test(line) ? '🚛' : '🚗';

      const cmdMatch = line.match(/車長\s*[:：]\s*([^｜|，,()（）\s]+)(?:[（(](09[\d-\s]{8,10})[)）])?/);
      const drvMatch = line.match(/駕駛\s*[:：]\s*([^｜|，,()（）\s]+)(?:[（(](09[\d-\s]{8,10})[)）])?/);
      const purposeParen = line.match(/[（(]([^)）]*?(?:車|載運|押運|採買|打掃|便當)[^)）]*)[)）]/);
      let purpose = purposeParen ? purposeParen[1] : '';
      if (!purpose && plate) {
        const afterPlate = line.slice(line.indexOf(plate) + plate.length).trim();
        const firstToken = afterPlate.split(/[｜|\s（(]/).filter(Boolean)[0] || '';
        if (firstToken && !firstToken.includes('：') && !firstToken.includes(':')) {
          purpose = firstToken;
        }
      }

      let custodianUnit = '營部連';
      let operatingUnit = '營部連';
      const dualUnitMatch = line.match(/([\u4e00-\u9fa5]{2,4})出車[／/]([\u4e00-\u9fa5]{2,4})執行/);
      if (dualUnitMatch) {
        custodianUnit = dualUnitMatch[1];
        operatingUnit = dualUnitMatch[2];
      } else {
        for (const u of UNIT_LIST) {
          if (line.includes(u)) {
            custodianUnit = u;
            operatingUnit = u;
            break;
          }
        }
      }

      const vEntry: VehicleEntry = {
        id: `ve-${Math.random().toString(36).slice(2, 8)}`,
        icon,
        plate,
        purpose,
        custodianUnit,
        operatingUnit,
        commander: cmdMatch ? cmdMatch[1].trim() : '',
        commanderPhone: cmdMatch?.[2] ? formatTaiwanPhone(cmdMatch[2]) : undefined,
        driver: drvMatch ? drvMatch[1].trim() : '',
        driverPhone: drvMatch?.[2] ? formatTaiwanPhone(drvMatch[2]) : undefined,
      };

      const grp = ensureVehicleGroup(currentCard, currentVehicleGroupTitle);
      grp.vehicles.push(vEntry);
      lastVehicle = vEntry;
      continue;
    }

    if (/^(?:▫️\s*)?(?:車長|駕駛|調派)\s*[:：]/.test(line) && lastVehicle) {
      const cmdMatch = line.match(/車長\s*[:：]\s*([^｜|，,()（）\s]+)(?:[（(](09[\d-\s]{8,10})[)）])?/);
      const drvMatch = line.match(/駕駛\s*[:：]\s*([^｜|，,()（）\s]+)(?:[（(](09[\d-\s]{8,10})[)）])?/);
      if (cmdMatch) {
        lastVehicle.commander = cmdMatch[1].trim();
        if (cmdMatch[2]) lastVehicle.commanderPhone = formatTaiwanPhone(cmdMatch[2]);
      }
      if (drvMatch) {
        lastVehicle.driver = drvMatch[1].trim();
        if (drvMatch[2]) lastVehicle.driverPhone = formatTaiwanPhone(drvMatch[2]);
      }
      const dualUnitMatch = line.match(/([\u4e00-\u9fa5]{2,4})出車[／/]([\u4e00-\u9fa5]{2,4})執行/);
      if (dualUnitMatch) {
        lastVehicle.custodianUnit = dualUnitMatch[1];
        lastVehicle.operatingUnit = dualUnitMatch[2];
      }
      continue;
    }

    // 5. 出席長官、主持人、召集人、前置提醒、工具、服裝、公差
    if (line.startsWith('🌟')) {
      const vipsText = line.replace(/^🌟\s*(?:出席長官[:：]?)?\s*/, '');
      const parsedVips = vipsText.split(/[、,，／/]/).map((s) => s.trim()).filter(Boolean);
      currentCard.vips.push(...parsedVips);
      continue;
    }

    if (line.startsWith('👤') || /^(?:主持人|召集人|帶隊官|聯絡人)\s*[:：]/.test(line)) {
      const cleaned = line.replace(/^👤\s*/, '');
      const segments = cleaned.split(/[｜|]/).map((s) => s.trim()).filter(Boolean);
      for (const seg of segments) {
        const phone = formatTaiwanPhone(seg);
        const stripped = seg.replace(/[（(]?📞?09\d{2}[-\s]?\d{3}[-\s]?\d{3}[)）]?/g, '').trim();
        if (/^主持人\s*[:：]/.test(stripped)) {
          currentCard.host = {
            rankName: stripped.replace(/^主持人\s*[:：]\s*🌟?/, '').trim(),
            phone,
            rolePrefix: '主持人：',
            isVIP: stripped.includes('🌟'),
          };
        } else {
          const prefixMatch = stripped.match(/^([\u4e00-\u9fa5]{2,4}[:：])/);
          const rolePrefix = prefixMatch ? prefixMatch[1] : '召集人：';
          const rankName = prefixMatch ? stripped.slice(prefixMatch[0].length).trim() : stripped;
          currentCard.convenor = {
            rankName: rankName.replace(/^🌟/, ''),
            phone,
            rolePrefix,
            isVIP: stripped.includes('🌟'),
          };
        }
      }
      continue;
    }

    if (line.startsWith('⏰')) {
      const body = line.replace(/^⏰\s*/, '').trim();
      const tMatch = body.match(/^(\d{4})\s*[,，]?\s*(.*)$/);
      currentCard.preTimes.push({
        id: `pt-${Math.random().toString(36).slice(2, 8)}`,
        timeStr: tMatch ? tMatch[1] : '',
        freeText: tMatch ? tMatch[2] : body,
        phone: formatTaiwanPhone(body),
      });
      continue;
    }

    if (line.startsWith('👥') || /^(?:公差|人員)\s*[:：]/.test(line)) {
      const body = line.replace(/^👥\s*(?:公差|人員|指派名單)?\s*[:：]?\s*/, '').trim();
      if (body.includes('包含車長駕駛')) {
        currentCard.manpower.includeVehicleCrew = true;
      }
      const cleanQuota = body.replace(/[（(]包含車長駕駛[)）]/g, '').trim();
      let matchedUnitCount = false;
      for (const u of ['營部連', '砲一連', '砲二連', '砲三連']) {
        const um = cleanQuota.match(new RegExp(`${u}\\s*(\\d+)\\s*[員人名]`));
        if (um) {
          currentCard.manpower.unitCounts[u] = Number(um[1]);
          matchedUnitCount = true;
        }
      }
      if (matchedUnitCount) {
        currentCard.manpower.mode = 'per_unit';
      } else if (cleanQuota) {
        currentCard.manpower.mode = 'quota';
        currentCard.manpower.quotaText = cleanQuota;
      }
      continue;
    }

    if (line.startsWith('🛠️') || line.startsWith('🛠') || line.startsWith('🔧')) {
      const tools = line
        .replace(/^(?:🛠️|🛠|🔧)\s*(?:器材工具[:：]?|攜帶工具[:：]?)?\s*/, '')
        .split(/[、,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      currentCard.tools.push(...tools);
      continue;
    }

    if (line.startsWith('👕')) {
      const uniforms = line
        .replace(/^👕\s*(?:服裝規定[:：]?|服裝[:：]?)?\s*/, '')
        .split(/[、,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      currentCard.uniforms.push(...uniforms);
      continue;
    }

    // 其餘附屬行（含 ⚠️、🖍、🧊、💠、🔰 或午休分流時段 1100-1130營部連...）全部安全歸入當前卡片 extraNotes！
    const noteIconMatch = line.match(/^(⚠️|🖍|🧊|💠|🔰)\s*(.*)$/u);
    if (noteIconMatch) {
      currentCard.extraNotes.push({
        icon: noteIconMatch[1],
        text: noteIconMatch[2].trim(),
      });
    } else {
      currentCard.extraNotes.push({
        icon: '🖍',
        text: line.replace(/^▫️\s*/, ''),
      });
    }
  }

  // 後處理：1. 漏寫標題自動補救 ＋ 2. 內文隱藏提早時間偵測
  for (const item of items) {
    if (!item.title.trim()) {
      const warnNote = item.extraNotes.find((n) => n.icon === '⚠️' && n.text.trim());
      if (warnNote) {
        const phrase = warnNote.text.split(/[，,。；;]/)[0].trim().slice(0, 22);
        item.title = phrase || `【待補標題】${item.locations[0] || '未命名勤務'}`;
        item.diagnosticWarnings = [
          ...(item.diagnosticWarnings || []),
          `首行漏寫標題，已從 ⚠️ 提醒行自動擷取「${item.title}」，請確認。`,
        ];
      } else {
        item.title = `【待補標題】${item.locations[0] || '未命名勤務'}`;
        item.diagnosticWarnings = [
          ...(item.diagnosticWarnings || []),
          '原文字首行僅有時間而無任務標題，已自動標記待補標題。',
        ];
      }
    }

    // 偵測 extraNotes 中早於 startTime 的隱藏四碼時間（例：⚠️營部連備車，0550營前就位完畢）
    for (const note of item.extraNotes) {
      const timeMatches = [...note.text.matchAll(/(?<![-\d])([01]\d[0-5]\d|2[0-3][0-5]\d)(?![-\d])/g)];
      for (const tm of timeMatches) {
        const candidateTime = tm[1];
        if (
          candidateTime < item.startTime &&
          !item.preTimes.some((pt) => pt.timeStr === candidateTime)
        ) {
          earlyTimeSuggestions.push({
            id: `early-${item.id}-${candidateTime}`,
            itemTempId: item.id,
            itemTitle: item.title,
            itemStartTime: item.startTime,
            detectedTime: candidateTime,
            rawLine: note.text,
            applied: false,
          });
        }
      }
    }
  }

  // 同日近似人名筆誤偵測（階級相同、字數相同且編輯距離為 1，如 中士趙緯襦 vs 中士趙瑋襦）
  const rankNameCounts = new Map<string, { rank: string; pureName: string; full: string; count: number }>();
  const serialized = items.map((it) => JSON.stringify(it)).join('\n');
  for (const m of serialized.matchAll(RANK_NAME_SCAN_REGEX)) {
    const rank = m[1];
    const pureName = m[2];
    const full = `${rank}${pureName}`;
    const prev = rankNameCounts.get(full);
    if (prev) {
      prev.count += 1;
    } else {
      rankNameCounts.set(full, { rank, pureName, full, count: 1 });
    }
  }

  const entries = Array.from(rankNameCounts.values());
  const typoSuggestions: TypoSuggestion[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      const a = entries[i];
      const b = entries[j];
      if (a.rank === b.rank && editDistanceOne(a.pureName, b.pureName)) {
        typoSuggestions.push({
          id: `typo-${a.full}-${b.full}`,
          rank: a.rank,
          variantA: a.full,
          variantB: b.full,
          countA: a.count,
          countB: b.count,
        });
      }
    }
  }

  return {
    detectedDate,
    detectedStatus,
    dutyRoster: Object.keys(dutyRoster).length > 0 ? dutyRoster : undefined,
    commandPostRoster: Object.keys(commandPostRoster).length > 0 ? commandPostRoster : undefined,
    items: sortScheduleItems(items),
    typoSuggestions,
    earlyTimeSuggestions,
  };
}

/**
 * 將解析結果中的所有項目一鍵統一替換近似筆誤姓名
 */
export function replaceTypoAcrossItems(
  items: ScheduleItem[],
  fromName: string,
  toName: string
): ScheduleItem[] {
  return items.map((it) => {
    const json = JSON.stringify(it).split(fromName).join(toName);
    return JSON.parse(json) as ScheduleItem;
  });
}
