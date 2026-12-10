import type {
  CategoryIcon,
  DailyScheduleDoc,
  GuardShiftGroup,
  ManpowerConfig,
  PersonalDictionary,
  ScenarioSnippet,
  ScheduleItem,
} from '../types/schedule';

export const UNIT_LIST = ['營部', '營部連', '砲一連', '砲二連', '砲三連'] as const;
export const COMPANY_UNITS = ['營部連', '砲一連', '砲二連', '砲三連'] as const;

export const CAMP_AREA_PREFIXES = [
  '南埔營區',
  '復興北營區',
  '大埔營區',
  '內灣營區',
  '營外地區',
] as const;

export type CampAreaPrefix = (typeof CAMP_AREA_PREFIXES)[number];

// 先選營區後，下方只列出該營區內的精準點位（標籤不重複冠營區名，簡潔好點選）
export const CAMP_SUB_LOCATIONS: Record<CampAreaPrefix, string[]> = {
  南埔營區: [
    '營部值日室（104營舍1樓中央）',
    '104營舍前集合場（草皮側）',
    '102營舍前連集合場',
    '大操場司令台前',
    'D餐廳（正門集合區）',
    'B餐廳後方（副食卸貨口）',
    'A餐廳前廣場（遊覽車安檢區）',
    '101會議室（營部大樓1樓東側）',
    '戰情室（營部大樓2樓）',
    '兵棋室（營部大樓2樓西側）',
    '營長室（營部大樓2樓）',
    '軍械暨高價庫房鐵門前',
    '彈藥危機庫房前',
    '二級廠（保修廠棚前集合區）',
    '二廠停車場（派車待命區）',
    '大門哨會客室前',
    '醫護所辦公室前',
    '資收場分類區',
  ],
  復興北營區: [
    '營值日室前',
    '連集合場',
    '車輛待命停車場',
    '餐廳正門集合區',
    '大門哨會客室前',
  ],
  大埔營區: [
    '營值日室前',
    '砲測指揮部會議室（本部大樓2樓）',
    '大門哨會客室前',
    '連集合場',
  ],
  內灣營區: [
    '營值日室前',
    '陣地集合場',
    '車輛待命區',
  ],
  營外地區: [
    '成功彈庫（大門安檢哨前集合）',
    '嘉義彈庫（庫區待命停車場）',
    '田中火車站（東站臨停接駁區）',
    '溪州麻園親水公園（正門入口廣場）',
    '南美崙餐廳（正門停車場）',
  ],
};

export const CATEGORY_OPTIONS: {
  icon: CategoryIcon;
  label: string;
  shortLabel: string;
  accentClass: string;
  badgeClass: string;
  isPrimary?: boolean;
}[] = [
  {
    icon: '🔴',
    label: '🔴 重要演訓／勤教',
    shortLabel: '重要演訓',
    accentClass: 'border-l-red-600',
    badgeClass: 'bg-red-50 text-red-800 ring-1 ring-red-200',
    isPrimary: true,
  },
  {
    icon: '📌',
    label: '📌 上級會議／視訊',
    shortLabel: '上級會議',
    accentClass: 'border-l-blue-600',
    badgeClass: 'bg-blue-50 text-blue-800 ring-1 ring-blue-200',
    isPrimary: true,
  },
  {
    icon: '📋',
    label: '📋 一般勤務／公差',
    shortLabel: '一般勤務',
    accentClass: 'border-l-slate-600',
    badgeClass: 'bg-slate-100 text-slate-800 ring-1 ring-slate-200',
    isPrimary: true,
  },
  {
    icon: '🔰',
    label: '🔰 軍械彈藥／安管',
    shortLabel: '軍械安管',
    accentClass: 'border-l-emerald-600',
    badgeClass: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200',
    isPrimary: true,
  },
  {
    icon: '🍚',
    label: '🍚 用餐／便當運送',
    shortLabel: '用餐便當',
    accentClass: 'border-l-amber-500',
    badgeClass: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  },
  {
    icon: '❇️',
    label: '❇️ 五查檢閱／集合',
    shortLabel: '五查檢閱',
    accentClass: 'border-l-teal-600',
    badgeClass: 'bg-teal-50 text-teal-800 ring-1 ring-teal-200',
  },
  {
    icon: '🟥',
    label: '🟥 採買／專案勤務',
    shortLabel: '採買專案',
    accentClass: 'border-l-rose-600',
    badgeClass: 'bg-rose-50 text-rose-800 ring-1 ring-rose-200',
  },
  {
    icon: '⏰',
    label: '⏰ 起床／前置提醒',
    shortLabel: '起床提醒',
    accentClass: 'border-l-indigo-500',
    badgeClass: 'bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200',
  },
  {
    icon: '🌙',
    label: '🌙 就寢／燈火管制',
    shortLabel: '夜間燈管',
    accentClass: 'border-l-slate-800',
    badgeClass: 'bg-slate-200 text-slate-900 ring-1 ring-slate-300',
  },
  {
    icon: '◾️',
    label: '◾️ 傳統例行符號',
    shortLabel: '傳統例行',
    accentClass: 'border-l-slate-500',
    badgeClass: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200',
  },
  {
    icon: '▪️',
    label: '▪️ 傳統會議符號',
    shortLabel: '傳統會議',
    accentClass: 'border-l-slate-400',
    badgeClass: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200',
  },
];

