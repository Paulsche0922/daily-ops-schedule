/**
 * 舊版內建範例的「指紋」清單（只存雜湊值，不含原始文字）。
 * 用途：常用儲存的「清除舊內建範例」按鈕，只比對並移除舊版自動複製到本機的那些範例，
 * 使用者自己新增的資料不受影響。
 */
export function hashText(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export const LEGACY_DEFAULT_HASHES = {
  "people": [
    "2d1znxae66i",
    "35j6jv0pir",
    "6g23gfkwna",
    "1k48459eyjj",
    "e3xfux7qx3"
  ],
  "plates": [
    "18r0t3c4j38",
    "bg7p4efsxy",
    "bdsg0dne00",
    "1z13nfwexbq"
  ],
  "locations": [
    "1fcrsm1mf0m",
    "169n1ri7d69",
    "i2bwjuz3js",
    "1k5is6shj0h",
    "1zdovwl457l",
    "1t77f1s1dk7",
    "1v1qdsoos8g",
    "nnecuj6798",
    "98ancuew85",
    "cbwk9vu1xp",
    "tpqxev5oxo",
    "1sx07q9me9s"
  ],
  "uniforms": [
    "1x5ge5pxhky",
    "1gx8azrng10",
    "3xsbfwuh8z",
    "137gs8y6szp",
    "1mqmed94ghs",
    "xj0w7lrtfx",
    "zrzwtdo173"
  ],
  "materials": [
    "iliwqvn2yy",
    "kxl6caxb9m",
    "rgnh3tgif3",
    "18okhah9e52",
    "csaq47vhxa"
  ],
  "savedIds": [
    "saved-default-meeting",
    "saved-default-ammo"
  ]
} as const;
