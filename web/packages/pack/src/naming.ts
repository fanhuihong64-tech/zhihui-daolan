/**
 * 点位编号与搜索词（多语言与语音「项目语种与混排拆分」§编号与搜索别名）。
 * - 编号：名称拼音首字母大写（韶山广场 → SSGC）；英文单词取首字母，数字原样保留；同空间重复时加序号（SSGC2）。
 * - 搜索词：名称、编号、拼音全拼与首字母，系统自动给，游客在终端搜这些也能找到；用户只需填俗称旧称。
 * 拼音用 pinyin-pro（MIT 许可，可商用），自带词组读音判断多音字；地名里常见的多音字另有读音表兜底。
 */
import { pinyin } from 'pinyin-pro'

/** 地名常见多音字词：pinyin-pro 按词组判断，个别地名词组不在词库里时用这里的读音 */
const PLACE_READINGS: Record<string, string> = {
  长沙: 'chang sha',
  重庆: 'chong qing',
  厦门: 'xia men',
  乐山: 'le shan',
  六安: 'lu an',
  蚌埠: 'beng bu',
  丽水: 'li shui',
  台州: 'tai zhou',
  番禺: 'pan yu',
  铅山: 'yan shan',
  长廊: 'chang lang',
  长城: 'chang cheng',
  长亭: 'chang ting',
  曲阜: 'qu fu',
  藏经: 'zang jing',
  宝藏: 'bao zang',
  会馆: 'hui guan',
  朝阳: 'chao yang',
  行宫: 'xing gong',
}

function syllables(text: string): string[] {
  const out: string[] = []
  let plain = ''
  const flush = () => {
    if (!plain) return
    out.push(
      ...pinyin(plain, { toneType: 'none', type: 'array', nonZh: 'consecutive', v: true })
        .map((s) => s.trim())
        .filter(Boolean),
    )
    plain = ''
  }
  // 读音表里的词按表里的读音，其余整段交给 pinyin-pro（它按词组判断多音字）
  for (let i = 0; i < text.length; ) {
    const word = Object.keys(PLACE_READINGS).find((w) => text.startsWith(w, i))
    if (word) {
      flush()
      out.push(...(PLACE_READINGS[word] as string).split(' '))
      i += word.length
    } else {
      plain += text[i]
      i += 1
    }
  }
  flush()
  return out
}

/** 名称 → 编号底子（不含序号）。没有字母数字可取时返回 P */
export function poiCodeBase(name: string): string {
  const letters: string[] = []
  for (const s of syllables(name.normalize('NFKC'))) {
    // 非中文部分整段保留时（Visitor Centre 2），按词拆开再取首字母
    for (const word of s.split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
      if (/^\d+$/.test(word)) letters.push(word)
      else if (/^[a-z]/i.test(word)) letters.push(word[0] as string)
    }
  }
  const code = letters.join('').toUpperCase().slice(0, 24)
  return code || 'P'
}

/** 在已占用的编号里找一个不冲突的：SSGC、SSGC2、SSGC3……（大小写不敏感） */
export function uniquePoiCode(base: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((c) => c.toUpperCase()))
  if (!used.has(base.toUpperCase())) return base
  for (let n = 2; ; n++) {
    const candidate = `${base}${n}`
    if (!used.has(candidate.toUpperCase())) return candidate
  }
}

/** 名称的拼音全拼与首字母（小写、无空格）；名称里没有汉字时返回空 */
export function pinyinKeys(name: string): { full: string; initials: string } | null {
  if (!/\p{Script=Han}/u.test(name)) return null
  const syl = syllables(name)
    .map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
  return {
    full: syl.join(''),
    initials: syl.map((s) => (/^[0-9]/.test(s) ? s : s[0])).join(''),
  }
}

/**
 * 系统自动带上的搜索词：名称（各语种）、编号、拼音全拼与首字母。去重、保持顺序。
 * 用户自己填的搜索别名另存在 aliases，不在这里。
 */
export function poiSearchTerms(input: {
  name: Record<string, string | undefined>
  code: string | null
}): string[] {
  const terms: string[] = []
  const zh = input.name.zh ?? input.name['zh-Hans'] ?? ''
  for (const value of Object.values(input.name)) if (value?.trim()) terms.push(value.trim())
  if (input.code) terms.push(input.code)
  const keys = zh ? pinyinKeys(zh) : null
  if (keys) terms.push(keys.full, keys.initials)
  return [...new Set(terms.filter(Boolean))]
}