export const LOCATION_GROUPS: Record<'南埔營區(精準點位)' | '各基地營區點位' | '營外地區(精準地標)', string[]> = {
  '南埔營區(精準點位)': [
    '南埔營區－營部值日室（104營舍1樓中央）',
    '南埔營區－戰情室（營部大樓2樓）',
    '南埔營區－101會議室（營部大樓1樓東側）',
    '南埔營區－兵棋室（營部大樓2樓西側）',
    '南埔營區－營長室（營部大樓2樓）',
    '南埔營區－104營舍前集合場（草皮側）',
    '南埔營區－102營舍前連集合場',
    '南埔營區－大操場司令台前',
    '南埔營區－D餐廳（正門集合區）',
    '南埔營區－B餐廳後方（副食卸貨口）',
    '南埔營區－A餐廳前廣場（遊覽車安檢區）',
    '南埔營區－軍械暨高價庫房鐵門前',
    '南埔營區－彈藥危機庫房前',
    '南埔營區－二級廠（保修廠棚前集合區）',
    '南埔營區－二廠停車場（派車待命區）',
    '南埔營區－大門哨會客室前',
    '南埔營區－醫護所辦公室前',
    '南埔營區－資收場分類區',
  ],
  各基地營區點位: [
    '復興北營區－營值日室前',
    '復興北營區－連集合場',
    '復興北營區－車輛待命停車場',
    '大埔營區－營值日室前',
    '大埔營區－砲測指揮部會議室（本部大樓2樓）',
    '大埔營區－大門哨會客室前',
    '內灣營區－陣地集合場',
    '應變中心（線上視訊會議室）',
  ],
  '營外地區(精準地標)': [
    '營外地區－成功彈庫（大門安檢哨前集合）',
    '營外地區－嘉義彈庫（庫區待命停車場）',
    '營外地區－田中火車站（東站臨停接駁區）',
    '營外地區－溪州麻園親水公園（正門入口廣場）',
    '營外地區－南美崙餐廳（正門停車場）',
  ],
};

export const DEFAULT_LOCATIONS: string[] = [
  ...LOCATION_GROUPS['南埔營區(精準點位)'],
  ...LOCATION_GROUPS['各基地營區點位'],
  ...LOCATION_GROUPS['營外地區(精準地標)'],
];

// 獨立駐地群組（跨營區趕場 20 分鐘車程緩衝預警使用）
export const INDEPENDENT_CAMP_ZONES: { zone: string; keywords: string[] }[] = [
  {
    zone: '南埔營區',
    keywords: [
      '南埔營區',
      '104營舍',
      '102營舍',
      '司令台',
      'D餐廳',
      'B餐廳',
      'A餐廳',
      '軍械',
      '危機庫房',
      '二級廠',
      '二廠停車場',
    ],
  },
  { zone: '復興北營區', keywords: ['復興北營區'] },
  { zone: '大埔營區', keywords: ['大埔營區', '砲測指揮部'] },
  { zone: '內灣營區', keywords: ['內灣營區'] },
  { zone: '營外地區－成功彈庫', keywords: ['成功彈庫'] },
  { zone: '營外地區－嘉義彈庫', keywords: ['嘉義彈庫'] },
  { zone: '營外地區－田中火車站', keywords: ['田中車站', '田中火車站'] },
  { zone: '營外地區－麻園親水公園', keywords: ['麻園親水公園'] },
  { zone: '營外地區－南美崙餐廳', keywords: ['南美崙餐廳'] },
];

export const DEFAULT_VIPS: string[] = [
  '營長',
  '副營長',
  '營輔導長',
  '營值星官',
  '各連連長',
  '各連副連長',
  '各連士官長',
  '參謀長',
  '政戰主任',
  '政戰副主任',
  '參謀主任',
  '作戰處長',
  '砲測副指揮官',
  '防衛部高勤官',
];

export const DEFAULT_UNIFORMS: string[] = [
  '著迷彩服',
  '著整齊服裝',
  '運動服',
  'S腰帶',
  '鋼盔',
  '防彈背心',
  '水壺',
  '小帽',
  '交管衣',
  '指揮棒',
  '反光背心',
  '工作手套',
];

export const DEFAULT_DOCUMENTS: string[] = [
  '營產原缺表',
  '各材資料夾',
  '械彈清點簿',
  '派車單及車歷簿',
  '衛哨日誌簿',
  '會議簽到簿',
  '個人隨身筆記',
];

export const DEFAULT_TOOLS: string[] = [
  '割草機*2台(砲二連負責)',
  '貝殼桌*1張(砲二連)',
  '貝殼桌*2張(營部連)',
  '掃具及垃圾袋(各連自備)',
  '茶水桶及冰塊(營部連)',
  '折疊椅*10張(砲一連)',
  '擴音器*1組(營部連)',
];

export const EXTRA_NOTE_ICONS = ['⚠️', '🖍', '🧊', '💠', '🔰'] as const;

export const DUTY_ROSTER_PRESETS = {
  unitCommanders: ['營長', '副營長', '營輔導長', '參謀主任'],
  dutyOfficers: ['高皓上尉', '劉依婷上尉', '葉芯沛中尉', '楊華仲中尉', '陳嘉瑋上士'],
  cpCommanders: ['參謀長', '政戰副主任', '砲測副指揮官'],
  cpSeniorOfficers: ['主計組長', '法務組長', '督察室主任', '作戰處長'],
  cpControllers: ['政綜組長', '砲兵組長', '化兵組長', '戰情官'],
};

export function createEmptyManpower(quotaText = ''): ManpowerConfig {
  return {
    mode: 'quota',
    quotaText,
    unitCounts: {
      營部連: 0,
      砲一連: 0,
      砲二連: 0,
      砲三連: 0,
    },
    includeVehicleCrew: false,
    namedByUnit: {
      營部: [],
      營部連: [],
      砲一連: [],
      砲二連: [],
      砲三連: [],
    },
  };
}

export function createDefaultGuardShiftGroup(shiftTitle = '彈藥庫夜哨人員'): GuardShiftGroup {
  return {
    id: `gs-${Math.random().toString(36).slice(2, 9)}`,
    shiftTitle,
    slots: [
      { period: '22-24', person: '' },
      { period: '24-02', person: '' },
      { period: '02-04', person: '' },
      { period: '04-06', person: '' },
    ],
  };
}

