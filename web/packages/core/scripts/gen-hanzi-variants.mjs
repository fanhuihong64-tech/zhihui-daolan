// 由 OpenCC（opencc-js，Apache-2.0 词典）的单字对照生成「简体独有字」「繁体独有字」两张表，供本地语种识别判简繁。
// 用法：node scripts/gen-hanzi-variants.mjs（输出 src/content/hanzi-variants.ts，入库；运行时不依赖 opencc-js）
import { writeFileSync } from 'node:fs'
import * as OpenCC from 'opencc-js'

const s2t = OpenCC.Converter({ from: 'cn', to: 'tw' })
const t2s = OpenCC.Converter({ from: 'tw', to: 'cn' })
let simplified = ''
let traditional = ''
let pairs = ''
for (let cp = 0x4e00; cp <= 0x9fff; cp++) {
  const c = String.fromCodePoint(cp)
  const toT = s2t(c)
  const toS = t2s(c)
  if (toT !== c && toS === c) simplified += c
  else if (toS !== c && toT === c) {
    traditional += c
    if ([...toS].length === 1) pairs += c + toS
  }
}
const out = `// 自动生成（scripts/gen-hanzi-variants.mjs，来源 OpenCC 单字对照，Apache-2.0），不要手改。
/** 简体独有字（转繁体会变、转简体不变） */
export const SIMPLIFIED_ONLY = ${JSON.stringify(simplified)}
/** 繁体独有字（转简体会变、转繁体不变） */
export const TRADITIONAL_ONLY = ${JSON.stringify(traditional)}
/** 繁 → 简单字对照，两两成对（点位匹配做简繁折叠用） */
export const TRAD_TO_SIMP_PAIRS = ${JSON.stringify(pairs)}
`
writeFileSync(new URL('../src/content/hanzi-variants.ts', import.meta.url), out)
console.log(simplified.length, traditional.length)
