/**
 * 内容包 v1.3 常用短语库：测试向量 vectors/phrases-v13.json（与 android/core/src/test/resources/phrases-v13.json
 * 同一份字节，Kotlin 侧 PhrasebookTest 读那份）。Node 端走 @zhijing/pack 的 pickText / pickPhraseAudio / languageChain。
 */
import { readFileSync } from 'node:fs'
import { packagePhrasebookSchema } from '@zhijing/contract'
import { type AudioTarget, languageChain, pickPhraseAudio, pickText } from '@zhijing/pack'
import { describe, expect, it } from 'vitest'

interface Expect {
  lang: string
  actualLang: string | null
  fallback: boolean | null
}
const raw = readFileSync(new URL('./vectors/phrases-v13.json', import.meta.url))
const vec = JSON.parse(raw.toString('utf8')) as {
  manifest: Parameters<typeof languageChain>[0]
  phrasebook: unknown
  chains: Array<{ lang: string; chain: string[] }>
  texts: Array<Expect & { phraseId: string; text: string | null }>
  audio: Array<Expect & { phraseId: string; target: AudioTarget; file: string | null }>
  categoryNames: Array<Expect & { key: string; text: string | null }>
}
const book = packagePhrasebookSchema.parse(vec.phrasebook)
const phrase = (id: string) => {
  const p = book.phrases.find((x) => x.id === id)
  if (!p) throw new Error(id)
  return p
}

describe('常用短语库测试向量（v1.3，Node ↔ Kotlin 对拍）', () => {
  it('向量里的 phrases.json 符合契约，Android 那份字节相同', () => {
    const android = readFileSync(
      new URL('../../../../android/core/src/test/resources/phrases-v13.json', import.meta.url),
    )
    expect(android.equals(raw)).toBe(true)
    expect(book.phrases.length).toBeGreaterThan(0)
  })

  it.each(vec.chains)('回退链 $lang', (c) => {
    expect(languageChain(vec.manifest, c.lang)).toEqual(c.chain)
  })

  it.each(vec.texts)('文字 $phraseId / $lang', (c) => {
    const got = pickText(vec.manifest, phrase(c.phraseId).texts, c.lang)
    expect(got?.text ?? null).toBe(c.text)
    expect(got?.lang ?? null).toBe(c.actualLang)
    expect(got?.fallback ?? null).toBe(c.fallback)
  })

  it.each(vec.audio)('音频 $phraseId / $lang / $target', (c) => {
    const got = pickPhraseAudio(vec.manifest, phrase(c.phraseId), c.lang, c.target)
    expect(got?.ref.file ?? null).toBe(c.file)
    expect(got?.lang ?? null).toBe(c.actualLang)
    expect(got?.fallback ?? null).toBe(c.fallback)
  })

  it.each(vec.categoryNames)('分类名 $key / $lang', (c) => {
    const cat = book.categories.find((x) => x.key === c.key)
    const got = pickText(vec.manifest, cat?.names ?? [], c.lang)
    expect(got?.text ?? null).toBe(c.text)
    expect(got?.lang ?? null).toBe(c.actualLang)
    expect(got?.fallback ?? null).toBe(c.fallback)
  })

  it('音频不跨语种：韩文有字没音频时不播日文或英文', () => {
    expect(pickText(vec.manifest, phrase('p-toilet').texts, 'ko')?.lang).toBe('ko')
    expect(pickPhraseAudio(vec.manifest, phrase('p-toilet'), 'ko')).toBeNull()
  })
})