function makeSeedItem(
  date: string,
  partial: Partial<ScheduleItem> & Pick<ScheduleItem, 'categoryIcon' | 'startTime' | 'title'>
): ScheduleItem {
  const now = Date.now();
  return {
    id: `item-${now}-${Math.random().toString(36).slice(2, 8)}`,
    date,
    reviewStatus: 'approved',
    isEnabled: true,
    isRoutineBase: partial.isRoutineBase ?? true,
    source: partial.source ?? 'template',
    categoryIcon: partial.categoryIcon,
    startTime: partial.startTime,
    endTime: partial.endTime ?? '',
    isTBD: partial.isTBD ?? false,
    sortOrder: partial.sortOrder ?? 0,
    title: partial.title,
    routeMode: partial.routeMode ?? 'venue',
    locations: partial.locations ?? [],
    preTimes: partial.preTimes ?? [],
    vips: partial.vips ?? [],
    host: partial.host,
    convenor: partial.convenor,
    manpower: partial.manpower ?? createEmptyManpower(),
    guardShifts: partial.guardShifts ?? [],
    vehicleGroups: partial.vehicleGroups ?? [],
    documents: partial.documents ?? [],
    tools: partial.tools ?? [],
    uniforms: partial.uniforms ?? [],
    extraNotes: partial.extraNotes ?? [],
    attachmentImages: partial.attachmentImages ?? [],
    conflictAck: partial.conflictAck,
    rawTextOverride: partial.rawTextOverride,
    diagnosticWarnings: partial.diagnosticWarnings,
    createdAt: now,
    updatedAt: now,
  };
}

// 💼 平日 6 項精簡骨架
export function buildWeekdaySkeletonItems(date: string): ScheduleItem[] {
  return [
    makeSeedItem(date, {
      categoryIcon: '⏰',
      startTime: '0600',
      title: '部隊起床',
      locations: ['南埔營區－各連營舍寢室'],
      manpower: createEmptyManpower('全營官兵同仁'),
    }),
    makeSeedItem(date, {
      categoryIcon: '🍚',
      startTime: '0630',
      endTime: '0650',
      title: '部隊用餐',
      locations: ['南埔營區－D餐廳（正門集合區）'],
      manpower: createEmptyManpower('全營官兵同仁'),
    }),
    makeSeedItem(date, {
      categoryIcon: '🍚',
      startTime: '1130',
      endTime: '1320',
      title: '用餐暨午休',
      locations: ['南埔營區－D餐廳（正門集合區）', '南埔營區－各連營舍'],
      manpower: createEmptyManpower('全營官兵同仁'),
      extraNotes: [{ icon: '🖍', text: '1130-1200 分流用餐，1210-1320 官兵午休' }],
    }),
    makeSeedItem(date, {
      categoryIcon: '📋',
      startTime: '1600',
      endTime: '1700',
      title: '體能活動',
      locations: ['南埔營區－104營舍前集合場（草皮側）'],
      uniforms: ['運動服', '水壺'],
      manpower: createEmptyManpower('全營官兵同仁'),
      extraNotes: [{ icon: '🧊', text: '注意熱傷害防治與飲水補充' }],
    }),
    makeSeedItem(date, {
      categoryIcon: '🍚',
      startTime: '1710',
      endTime: '1740',
      title: '部隊用餐',
      locations: ['南埔營區－D餐廳（正門集合區）'],
      manpower: createEmptyManpower('全營官兵同仁'),
    }),
    makeSeedItem(date, {
      categoryIcon: '🌙',
      startTime: '2130',
      title: '部隊就寢，燈火管制',
      locations: ['南埔營區－各連營舍'],
      manpower: createEmptyManpower('各連值星自行掌握'),
    }),
  ];
}

// ➕ 補入平日例行細節包（選配）
export function buildWeekdayDetailAddonItems(date: string): ScheduleItem[] {
  return [
    makeSeedItem(date, {
      categoryIcon: '🔰',
      startTime: '0650',
      endTime: '0720',
      title: '軍械、高價清點',
      locations: ['南埔營區－軍械暨高價庫房鐵門前'],
      documents: ['械彈清點簿'],
      manpower: createEmptyManpower('值日官暨各連軍械士、值星官'),
    }),
    makeSeedItem(date, {
      categoryIcon: '📌',
      startTime: '0730',
      endTime: '0800',
      title: '戰情交接',
      locations: ['南埔營區－戰情室（營部大樓2樓）'],
      vips: ['營值星官'],
      manpower: createEmptyManpower('新舊任值日官、戰情人員'),
    }),
    makeSeedItem(date, {
      categoryIcon: '📋',
      startTime: '0750',
      endTime: '0810',
      title: '連朝會暨任務提示',
      locations: ['南埔營區－各連營舍前集合場'],
      vips: ['各連連長', '各連士官長'],
      manpower: createEmptyManpower('全營官兵同仁'),
    }),
    makeSeedItem(date, {
      categoryIcon: '📋',
      startTime: '1030',
      endTime: '1040',
      title: '外圍環境暨吸菸區檢整打掃',
      locations: ['南埔營區－各連環境責任區及吸菸亭'],
      tools: ['掃具及垃圾袋(各連自備)'],
      manpower: createEmptyManpower('值星連派遣人員檢整吸菸區'),
    }),
    makeSeedItem(date, {
      categoryIcon: '🔰',
      startTime: '1500',
      endTime: '1530',
      title: '軍械、高價清點',
      locations: ['南埔營區－軍械暨高價庫房鐵門前'],
      documents: ['械彈清點簿'],
      manpower: createEmptyManpower('值日官暨各連軍械士'),
    }),
    makeSeedItem(date, {
      categoryIcon: '📋',
      startTime: '1900',
      endTime: '2100',
      title: '主官運用時間',
      locations: ['南埔營區－各連營舍中山室'],
      vips: ['各連連長'],
      manpower: createEmptyManpower('各連留營官兵'),
    }),
  ];
}

