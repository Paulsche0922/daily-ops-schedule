export type ScheduleStatus = 'open' | 'locked'; // open: 開放填報 | locked: 已核定封存歸檔
export type ReviewStatus = 'pending' | 'approved' | 'rejected';
export type ItemKind = 'meeting' | 'task';
export type VehicleStatus = 'none' | 'pending' | 'plate_tbd' | 'confirmed';

/** ⭐ 常用行程範本（一鍵帶入統一欄位） */
export interface SavedItemTemplate {
  id: string;
  name: string;
  item: Partial<ScheduleItem>;
  createdAt: number;
}

// 主燈號四選一（高辨識度）：🔴重要演訓 | 📌上級會議 | 📋一般勤務 | 🔰軍械安管
// 進階/相容圖示：🍚用餐便當 | ❇️五查檢閱 | ⏰起床 | 🌙就寢 | 🟥採買專案 | ◾️傳統例行 | ▪️傳統會議
export type CategoryIcon = '🔴' | '📌' | '📋' | '🔰' | '🍚' | '❇️' | '⏰' | '🌙' | '🟥' | '◾️' | '▪️';

export interface ContactPerson {
  rankName: string;       // 例："中尉王小明"
  unit?: string;          // 例："甲單位"
  phone?: string;         // 例："0912-345-678"（網頁顯示一鍵撥號，LINE 輸出可開關是否顯示）
  rolePrefix?: string;    // 例："" | "召集人：" | "主持人：" | "安檢人員："
  isVIP?: boolean;        // 若為 true，輸出自動冠上 🌟
}

export interface PreTimeEntry {
  id: string;
  timeStr: string;        // 四碼如 "0720" 或空字串（純白話模式）
  location?: string;      // 報到地點，如 "甲棟前集合場"
  reportTo?: string;      // 找誰報到，如 "上士李大華"
  phone?: string;         // 報到聯絡人手機
  freeText: string;       // 完整描述或彈性文字，如 "依時間狀況，待專車抵達前30分就位即可"
}

export interface VehicleEntry {
  id: string;
  icon: '🚗' | '🚛';
  plate: string;          // 例："AB-1234"
  purpose: string;        // 例："彈藥車" | "人員載運" | "採買車" | "愛民打掃車" | "便當運送車"
  custodianUnit: string;  // 管理單位（例："甲單位"；LINE 只輸出單位名稱）
  custodianName?: string; // 車輛保管人級職姓名
  custodianPhone?: string;// 車輛保管人聯絡手機
  operatingUnit: string;  // 開車執行單位（若與管理單位相同可簡化顯示）
  commander: string;      // 車長級職姓名
  commanderPhone?: string;// 車長聯絡手機
  driver: string;         // 駕駛級職姓名
  driverPhone?: string;   // 駕駛聯絡手機
  note?: string;          // 彈性備註（如：附尾門／隨車細節，不綁死人員）
  assemblyPoint?: string; // 集結上車地點（選填）
  destination?: string;   // 前往地點（選填）
  vehicleType?: string;   // 車型（從「常用儲存 → 車型」下拉選取，選填）
}

export interface VehicleGroup {
  id: string;
  groupTitle: string;     // 子任務車隊分組標題，例："甲地（物資運送）"，無分組則為 ""
  displayStyle: 'inline' | 'multiline'; // 單行直線分隔或三行明細排版
  vehicles: VehicleEntry[];
}

export interface GuardShiftGroup {
  id: string;
  shiftTitle: string;     // 例："彈藥庫夜哨人員" | "軍械室安全士官"
  slots: {
    period: string;       // 預設四班："22-24" | "24-02" | "02-04" | "04-06"
    person: string;       // 例："一兵陳小強"
  }[];
}

export interface ManpowerConfig {
  mode: 'quota' | 'per_unit' | 'named';
  quotaText: string;      // 例："全營官兵同仁"、"各連派遣2員公差"、"各連值星自行掌握"
  unitCounts: Record<string, number>; // 例：{ "甲單位": 5, "乙單位": 5 }
  includeVehicleCrew: boolean;        // 是否附加 "（包含車長駕駛）"
  namedByUnit: Record<string, ContactPerson[]>; // 分連點名指派清單
}

