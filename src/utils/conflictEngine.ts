import { COMPANY_UNITS, INDEPENDENT_CAMP_ZONES } from '../data/defaultSeeds';
import type { ConflictIssue, ScheduleItem } from '../types/schedule';
import { buildCoordinationMessage } from './lineFormatter';

const BROAD_VENUE_IGNORE = new Set([
  '各連營舍',
  '各連集合場',
  '各連環境區域',
  '連集合場',
  '各營舍',
  '全營',
  '營區周邊',
]);

const RANK_PREFIX_REGEX =
  /^(二等兵|一等兵|上等兵|二兵|一兵|上兵|下士|中士|上士|三等士官長|二等士官長|一等士官長|士官長|少尉|中尉|上尉|少校|中校|上校|少將|中將)/;
const RANK_SUFFIX_REGEX =
  /(二等兵|一等兵|上等兵|二兵|一兵|上兵|下士|中士|上士|三等士官長|二等士官長|一等士官長|士官長|少尉|中尉|上尉|少校|中校|上校|少將|中將)$/;

export function parseTimeToMinutes(timeStr: string): number | null {
  const clean = timeStr.trim();
  if (!/^\d{4}$/.test(clean)) return null;
  const hh = Number(clean.slice(0, 2));
  const mm = Number(clean.slice(2, 4));
  if (hh === 24 && mm === 0) return 1440;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

export function minutesToTimeStr(mins: number): string {
  const clamped = Math.max(0, Math.min(1439, mins));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}${mm}`;
}

export function getItemInterval(item: ScheduleItem): { start: number; end: number } | null {
  if (item.isTBD) return null;
  const start = parseTimeToMinutes(item.startTime);
  if (start === null) return null;
  const parsedEnd = item.endTime ? parseTimeToMinutes(item.endTime) : null;
  const end = parsedEnd !== null && parsedEnd > start ? parsedEnd : start + 15;
  return { start, end };
}

function formatOverlapRange(aStart: number, aEnd: number, bStart: number, bEnd: number): string {
  const s = Math.max(aStart, bStart);
  const e = Math.min(aEnd, bEnd);
  return `${minutesToTimeStr(s)}-${minutesToTimeStr(e)}`;
}

/**
 * 去除軍階前後綴取得純姓名（最少保留 2 字），避免「中尉楊華仲」與「楊華仲中尉」漏抓撞期
 */
export function normalizePersonKey(rawName: string): string {
  const cleaned = rawName.replace(/\s+/g, '').trim();
  if (!cleaned) return '';
  let stripped = cleaned.replace(RANK_PREFIX_REGEX, '').replace(RANK_SUFFIX_REGEX, '');
  if (stripped.length < 2) {
    stripped = cleaned;
  }
  return stripped;
}

export function extractItemPeople(item: ScheduleItem): { key: string; label: string }[] {
  const map = new Map<string, string>();
  const add = (raw?: string) => {
    if (!raw || !raw.trim()) return;
    const label = raw.trim();
    const key = normalizePersonKey(label);
    if (key && key.length >= 2 && !map.has(key)) {
      map.set(key, label);
    }
  };

  add(item.host?.rankName);
  add(item.convenor?.rankName);

  for (const vg of item.vehicleGroups) {
    for (const v of vg.vehicles) {
      add(v.commander);
      add(v.driver);
    }
  }

  if (item.manpower.mode === 'named') {
    for (const list of Object.values(item.manpower.namedByUnit)) {
      for (const p of list) {
        add(p.rankName);
      }
    }
  }

  for (const gs of item.guardShifts) {
    for (const s of gs.slots) {
      add(s.person);
    }
  }

  return Array.from(map.entries()).map(([key, label]) => ({ key, label }));
}

export function detectPrimaryCampZone(locations: string[]): string | null {
  // 若為行車路線（南埔營區 ➡️ 成功彈庫），優先取目的地駐地以精準判斷外駐地趕場
  const ordered = [...locations].reverse();
  for (const loc of ordered) {
    for (const z of INDEPENDENT_CAMP_ZONES) {
      if (z.keywords.some((kw) => loc.includes(kw))) {
        return z.zone;
      }
    }
  }
  return null;
}

/**
 * 比對單一候選行程（填報中草稿或編輯中卡片）與當日既有行程之即時衝突
 */
export function checkCandidateConflicts(
  candidate: ScheduleItem,
  allDayItems: ScheduleItem[]
): ConflictIssue[] {
  const issues: ConflictIssue[] = [];
  const activePeers = allDayItems.filter(
    (it) =>
      it.id !== candidate.id &&
      it.reviewStatus !== 'rejected' &&
      it.isEnabled &&
      !it.isTBD
  );

  const candInterval = getItemInterval(candidate);
  if (candInterval) {
    const candPeople = extractItemPeople(candidate);
    const candPlates = candidate.vehicleGroups
      .flatMap((g) => g.vehicles.map((v) => v.plate.trim().toUpperCase()))
      .filter(Boolean);
    const candZone = detectPrimaryCampZone(candidate.locations);

    for (const peer of activePeers) {
      const peerInterval = getItemInterval(peer);
      if (!peerInterval) continue;

      const isOverlapping =
        Math.max(candInterval.start, peerInterval.start) <
        Math.min(candInterval.end, peerInterval.end);

      if (isOverlapping) {
        const rangeStr = formatOverlapRange(
          candInterval.start,
          candInterval.end,
          peerInterval.start,
          peerInterval.end
        );

        // 1. 🌟 長官撞期
        for (const vip of candidate.vips) {
          if (peer.vips.includes(vip)) {
            issues.push({
              id: `vip-${candidate.id}-${peer.id}-${vip}`,
              severity: 'error',
              type: 'vip_overlap',
              title: `長官撞期：🌟${vip}`,
              detail: `${rangeStr} 與「${peer.title}」同時段出席`,
              targetItemId: candidate.id,
              conflictingItemId: peer.id,
              conflictingTitle: peer.title,
              timeRange: rangeStr,
              resourceName: vip,
              coordinationMessage: buildCoordinationMessage({
                date: candidate.date,
                timeRange: rangeStr,
                resourceName: `🌟${vip}`,
                existingTitle: peer.title,
                newTitle: candidate.title || '新填報行程',
              }),
            });
          }
        }

        // 2. 📍 場地撞期
        for (const loc of candidate.locations) {
          const cleanLoc = loc.trim();
          const isBroadVenue =
            BROAD_VENUE_IGNORE.has(cleanLoc) ||
            /各連營舍|各連集合場|各連環境區域|各營舍/.test(cleanLoc);
          if (!cleanLoc || isBroadVenue) continue;
          // 行車路線的純營區大門起點不視為單一會議室場地獨佔
          if (cleanLoc === '南埔營區' || cleanLoc === '南埔營區－二廠停車場（派車待命區）') continue;

          if (peer.locations.some((pl) => pl.trim() === cleanLoc)) {
            issues.push({
              id: `venue-${candidate.id}-${peer.id}-${cleanLoc}`,
              severity: 'error',
              type: 'venue_overlap',
              title: `場地撞期：📍${cleanLoc}`,
              detail: `${rangeStr} 「${cleanLoc}」已排定「${peer.title}」`,
              targetItemId: candidate.id,
              conflictingItemId: peer.id,
              conflictingTitle: peer.title,
              timeRange: rangeStr,
              resourceName: cleanLoc,
              coordinationMessage: buildCoordinationMessage({
                date: candidate.date,
                timeRange: rangeStr,
                resourceName: cleanLoc,
                existingTitle: peer.title,
                newTitle: candidate.title || '新填報行程',
              }),
            });
          }
        }

        // 3. 🚗 車輛撞期
        const peerPlates = peer.vehicleGroups
          .flatMap((g) => g.vehicles.map((v) => v.plate.trim().toUpperCase()))
          .filter(Boolean);
        for (const plate of candPlates) {
          if (peerPlates.includes(plate)) {
            issues.push({
              id: `veh-${candidate.id}-${peer.id}-${plate}`,
              severity: 'error',
              type: 'vehicle_overlap',
              title: `車輛撞期：🚗${plate}`,
              detail: `${rangeStr} 車號 ${plate} 已指派於「${peer.title}」`,
              targetItemId: candidate.id,
              conflictingItemId: peer.id,
              conflictingTitle: peer.title,
              timeRange: rangeStr,
              resourceName: plate,
              coordinationMessage: buildCoordinationMessage({
                date: candidate.date,
                timeRange: rangeStr,
                resourceName: `車號 ${plate}`,
                existingTitle: peer.title,
                newTitle: candidate.title || '新填報行程',
              }),
            });
          }
        }

        // 4. 👤 人員分身撞期
        const peerPeople = extractItemPeople(peer);
        for (const cp of candPeople) {
          const matched = peerPeople.find((pp) => pp.key === cp.key);
          if (matched) {
            issues.push({
              id: `per-${candidate.id}-${peer.id}-${cp.key}`,
              severity: 'error',
              type: 'person_overlap',
              title: `人員分身撞期：👤${cp.label}`,
              detail: `${rangeStr} ${cp.label} 同時出現在「${peer.title}」`,
              targetItemId: candidate.id,
              conflictingItemId: peer.id,
              conflictingTitle: peer.title,
              timeRange: rangeStr,
              resourceName: cp.label,
              coordinationMessage: buildCoordinationMessage({
                date: candidate.date,
                timeRange: rangeStr,
                resourceName: cp.label,
                existingTitle: peer.title,
                newTitle: candidate.title || '新填報行程',
              }),
            });
          }
        }
      } else {
        // 5. 🛣️ 跨營區趕場緩衝預警（間隔 < 20 分鐘且分屬不同獨立駐地）
        const peerZone = detectPrimaryCampZone(peer.locations);
        if (candZone && peerZone && candZone !== peerZone) {
          const gapAfterPeer = candInterval.start - peerInterval.end;
          const gapBeforePeer = peerInterval.start - candInterval.end;
          const isTightAfter = gapAfterPeer >= 0 && gapAfterPeer < 20;
          const isTightBefore = gapBeforePeer >= 0 && gapBeforePeer < 20;

          if (isTightAfter || isTightBefore) {
            const gapMins = isTightAfter ? gapAfterPeer : gapBeforePeer;
            const sharedVips = candidate.vips.filter((v) => peer.vips.includes(v));
            const peerPeople = extractItemPeople(peer);
            const sharedPeople = candPeople
              .filter((cp) => peerPeople.some((pp) => pp.key === cp.key))
              .map((cp) => cp.label);
            const peerPlates = peer.vehicleGroups
              .flatMap((g) => g.vehicles.map((v) => v.plate.trim().toUpperCase()))
              .filter(Boolean);
            const sharedPlates = candPlates.filter((pl) => peerPlates.includes(pl));

            const sharedLabels = [...sharedVips, ...sharedPeople, ...sharedPlates];
            if (sharedLabels.length > 0) {
              const targetLabel = sharedLabels.join('、');
              const fromZone = isTightAfter ? peerZone : candZone;
              const toZone = isTightAfter ? candZone : peerZone;
              issues.push({
                id: `buf-${candidate.id}-${peer.id}-${targetLabel}`,
                severity: 'warning',
                type: 'travel_buffer',
                title: `跨營區車程緩衝不足（僅 ${gapMins} 分鐘）`,
                detail: `${targetLabel} 由「${fromZone}」趕往「${toZone}」（銜接「${peer.title}」）間隔小於 20 分鐘`,
                targetItemId: candidate.id,
                conflictingItemId: peer.id,
                conflictingTitle: peer.title,
                resourceName: targetLabel,
                coordinationMessage: `【跨營區趕場提醒】「${peer.title}」（${fromZone}）與「${candidate.title || '新填報行程'}」（${toZone}）間距僅 ${gapMins} 分鐘，請確認 ${targetLabel} 車程緩衝是否足夠？`,
              });
            }
          }
        }
      }
    }
  }

  // 附加單筆防呆檢查
  issues.push(...runItemSanityChecks(candidate, allDayItems));
  return issues;
}

/**
 * 單筆與全日防呆抓漏掃描（Sanity Check）
 */
export function runItemSanityChecks(
  item: ScheduleItem,
  allDayItems: ScheduleItem[]
): ConflictIssue[] {
  const issues: ConflictIssue[] = [];

  // 1. 有填車號但漏填車長或駕駛 ＋ 嚴禁同車車長與駕駛重複同一人
  for (const vg of item.vehicleGroups) {
    for (const v of vg.vehicles) {
      if (
        v.commander.trim() &&
        v.driver.trim() &&
        normalizePersonKey(v.commander) === normalizePersonKey(v.driver)
      ) {
        issues.push({
          id: `sanity-dup-crew-${item.id}-${v.id}`,
          severity: 'error',
          type: 'person_overlap',
          title: `派車編組錯誤：${v.plate || '車輛'} 車長與駕駛重複（${v.commander}）`,
          detail: `同一輛車不可由「${v.commander}」同時兼任車長與駕駛，請更換其中一員`,
          targetItemId: item.id,
        });
      } else if (v.plate.trim() && (!v.commander.trim() || !v.driver.trim())) {
        const missing = [
          !v.commander.trim() ? '車長' : '',
          !v.driver.trim() ? '駕駛' : '',
        ]
          .filter(Boolean)
          .join('、');
        issues.push({
          id: `sanity-crew-${item.id}-${v.id}`,
          severity: 'warning',
          type: 'sanity_missing_crew',
          title: `派車資料抓漏：${v.plate} 漏填${missing}`,
          detail: `「${item.title || '未命名行程'}」車號 ${v.plate} 尚未填寫${missing}姓名`,
          targetItemId: item.id,
        });
      }
    }
  }

  // 2. preTimes 四碼時間晚於主行程 startTime（排除明確標註下午／返營梯次）
  const mainStart = parseTimeToMinutes(item.startTime);
  if (mainStart !== null && !item.isTBD) {
    for (const pt of item.preTimes) {
      const ptMin = parseTimeToMinutes(pt.timeStr);
      const allowAfternoon = /下午|第二梯|返營|回程/.test(pt.freeText);
      if (ptMin !== null && ptMin > mainStart && !allowAfternoon) {
        issues.push({
          id: `sanity-pretime-${item.id}-${pt.id}`,
          severity: 'warning',
          type: 'sanity_pretime_late',
          title: `前置時間倒置：⏰${pt.timeStr} 晚於主行程 ${item.startTime}`,
          detail: `「${item.title || '未命名行程'}」的前置報到時間 ${pt.timeStr} 晚於開始時間 ${item.startTime}`,
          targetItemId: item.id,
        });
      }
    }
  }

  // 3. 跨中午營外勤務漏排便當運送檢查
  const endMin = item.endTime ? parseTimeToMinutes(item.endTime) : null;
  if (
    mainStart !== null &&
    endMin !== null &&
    item.startTime <= '1030' &&
    item.endTime >= '1200'
  ) {
    const externalPattern =
      /復興北|大埔|內灣|彈庫|靶場|公園|車站|營外|南美崙|親水/;
    const isExternal = item.locations.some(
      (loc) => externalPattern.test(loc) && !/[ABD]餐廳/.test(loc)
    );

    if (isExternal) {
      const hasLunchDelivery = allDayItems.some((other) => {
        if (other.reviewStatus === 'rejected' || !other.isEnabled) return false;
        const oStart = parseTimeToMinutes(other.startTime);
        return (
          oStart !== null &&
          oStart >= 630 && // 1030
          oStart <= 690 && // 1130
          /便當/.test(other.title)
        );
      });

      if (!hasLunchDelivery) {
        issues.push({
          id: `sanity-lunch-${item.id}`,
          severity: 'info',
          type: 'sanity_lunch_box',
          title: `跨中午營外勤務：尚未排入 1050 便當運送`,
          detail: `「${item.title}」（${item.startTime}-${item.endTime}）跨中午且位於營外駐地，建議補建 1050 便當運送子行程`,
          targetItemId: item.id,
          quickFixType: 'add_lunch_box',
        });
      }
    }
  }

  return issues;
}

/**
 * 掃描整日所有有效行程的衝突與抓漏總表（去重對稱撞期）
 */
export function scanFullDayConflicts(items: ScheduleItem[]): ConflictIssue[] {
  const active = items.filter((it) => it.reviewStatus !== 'rejected' && it.isEnabled);
  const seenPairKeys = new Set<string>();
  const allIssues: ConflictIssue[] = [];

  for (const item of active) {
    const itemIssues = checkCandidateConflicts(item, active);
    for (const iss of itemIssues) {
      if (iss.conflictingItemId) {
        const sortedIds = [item.id, iss.conflictingItemId].sort().join('::');
        const dedupKey = `${iss.type}::${sortedIds}::${iss.resourceName || ''}`;
        if (seenPairKeys.has(dedupKey)) continue;
        seenPairKeys.add(dedupKey);
      }
      allIssues.push(iss);
    }
  }

  return allIssues;
}

/**
 * 計算選定時段內各連隊累計外派公差人數水位
 */
export function calculateUnitManpowerWaterLevel(
  items: ScheduleItem[],
  startTime: string,
  endTime: string,
  excludeItemId?: string
): Record<string, number> {
  const totals: Record<string, number> = {
    營部連: 0,
    砲一連: 0,
    砲二連: 0,
    砲三連: 0,
  };

  const targetStart = parseTimeToMinutes(startTime);
  const targetEndRaw = endTime ? parseTimeToMinutes(endTime) : null;
  const targetEnd =
    targetStart !== null
      ? targetEndRaw !== null && targetEndRaw > targetStart
        ? targetEndRaw
        : targetStart + 15
      : null;

  for (const it of items) {
    if (it.id === excludeItemId || it.reviewStatus === 'rejected' || !it.isEnabled) continue;

    if (targetStart !== null && targetEnd !== null) {
      const iv = getItemInterval(it);
      if (!iv) continue;
      if (Math.max(targetStart, iv.start) >= Math.min(targetEnd, iv.end)) continue;
    }

    const mp = it.manpower;
    if (mp.mode === 'per_unit') {
      for (const u of COMPANY_UNITS) {
        totals[u] += Number(mp.unitCounts[u] || 0);
      }
    } else if (mp.mode === 'named') {
      for (const u of COMPANY_UNITS) {
        totals[u] += (mp.namedByUnit[u] || []).length;
      }
    } else if (mp.mode === 'quota' && mp.quotaText) {
      const perUnitMatch = mp.quotaText.match(/各連(?:派遣)?\s*(\d+)\s*[員人名]/);
      if (perUnitMatch) {
        const n = Number(perUnitMatch[1]);
        for (const u of COMPANY_UNITS) {
          totals[u] += n;
        }
      }
    }
  }

  return totals;
}