// 🏖️ 週六假日留守積木
export function buildSaturdayDutyItems(date: string): ScheduleItem[] {
  return [
    makeSeedItem(date, {
      categoryIcon: '⏰',
      startTime: '0600',
      sortOrder: 1,
      title: '部隊起床',
      locations: ['南埔營區－各連營舍寢室'],
      manpower: createEmptyManpower('留守官兵同仁'),
    }),
    makeSeedItem(date, {
      categoryIcon: '🍚',
      startTime: '0600',
      sortOrder: 2,
      isRoutineBase: false,
      title: '打飯班領取早餐',
      locations: ['南埔營區－營部值日室（104營舍1樓中央）'],
      manpower: {
        mode: 'per_unit',
        quotaText: '',
        unitCounts: { 營部連: 3, 砲一連: 0, 砲二連: 0, 砲三連: 0 },
        includeVehicleCrew: false,
        namedByUnit: { 營部: [], 營部連: [], 砲一連: [], 砲二連: [], 砲三連: [] },
      },
      extraNotes: [{ icon: '⚠️', text: '記得拿一份早餐送至營輔導長室' }],
    }),
    makeSeedItem(date, {
      categoryIcon: '📋',
      startTime: '0610',
      endTime: '0615',
      title: '營集合',
      locations: ['南埔營區－104營舍前集合場（草皮側）'],
      manpower: createEmptyManpower('留守官兵同仁'),
    }),
    makeSeedItem(date, {
      categoryIcon: '❇️',
      startTime: '0630',
      endTime: '0635',
      title: '升旗',
      locations: ['南埔營區－大操場司令台前'],
      vips: ['營值星官'],
      manpower: createEmptyManpower('留守官兵同仁'),
    }),
    makeSeedItem(date, {
      categoryIcon: '🍚',
      startTime: '0635',
      endTime: '0650',
      title: '部隊用餐',
      locations: ['南埔營區－D餐廳（正門集合區）'],
      manpower: createEmptyManpower('留守官兵同仁'),
    }),
    makeSeedItem(date, {
      categoryIcon: '🔰',
      startTime: '0650',
      endTime: '0720',
      title: '軍械、高價清點',
      locations: ['南埔營區－軍械暨高價庫房鐵門前'],
      documents: ['械彈清點簿'],
    }),
    makeSeedItem(date, {
      categoryIcon: '📌',
      startTime: '0730',
      endTime: '0800',
      title: '戰情交接',
      locations: ['南埔營區－戰情室（營部大樓2樓）'],
    }),
    makeSeedItem(date, {
      categoryIcon: '❇️',
      startTime: '0750',
      endTime: '0800',
      isRoutineBase: false,
      title: '司令台五查',
      locations: ['南埔營區－大操場司令台前'],
      vips: ['營值星官'],
      uniforms: ['著整齊服裝', 'S腰帶'],
      extraNotes: [{ icon: '⚠️', text: '著整齊服裝扎腰帶準時於司令台前就位' }],
    }),
    makeSeedItem(date, {
      categoryIcon: '🍚',
      startTime: '1100',
      title: '用餐集合（午餐）',
      locations: ['南埔營區－各連營舍前集合場'],
    }),
    makeSeedItem(date, {
      categoryIcon: '🍚',
      startTime: '1120',
      endTime: '1320',
      title: '用餐暨午休',
      locations: ['南埔營區－D餐廳（正門集合區）', '南埔營區－各連營舍'],
    }),
    makeSeedItem(date, {
      categoryIcon: '🔰',
      startTime: '1500',
      endTime: '1530',
      title: '軍械、高價清點',
      locations: ['南埔營區－軍械暨高價庫房鐵門前'],
    }),
    makeSeedItem(date, {
      categoryIcon: '📋',
      startTime: '1600',
      endTime: '1650',
      title: '體能活動',
      locations: ['南埔營區－104營舍前集合場（草皮側）'],
      uniforms: ['運動服', '水壺'],
    }),
    makeSeedItem(date, {
      categoryIcon: '🔴',
      startTime: '1700',
      endTime: '1710',
      sortOrder: 1,
      isRoutineBase: false,
      title: '安全士官及彈藥庫夜哨勤前教育',
      locations: ['南埔營區－營部值日室（104營舍1樓中央）'],
      vips: ['營值星官'],
      guardShifts: [
        createDefaultGuardShiftGroup('彈藥庫夜哨人員'),
        createDefaultGuardShiftGroup('軍械室安全士官'),
      ],
      documents: ['衛哨日誌簿'],
    }),
    makeSeedItem(date, {
      categoryIcon: '🍚',
      startTime: '1700',
      sortOrder: 2,
      title: '用餐集合（晚餐）',
      locations: ['南埔營區－各連營舍前集合場'],
    }),
    makeSeedItem(date, {
      categoryIcon: '🍚',
      startTime: '1710',
      endTime: '1740',
      title: '留守人員用餐',
      locations: ['南埔營區－D餐廳（正門集合區）'],
    }),
    makeSeedItem(date, {
      categoryIcon: '📌',
      startTime: '1830',
      endTime: '1850',
      isRoutineBase: false,
      title: '留守部隊任務提示',
      locations: ['南埔營區－104營舍前集合場（草皮側）'],
      vips: ['營輔導長', '營值星官'],
    }),
    makeSeedItem(date, {
      categoryIcon: '📌',
      startTime: '1900',
      endTime: '1930',
      sortOrder: 1,
      isRoutineBase: false,
      title: '應變中心假日視訊會議',
      locations: ['應變中心（線上視訊會議室）'],
      vips: ['營輔導長'],
    }),
    makeSeedItem(date, {
      categoryIcon: '📋',
      startTime: '1900',
      endTime: '2100',
      sortOrder: 2,
      title: '主官運用',
      locations: ['南埔營區－各連營舍中山室'],
    }),
    makeSeedItem(date, {
      categoryIcon: '🌙',
      startTime: '2130',
      title: '部隊就寢，燈火管制',
      locations: ['南埔營區－各連營舍'],
    }),
  ];
}