export interface ScheduleItem {
  id: string;
  date: string;           // "YYYY-MM-DD"
  reviewStatus: ReviewStatus;
  isEnabled: boolean;     // 單日顯示/輸出開關（隱藏例行事項免刪卡）
  isRoutineBase: boolean; // 是否屬於固定作息底板（供「只看變動項目」過濾器使用）
  source: 'template' | 'admin' | 'submit_page' | 'line_import' | 'inherited';
  reporter?: {
    unit: string;
    name: string;
    phone?: string;
    clientToken: string;  // 儲存在填報人手機的隨機識別碼，供鎖表前自行修改/撤回待審單
  };
  categoryIcon: CategoryIcon;
  startTime: string;      // 四碼 "0600" ~ "2359"
  endTime: string;        // 四碼 "1200" 或 ""
  isTBD: boolean;         // 時間未定暫存區標記
  sortOrder: number;      // 同為相同 startTime 時的手動微調權重
  title: string;          // 任務名稱
  routeMode: 'venue' | 'route'; // venue: 單點/多點場地 | route: 起訖行車路線（A ➡️ B ➡️ C）
  locations: string[];
  preTimes: PreTimeEntry[];
  vips: string[];         // 出席長官職稱陣列，例：["營長", "參謀長"]
  host?: ContactPerson;   // 主持人
  convenor?: ContactPerson; // 召集人／主責人
  manpower: ManpowerConfig;
  guardShifts: GuardShiftGroup[];
  vehicleGroups: VehicleGroup[];
  documents: string[];    // 📄 攜帶資料（例："會議資料"）
  tools: string[];        // 🛠️ 攜帶工具器材與負責單位（例："摺疊桌*1張(甲單位)"）
  uniforms: string[];     // 👕 服裝與配件（例："著整齊服裝"、"S腰帶"、"水壺"）
  extraNotes: { icon: string; text: string }[]; // 🖍、⚠️、🧊、💠、🔰 等律定事項
  attachmentImages: string[]; // Base64 壓縮圖或圖片網址（交管位置圖、車隊排列示意圖、安檢站配置圖）
  conflictAck?: {
    acknowledged: boolean;
    reason: string;       // 填報人強制送出撞期單時填寫的說明（如：長官先後趕場）
  };
  rawTextOverride?: string; // 終極逃生門：開啟純文字自由編輯時，直接以此欄位內容輸出但仍依 startTime 排序
  diagnosticWarnings?: string[]; // LINE 解析器標記的待確認提示

  // ===== v3 統一欄位格式（時間、地點、主持長官、承辦人、與會人員、攜帶物品、是否派車、持續時間） =====
  // 主持長官 → host.rankName；承辦人 → convenor（rankName / unit / phone）
  kind?: ItemKind;            // 'meeting' 會議 | 'task' 行程
  /** 時間尚未確定時保留使用者原本設定的時間標示（如「待定」、「待確認」、「時間待定」等） */
  customTimeLabel?: string;
  /** 開始時間已定但結束時間設為「待定」或「待確認」時保留結束時間標示 */
  customEndTimeLabel?: string;
  durationMinutes?: number;   // 持續時間（分鐘），自動推算 endTime
  attendees?: string[];       // 與會人員
  carryItems?: string[];      // 攜帶物品
  needVehicle?: boolean;      // 是否需要派車（true 時列出 vehicleGroups 車輛）
  vehicleStatus?: VehicleStatus; // 'none' 不需用車 | 'pending' 需用車・暫定 | 'plate_tbd' 車號待補 | 'confirmed' 需用車・已確認
  remark?: string;            // 📝 備註（選填、多行；輸出放在該筆末尾）
  /** 最近一次真正異動紀錄（供網頁高亮顯示異動時間與類型；未改動存檔不寫入） */
  lastChange?: ItemChangeRecord;
  /** 歷次異動歷史紀錄（重新核定清除本輪高亮後仍完整保留歷史） */
  changeHistory?: ItemChangeRecord[];
  /** 核定後刪除／改期移出時保留的【取消】標示（避免已核定項目直接消失；重新核定時歸檔清除） */
  cancelledAfterApproval?: CancelledAfterApprovalInfo;
  createdAt: number;
  updatedAt: number;
}

export interface CancelledAfterApprovalInfo {
  at: number;
  reason?: string;
  movedToDate?: string;
}

export type PostApprovalTag = 'NEW' | 'UPDATED' | 'CANCELLED';

export type ItemChangeKind = 'updated' | 'time_changed' | 'reordered' | 'moved_in' | 'cancelled';

export interface ItemChangeRecord {
  id: string;
  at: number;
  kind: ItemChangeKind;
  label: string;
  detail?: string;
}

export interface ScheduleDepartureNotice {
  id: string;
  itemId: string;
  title: string;
  timeLabel: string;
  kind: ItemKind;
  fromDate: string;
  toDate: string;
  movedAt: number;
}

export interface ApprovedItemSnapshot {
  kind: ItemKind;
  startTime: string;
  endTime: string;
  customTimeLabel?: string;
  customEndTimeLabel?: string;
  timeLabel: string;
  unconfirmedRawTime: string;
  title: string;
  routeMode: 'venue' | 'route';
  locations: string[];
  host: string;
  convenorName: string;
  convenorUnit: string;
  convenorPhone: string;
  attendees: string[];
  carryItems: string[];
  needVehicle: boolean;
  vehicleStatus?: VehicleStatus;
  vehicles: {
    plate: string;
    vehicleType: string;
    custodianUnit: string;
    commander: string;
    driver: string;
    assemblyPoint: string;
    destination: string;
    note: string;
  }[];
  remark: string;
}

export interface ApprovalRecord {
  version: number;
  approvedAt: number;
  approvedByUid: string;
  approvedByName: string;
  approvedByRole: string;
  /** 核定當下所有有效行程的內容指紋（itemId -> fingerprint） */
  itemFingerprints: Record<string, string>;
  /** 核定當下各有效行程的欄位快照（供計算「哪裡改過」及還原被刪除之【取消】項目） */
  approvedSnapshots?: Record<string, ApprovedItemSnapshot>;
  /** 核定當下的有效行程排序 ID 陣列 */
  orderedItemIds: string[];
  departureCountAtApproval: number;
  itemCount: number;
}