// 🚌 週日收假安檢疊加包（移除週六專屬夜哨勤前時配合插入）
export function buildSundaySecurityOverlayItems(date: string): ScheduleItem[] {
  return [
    makeSeedItem(date, {
      categoryIcon: '🔰',
      startTime: '1850',
      endTime: '2200',
      isRoutineBase: false,
      title: '步行人員安檢站開設',
      locations: ['南埔營區－大門哨會客室前'],
      manpower: {
        mode: 'per_unit',
        quotaText: '砲二連派遣2員（含幹部1員）',
        unitCounts: { 營部連: 0, 砲一連: 0, 砲二連: 2, 砲三連: 0 },
        includeVehicleCrew: false,
        namedByUnit: { 營部: [], 營部連: [], 砲一連: [], 砲二連: [], 砲三連: [] },
      },
      tools: ['貝殼桌*1張(砲二連)'],
      uniforms: ['著整齊服裝', '反光背心'],
      extraNotes: [{ icon: '⚠️', text: '砲二連2員含幹部，1840前於大門會客室完成桌面與金屬探測器架設' }],
    }),
    makeSeedItem(date, {
      categoryIcon: '🌙',
      startTime: '2100',
      sortOrder: 1,
      isRoutineBase: false,
      title: '燈火管制',
      locations: ['南埔營區－各連營舍'],
      manpower: createEmptyManpower('各連值星巡查回報'),
      extraNotes: [{ icon: '🖍', text: '各連值星巡查營舍狀況並至南埔營區營部值日室回報' }],
    }),
    makeSeedItem(date, {
      categoryIcon: '🔴',
      startTime: '2100',
      endTime: '2300',
      sortOrder: 2,
      isRoutineBase: false,
      title: '遊覽車安檢站開設',
      locations: ['南埔營區－A餐廳前廣場（遊覽車安檢區）'],
      vips: ['營值星官'],
      manpower: {
        mode: 'per_unit',
        quotaText: '各連安檢人員1員＋交管2員',
        unitCounts: { 營部連: 2, 砲一連: 1, 砲二連: 1, 砲三連: 1 },
        includeVehicleCrew: false,
        namedByUnit: { 營部: [], 營部連: [], 砲一連: [], 砲二連: [], 砲三連: [] },
      },
      tools: ['貝殼桌*2張(營部連)'],
      uniforms: ['交管衣', '指揮棒'],
      extraNotes: [
        { icon: '⚠️', text: '交管人員著交管衣持交管棒，於南埔營區A餐廳前廣場引導專車停靠' },
        { icon: '🔰', text: '嚴格檢查違禁品、酒類與智慧型手機MDM標籤' },
      ],
    }),
  ];
}

// 7 組常用隨機勤務情境快選範本
export const DEFAULT_SCENARIO_SNIPPETS: ScenarioSnippet[] = [
  {
    id: 'snip-leave-briefing',
    name: '休假人員營離宣',
    description: '週五／例假前休假官兵集合宣教與安全叮嚀',
    icon: '🔴',
    createdAt: 1700000000001,
    template: {
      categoryIcon: '🔴',
      startTime: '1730',
      endTime: '1750',
      isRoutineBase: false,
      title: '休假人員營離宣',
      routeMode: 'venue',
      locations: ['南埔營區－104營舍前集合場（草皮側）'],
      vips: ['營長', '營輔導長', '營值星官'],
      uniforms: ['著整齊服裝'],
      manpower: createEmptyManpower('本次休假官兵同仁'),
      extraNotes: [
        { icon: '⚠️', text: '嚴禁酒駕、吸毒及涉足不正當場所，準時完成互助組回報' },
      ],
    },
  },
  {
    id: 'snip-night-pass',
    name: '外散集合離宣',
    description: '平日夜間外散宿人員服儀檢查與離營宣教',
    icon: '❇️',
    createdAt: 1700000000002,
    template: {
      categoryIcon: '❇️',
      startTime: '1750',
      endTime: '1800',
      isRoutineBase: false,
      title: '外散人員集合離宣',
      routeMode: 'venue',
      locations: ['南埔營區－營部值日室（104營舍1樓中央）'],
      vips: ['營值星官'],
      uniforms: ['著整齊服裝'],
      manpower: createEmptyManpower('當日核准外散人員'),
      extraNotes: [{ icon: '⚠️', text: '2120前返抵南埔營區大門哨完成刷卡與酒精測試' }],
    },
  },
  {
    id: 'snip-food-inspect',
    name: '驗菜／加菜公差',
    description: '晨間伙房副食驗收與搬運公差',
    icon: '🍚',
    createdAt: 1700000000003,
    template: {
      categoryIcon: '🍚',
      startTime: '0610',
      endTime: '0640',
      isRoutineBase: false,
      title: '副食驗菜暨搬運公差',
      routeMode: 'venue',
      locations: ['南埔營區－B餐廳後方（副食卸貨口）'],
      documents: ['副食驗收單'],
      manpower: {
        mode: 'per_unit',
        quotaText: '',
        unitCounts: { 營部連: 2, 砲一連: 2, 砲二連: 0, 砲三連: 0 },
        includeVehicleCrew: false,
        namedByUnit: { 營部: [], 營部連: [], 砲一連: [], 砲二連: [], 砲三連: [] },
      },
      extraNotes: [{ icon: '🖍', text: '伙委及輪值監廚軍官準時至B餐廳後方卸貨口會同過磅拍照' }],
    },
  },
  {
    id: 'snip-procurement',
    name: '採買公差',
    description: '營外行政／伙食採買派車勤務',
    icon: '🟥',
    createdAt: 1700000000004,
    template: {
      categoryIcon: '🟥',
      startTime: '0830',
      endTime: '1100',
      isRoutineBase: false,
      title: '伙食暨行政採買勤務',
      routeMode: 'route',
      locations: ['南埔營區－二廠停車場（派車待命區）', '營外地區－南美崙餐廳（正門停車場）'],
      preTimes: [
        {
          id: 'pt-proc-1',
          timeStr: '0815',
          location: '南埔營區－二廠停車場（派車待命區）',
          reportTo: '營值星官',
          freeText: '完成勤前教育與行車安全檢查後出發',
        },
      ],
      vehicleGroups: [
        {
          id: 'vg-proc-1',
          groupTitle: '',
          displayStyle: 'inline',
          vehicles: [
            {
              id: 've-proc-1',
              icon: '🚗',
              plate: '軍3-24142',
              purpose: '採買車',
              custodianUnit: '營部連',
              operatingUnit: '營部連',
              commander: '',
              driver: '',
            },
          ],
        },
      ],
      documents: ['派車單及車歷簿'],
    },
  },
  {
    id: 'snip-community-clean',
    name: '愛民打掃（含便當連動提示）',
    description: '跨中午營外敦親睦鄰打掃勤務，自動觸發便當運送防呆檢查',
    icon: '📋',
    createdAt: 1700000000005,
    template: {
      categoryIcon: '📋',
      startTime: '0830',
      endTime: '1430',
      isRoutineBase: false,
      title: '麻園親水公園愛民打掃勤務',
      routeMode: 'route',
      locations: ['南埔營區－104營舍前集合場（草皮側）', '營外地區－溪州麻園親水公園（正門入口廣場）'],
      preTimes: [
        {
          id: 'pt-clean-1',
          timeStr: '0800',
          location: '南埔營區－104營舍前集合場（草皮側）',
          reportTo: '帶隊幹部',
          freeText: '工具裝載清點與勤前安全宣教',
        },
      ],
      manpower: {
        mode: 'per_unit',
        quotaText: '',
        unitCounts: { 營部連: 2, 砲一連: 4, 砲二連: 4, 砲三連: 4 },
        includeVehicleCrew: true,
        namedByUnit: { 營部: [], 營部連: [], 砲一連: [], 砲二連: [], 砲三連: [] },
      },
      vehicleGroups: [
        {
          id: 'vg-clean-1',
          groupTitle: '',
          displayStyle: 'multiline',
          vehicles: [
            {
              id: 've-clean-1',
              icon: '🚛',
              plate: '軍3-24146',
              purpose: '愛民打掃車',
              custodianUnit: '營部連',
              operatingUnit: '砲二連',
              commander: '',
              driver: '',
            },
          ],
        },
      ],
      tools: ['割草機*2台(砲二連負責)', '掃具及垃圾袋(各連自備)'],
      uniforms: ['著迷彩服', '反光背心', '工作手套', '水壺'],
      extraNotes: [{ icon: '🧊', text: '跨中午營外勤務，請留意1050便當運送車至麻園親水公園正門廣場銜接' }],
    },
  },
  {
    id: 'snip-maintenance-bay',
    name: '二級廠開廠／課前',
    description: '車輛裝備一級保養暨二級廠開廠作業',
    icon: '📋',
    createdAt: 1700000000006,
    template: {
      categoryIcon: '📋',
      startTime: '0810',
      endTime: '1120',
      isRoutineBase: false,
      title: '二級廠開廠暨裝備保修作業',
      routeMode: 'venue',
      locations: ['南埔營區－二級廠（保修廠棚前集合區）', '南埔營區－二廠停車場（派車待命區）'],
      vips: ['副營長'],
      documents: ['各材資料夾', '營產原缺表'],
      uniforms: ['著迷彩服', '工作手套'],
      manpower: createEmptyManpower('各連駕駛、技工及裝備保管人'),
      extraNotes: [{ icon: '⚠️', text: '嚴禁未架設輪檔即進入車底作業' }],
    },
  },
  {
    id: 'snip-ammo-turnin',
    name: '空殼及實彈繳彈作業',
    description: '彈庫繳彈多車分組編隊與危機庫房前置清點',
    icon: '🔰',
    createdAt: 1700000000007,
    template: {
      categoryIcon: '🔰',
      startTime: '0730',
      endTime: '1130',
      isRoutineBase: false,
      title: '空殼及實彈繳彈作業',
      routeMode: 'route',
      locations: ['南埔營區－彈藥危機庫房前', '營外地區－成功彈庫（大門安檢哨前集合）'],
      vips: ['副營長'],
      preTimes: [
        {
          id: 'pt-ammo-1',
          timeStr: '0650',
          location: '南埔營區－彈藥危機庫房前',
          reportTo: '彈藥士',
          freeText: '各連彈藥公差於危機庫房鐵門前集合完成封箱清點上車',
        },
      ],
      manpower: {
        mode: 'per_unit',
        quotaText: '',
        unitCounts: { 營部連: 2, 砲一連: 2, 砲二連: 2, 砲三連: 2 },
        includeVehicleCrew: false,
        namedByUnit: { 營部: [], 營部連: [], 砲一連: [], 砲二連: [], 砲三連: [] },
      },
      vehicleGroups: [
        {
          id: 'vg-ammo-1',
          groupTitle: '營外地區－成功彈庫（繳實彈車隊）',
          displayStyle: 'multiline',
          vehicles: [
            {
              id: 've-ammo-1',
              icon: '🚛',
              plate: '軍3-24188',
              purpose: '彈藥車',
              custodianUnit: '營部連',
              operatingUnit: '砲一連',
              commander: '',
              driver: '',
            },
          ],
        },
      ],
      documents: ['械彈清點簿', '派車單及車歷簿'],
      uniforms: ['鋼盔', '防彈背心', 'S腰帶'],
      extraNotes: [{ icon: '🔰', text: '押運幹部全程攜帶無線電通聯南埔營區戰情室' }],
    },
  },
];