export interface ApprovalHistoryEntry {
  version: number;
  approvedAt: number;
  approvedByName: string;
  approvedByRole: string;
  itemCount: number;
  resolvedChangesSummary: string[];
}

export interface DailyScheduleDoc {
  date: string;           // Document ID: "YYYY-MM-DD"
  status: ScheduleStatus; // 'open' | 'locked'
  dutyRoster: {
    unitCommander: string; // 留守主管
    dutyOfficer: string;   // 值班人員
  };
  commandPostRoster: {
    commander: string;
    seniorOfficer: string;
    controller: string;
  };
  /** 留職編組全文（貼上別人整理好的訊息後自動整理；有值時 LINE 頁尾以此為準） */
  rosterText?: string;
  approvedAt?: number;
  /** 整日版本核定快照（核定當下版本；後續新增／修改／移出自動比對為「核定後有異動」） */
  approval?: ApprovalRecord;
  /** 歷次核定歷史紀錄（重新核定後保留歷史） */
  approvalHistory?: ApprovalHistoryEntry[];
  /** 原日期移出至其他日期的持久化異動提示 */
  departureNotices?: ScheduleDepartureNotice[];
  updatedAt: number;
}

export interface PersonalDictionary {
  people: ContactPerson[]; // 個人常派級職姓名＋綁定單位與電話
  vehicles: {
    plate: string;
    icon: '🚗' | '🚛';
    purpose: string;        // 選填彈性用途或車型標籤（可留空）
    custodianUnit: string;  // 管理單位（從「常用儲存 → 下拉選項」選取）
    note?: string;          // 選填彈性備註（不強制填人名）
    custodianName?: string;
    custodianPhone?: string;
    vehicleType?: string;   // 車型（常用車輛必填：單位＋車號＋車型）
  }[];
  locations: string[];
  uniforms: string[];
  materialsAndRules: string[];
  savedItems?: SavedItemTemplate[]; // ⭐ 常用行程
  camps?: string[];  // 🗂 下拉選項：營區（一行一個，預設空白）
  units?: string[];  // 🗂 下拉選項：單位（一行一個，預設空白）
  vehicleTypes?: string[]; // 🗂 下拉選項：車型（一行一個，預設空白）
  /** 👥 團體／公差（不具名人數或單位，如「各單位公差*2」；只用在與會人員，不列長官／承辦人／車長／駕駛） */
  groups?: string[];
  /** ⚡ 快選（各欄位最近用過，最多 15 個，超過自動移除最舊） */
  quick?: Partial<Record<QuickKey, string[]>>;
}

/** 快選欄位：主持長官、承辦人、與會人員（個人）、與會人員（團體／公差）、車長駕駛、地區營區、集合／前往地點、物品 */
export type QuickKey = 'host' | 'convenor' | 'attendee' | 'group' | 'crew' | 'area' | 'loc' | 'carry';

// 輔助業務型別（範本、軟積木、衝突警示、LINE 解析預覽、系統設定）
export interface ScenarioSnippet {
  id: string;
  name: string;
  description: string;
  icon: CategoryIcon;
  isCustom?: boolean;
  template: Partial<ScheduleItem>;
  createdAt: number;
}

export type ConflictType =
  | 'vip_overlap'
  | 'venue_overlap'
  | 'vehicle_overlap'
  | 'person_overlap'
  | 'travel_buffer'
  | 'sanity_missing_crew'
  | 'sanity_pretime_late'
  | 'sanity_lunch_box';

export interface ConflictIssue {
  id: string;
  severity: 'error' | 'warning' | 'info';
  type: ConflictType;
  title: string;
  detail: string;
  targetItemId?: string;
  conflictingItemId?: string;
  conflictingTitle?: string;
  timeRange?: string;
  resourceName?: string;
  coordinationMessage?: string;
  quickFixType?: 'add_lunch_box';
}

export interface TypoSuggestion {
  id: string;
  rank: string;
  variantA: string; // 例："中士林小華"
  variantB: string; // 例："中士林小樺"
  countA: number;
  countB: number;
}

export interface EarlyTimeSuggestion {
  id: string;
  itemTempId: string;
  itemTitle: string;
  itemStartTime: string;
  detectedTime: string;
  rawLine: string;
  applied?: boolean;
}

export interface ParsedLineSchedule {
  detectedDate?: string;
  detectedStatus?: ScheduleStatus;
  dutyRoster?: Partial<DailyScheduleDoc['dutyRoster']>;
  commandPostRoster?: Partial<DailyScheduleDoc['commandPostRoster']>;
  items: ScheduleItem[];
  typoSuggestions: TypoSuggestion[];
  earlyTimeSuggestions: EarlyTimeSuggestion[];
}

export interface AppSettingsConfig {
  pinCode: string;
  defaultCamp: string;
  updatedAt: number;
}

export interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}