// 個人常用詞庫預設值：保管車號僅存「車號＋保管單位」（不綁定人名，確保輪調彈性）
export const DEFAULT_PERSONAL_DICTIONARY: PersonalDictionary = {
  people: [
    { rankName: '中尉楊華仲', unit: '砲二連', phone: '0912-345-678' },
    { rankName: '上士陳嘉瑋', unit: '營部連', phone: '0955-666-777' },
    { rankName: '上士陳智駿', unit: '營部連', phone: '0911-223-344' },
    { rankName: '中士趙緯襦', unit: '營部連', phone: '0928-776-655' },
    { rankName: '中尉葉芯沛', unit: '砲一連', phone: '0918-222-333' },
  ],
  vehicles: [
    {
      plate: '軍3-24146',
      icon: '🚛',
      purpose: '',
      custodianUnit: '營部連',
    },
    {
      plate: '軍3-24142',
      icon: '🚗',
      purpose: '',
      custodianUnit: '營部連',
    },
    {
      plate: '軍3-24188',
      icon: '🚛',
      purpose: '',
      custodianUnit: '砲一連',
    },
    {
      plate: '軍3-24195',
      icon: '🚛',
      purpose: '',
      custodianUnit: '砲二連',
    },
  ],
  locations: [
    '南埔營區－營部值日室（104營舍1樓中央）',
    '南埔營區－104營舍前集合場（草皮側）',
    '南埔營區－彈藥危機庫房前',
    '南埔營區－二廠停車場（派車待命區）',
    '復興北營區－營值日室前',
    '營外地區－成功彈庫（大門安檢哨前集合）',
  ],
  uniforms: ['著整齊服裝', 'S腰帶', '鋼盔', '防彈背心', '交管衣', '指揮棒', '水壺'],
  materialsAndRules: [
    '營產原缺表',
    '各材資料夾',
    '割草機*2台(砲二連負責)',
    '貝殼桌*1張(砲二連)',
    '注意行車安全並於返營後向戰情室回報',
  ],
  savedItems: [
    {
      id: 'saved-default-meeting',
      name: '營務會報',
      createdAt: 0,
      item: {
        kind: 'meeting',
        categoryIcon: '📌',
        title: '營務會報',
        startTime: '0830',
        durationMinutes: 60,
        locations: ['南埔營區－101會議室（營部大樓1樓東側）'],
        host: { rankName: '營長' },
        attendees: ['副營長', '營輔導長', '各連連長', '各連士官長'],
        carryItems: ['會議簽到簿', '個人隨身筆記'],
        needVehicle: false,
      },
    },
    {
      id: 'saved-default-ammo',
      name: '成功彈庫繳彈',
      createdAt: 0,
      item: {
        kind: 'task',
        categoryIcon: '📋',
        title: '成功彈庫繳彈作業',
        startTime: '0900',
        durationMinutes: 150,
        routeMode: 'route',
        locations: ['南埔營區－彈藥危機庫房前', '營外地區－成功彈庫（大門安檢哨前集合）'],
        attendees: ['營部連2員'],
        carryItems: ['械彈清點簿', '派車單及車歷簿'],
        needVehicle: true,
        vehicleGroups: [
          {
            id: 'vg-main',
            groupTitle: '',
            displayStyle: 'inline',
            vehicles: [
              {
                id: 'veh-default-1',
                icon: '🚛',
                plate: '軍3-24146',
                purpose: '',
                custodianUnit: '營部連',
                operatingUnit: '營部連',
                commander: '',
                driver: '',
              },
            ],
          },
        ],
      },
    },
  ],
};

export function createDefaultScheduleDoc(date: string, status: 'open' | 'locked' = 'open'): DailyScheduleDoc {
  return {
    date,
    status,
    dutyRoster: {
      unitCommander: '副營長',
      dutyOfficer: '高皓上尉',
    },
    commandPostRoster: {
      commander: '參謀長',
      seniorOfficer: '督察室主任',
      controller: '砲兵組長',
    },
    approvedAt: status === 'locked' ? Date.now() : undefined,
    updatedAt: Date.now(),
  };
}

// 供首次啟動示範資料使用（全面採用精準營區集合點與無綁定保管人之彈性派車）
export function buildInitialDemoItems(todayDate: string, tomorrowDate: string): Record<string, ScheduleItem[]> {
  const todayItems = [
    ...buildWeekdaySkeletonItems(todayDate),
    makeSeedItem(todayDate, {
      categoryIcon: '📌',
      startTime: '0830',
      endTime: '0930',
      isRoutineBase: false,
      title: '營務會報暨下週演訓整備協調會',
      locations: ['南埔營區－101會議室（營部大樓1樓東側）'],
      vips: ['營長', '副營長', '營輔導長', '各連連長', '各連士官長'],
      host: { rankName: '營長', isVIP: true, rolePrefix: '主持人：' },
      convenor: { rankName: '高皓上尉', unit: '營部', phone: '0910-888-168', rolePrefix: '聯絡人：' },
      documents: ['會議簽到簿', '個人隨身筆記'],
      uniforms: ['著整齊服裝'],
      extraNotes: [{ icon: '⚠️', text: '0825前於南埔營區101會議室完成簽到入座，手機統一置於養機場' }],
    }),
    makeSeedItem(todayDate, {
      categoryIcon: '🔰',
      startTime: '0900',
      endTime: '1120',
      isRoutineBase: false,
      title: '成功彈庫空殼繳回作業',
      routeMode: 'route',
      locations: ['南埔營區－彈藥危機庫房前', '營外地區－成功彈庫（大門安檢哨前集合）'],
      convenor: { rankName: '上士陳嘉瑋', unit: '營部連', phone: '0955-666-777', rolePrefix: '召集人：' },
      preTimes: [
        {
          id: 'demo-pt-1',
          timeStr: '0830',
          location: '南埔營區－彈藥危機庫房前',
          reportTo: '上士陳嘉瑋',
          phone: '0955-666-777',
          freeText: '各連公差於危機庫房鐵門前完成空殼箱上封條與清點',
        },
      ],
      manpower: {
        mode: 'per_unit',
        quotaText: '',
        unitCounts: { 營部連: 2, 砲一連: 2, 砲二連: 2, 砲三連: 2 },
        includeVehicleCrew: false,
        namedByUnit: { 營部: [], 營部連: [], 砲一連: [], 砲二連: [], 砲三連: [] },
      },
      vehicleGroups: [
        {
          id: 'demo-vg-1',
          groupTitle: '營外地區－成功彈庫（繳空殼車隊）',
          displayStyle: 'multiline',
          vehicles: [
            {
              id: 'demo-ve-1',
              icon: '🚛',
              plate: '軍3-24188',
              purpose: '彈藥車',
              custodianUnit: '砲一連',
              operatingUnit: '砲一連',
              commander: '中尉葉芯沛',
              commanderPhone: '0918-222-333',
              driver: '下士張志豪',
              driverPhone: '0966-444-555',
            },
          ],
        },
      ],
      documents: ['械彈清點簿', '派車單及車歷簿'],
      tools: ['貝殼桌*1張(砲二連)'],
      uniforms: ['鋼盔', '防彈背心', 'S腰帶'],
    }),
    makeSeedItem(todayDate, {
      categoryIcon: '🔴',
      startTime: '1400',
      endTime: '1550',
      isRoutineBase: false,
      title: '聯合操作暨火砲陣地佔領演練',
      locations: ['南埔營區－104營舍前集合場（草皮側）', '南埔營區－大操場司令台前'],
      vips: ['營長', '作戰處長'],
      manpower: {
        mode: 'per_unit',
        quotaText: '',
        unitCounts: { 營部連: 4, 砲一連: 12, 砲二連: 12, 砲三連: 12 },
        includeVehicleCrew: false,
        namedByUnit: { 營部: [], 營部連: [], 砲一連: [], 砲二連: [], 砲三連: [] },
      },
      tools: ['擴音器*1組(營部連)', '茶水桶及冰塊(營部連)'],
      uniforms: ['著迷彩服', '鋼盔', 'S腰帶', '水壺'],
      extraNotes: [{ icon: '🧊', text: '醫護組攜急救包於104營舍草皮側隨隊戒護' }],
    }),
  ];

  const tomorrowItems = [
    ...buildWeekdaySkeletonItems(tomorrowDate),
    makeSeedItem(tomorrowDate, {
      categoryIcon: '🟥',
      startTime: '0830',
      endTime: '1100',
      isRoutineBase: false,
      title: '行政暨副食採買勤務',
      routeMode: 'route',
      locations: ['南埔營區－二廠停車場（派車待命區）', '營外地區－南美崙餐廳（正門停車場）'],
      vehicleGroups: [
        {
          id: 'tmr-vg-1',
          groupTitle: '',
          displayStyle: 'inline',
          vehicles: [
            {
              id: 'tmr-ve-1',
              icon: '🚗',
              plate: '軍3-24142',
              purpose: '採買車',
              custodianUnit: '營部連',
              operatingUnit: '營部連',
              commander: '上士陳智駿',
              commanderPhone: '0911-223-344',
              driver: '中士趙緯襦',
              driverPhone: '0928-776-655',
            },
          ],
        },
      ],
      documents: ['派車單及車歷簿'],
    }),
    {
      ...makeSeedItem(tomorrowDate, {
        categoryIcon: '📋',
        startTime: '0900',
        endTime: '1400',
        isRoutineBase: false,
        source: 'submit_page',
        title: '麻園親水公園敦親睦鄰打掃',
        routeMode: 'route',
        locations: ['南埔營區－104營舍前集合場（草皮側）', '營外地區－溪州麻園親水公園（正門入口廣場）'],
        convenor: {
          rankName: '中尉楊華仲',
          unit: '砲二連',
          phone: '0912-345-678',
          rolePrefix: '帶隊官：',
        },
        manpower: {
          mode: 'per_unit',
          quotaText: '',
          unitCounts: { 營部連: 0, 砲一連: 4, 砲二連: 6, 砲三連: 0 },
          includeVehicleCrew: true,
          namedByUnit: { 營部: [], 營部連: [], 砲一連: [], 砲二連: [], 砲三連: [] },
        },
        vehicleGroups: [
          {
            id: 'tmr-vg-2',
            groupTitle: '',
            displayStyle: 'multiline',
            vehicles: [
              {
                id: 'tmr-ve-2',
                icon: '🚛',
                plate: '軍3-24146',
                purpose: '愛民打掃車',
                custodianUnit: '營部連',
                operatingUnit: '砲二連',
                commander: '中尉楊華仲',
                commanderPhone: '0912-345-678',
                driver: '上兵王志明',
                driverPhone: '0922-888-999',
              },
            ],
          },
        ],
        tools: ['割草機*2台(砲二連負責)', '掃具及垃圾袋(各連自備)'],
        uniforms: ['著迷彩服', '反光背心', '工作手套', '水壺'],
      }),
      reviewStatus: 'pending' as const,
      reporter: {
        unit: '砲二連',
        name: '中尉楊華仲',
        phone: '0912-345-678',
        clientToken: 'demo-token',
      },
    },
  ];

  return {
    [todayDate]: todayItems,
    [tomorrowDate]: tomorrowItems,
  };
}
