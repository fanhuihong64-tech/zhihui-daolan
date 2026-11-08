import type { SpeechSynthesizer, SpeechTranslateProviderOption } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import {
  CompositeSpeechTranslate,
  SpeechTranslateError,
} from '../src/modules/translate/composite.js'
import {
  MATCH_THRESHOLD,
  normalizeUtterance,
  rankPhrases,
  similarity,
} from '../src/modules/translate/match.js'
import {
  missingFields,
  PRODUCTION_SPEECH_TRANSLATE_PROVIDERS,
} from '../src/modules/translate/registry.js'
import { encodeText, FakeRecognizer, FakeTranslator } from './fake-speech-translate.js'

/** 短语是平台预置的中性问答（与 presets.ts 同样的写法），不是景区业务数据 */
const candidates = [
  {
    phraseId: 'p1',
    intent: 'toilet',
    categoryId: 'c1',
    texts: [
      { lang: 'zh-Hans', text: '请问洗手间在哪里？' },
      { lang: 'en', text: 'Where is the restroom?' },
    ],
  },
  {
    phraseId: 'p2',
    intent: 'exit',
    categoryId: 'c1',
    texts: [
      { lang: 'zh-Hans', text: '请问出口在哪里？' },
      { lang: 'en', text: 'Where is the exit?' },
    ],
  },
  {
    phraseId: 'p3',
    intent: 'first_aid',
    categoryId: 'c2',
    texts: [
      { lang: 'zh-Hans', text: '有人需要急救，请帮忙！' },
      { lang: 'en', text: 'Someone needs first aid, please help!' },
    ],
  },
]

describe('短语匹配（无模型降级）', () => {
  it('归一化：全角半角、大小写、标点与空白都不影响', () => {
    expect(normalizeUtterance('Where is the Restroom？ ')).toBe('whereistherestroom')
    expect(normalizeUtterance('请问 洗手间，在哪里?')).toBe('请问洗手间在哪里')
  })

  it('完全相同得 1；相近与包含得分在阈值以上但不到 1；无关的接近 0', () => {
    expect(similarity('请问洗手间在哪里', '请问洗手间在哪里')).toBe(1)
    const near = similarity('洗手间在哪里', '请问洗手间在哪里')
    expect(near).toBeGreaterThanOrEqual(MATCH_THRESHOLD)
    expect(near).toBeLessThan(1)
    expect(similarity('测试文本：乙', '请问洗手间在哪里')).toBeLessThan(0.2)
    expect(similarity('', 'x')).toBe(0)
  })

  it('按说话方语种比，分数从高到低、每条短语一次；意图键本身也认', () => {
    const r = rankPhrases(candidates, '洗手间在哪', 'zh-Hans')
    expect(r[0]?.candidate.intent).toBe('toilet')
    expect(r[0]?.lang).toBe('zh-Hans')
    expect(new Set(r.map((h) => h.candidate.phraseId)).size).toBe(r.length)
    expect(rankPhrases(candidates, 'where is the exit', 'en')[0]).toMatchObject({
      score: 1,
      candidate: { intent: 'exit' },
    })
    expect(rankPhrases(candidates, 'First Aid', 'en')[0]).toMatchObject({
      score: 1,
      candidate: { intent: 'first_aid' },
    })
    expect(rankPhrases(candidates, '？！', 'zh-Hans')).toEqual([])
  })

  it('所有短语都没有说话方语种时退到比全部语种', () => {
    expect(rankPhrases(candidates, 'Where is the restroom', 'ja')[0]?.candidate.intent).toBe(
      'toilet',
    )
  })
})

class EchoSynth implements SpeechSynthesizer {
  readonly id = 'echo'
  fail = false
  capabilities() {
    return { langs: ['zh-Hans', 'en', 'ja'], source: 'pipeline' as const }
  }
  async synthesize(req: { text: string }) {
    if (this.fail) throw new Error('测试用合成失败')
    return {
      audio: new TextEncoder().encode(req.text),
      mime: 'audio/mpeg' as const,
      durationMs: 100,
    }
  }
}

describe('CompositeSpeechTranslate（识别 + 翻译 + 合成）', () => {
  const make = (opts: { recognizer?: boolean; timeoutMs?: number } = {}) => {
    const translator = new FakeTranslator(['zh-Hans', 'en', 'ja'], {
      'zh-Hans>en:测试文本：甲': 'Test text: A',
    })
    const synth = new EchoSynth()
    const provider = new CompositeSpeechTranslate({
      recognizer: opts.recognizer === false ? null : new FakeRecognizer(['zh-Hans', 'en']),
      translator,
      synthesizer: synth,
      timeoutMs: opts.timeoutMs,
    })
    return { provider, translator, synth }
  }

  it('能力声明由三个零件合成；id 写明组成', () => {
    const { provider } = make()
    expect(provider.id).toBe('composite:fake-asr+fake-mt+echo')
    expect(provider.capabilities()).toEqual({
      recognize: { langs: ['zh-Hans', 'en'], autoDetect: false, streaming: false },
      translate: { langs: ['zh-Hans', 'en', 'ja'], glossary: false },
      synthesize: { langs: ['zh-Hans', 'en', 'ja'], source: 'pipeline' },
    })
    expect(make({ recognizer: false }).provider.capabilities().recognize).toBeNull()
  })

  it('supports：文字轮看翻译语种；音频轮还要能识别说话方语种', () => {
    const { provider } = make()
    expect(provider.supports('text', ['ja'], 'en')).toBe(true)
    expect(provider.supports('text', ['zh-Hans'], 'ko')).toBe(false)
    expect(provider.supports('audio', ['zh-Hans'], 'en')).toBe(true)
    expect(provider.supports('audio', ['ja'], 'en')).toBe(false)
    expect(make({ recognizer: false }).provider.supports('audio', ['zh-Hans'], 'en')).toBe(false)
  })

  it('文字轮：跳过识别，翻译后朗读，记各段耗时', async () => {
    const { provider } = make()
    const r = await provider.turn({ text: ' 测试文本：甲 ', from: ['zh-Hans'], to: 'en' })
    expect(r.source).toEqual({ text: '测试文本：甲', lang: 'zh-Hans', confidence: null })
    expect(r.translation).toEqual({ text: 'Test text: A', lang: 'en' })
    expect(new TextDecoder().decode(r.audio?.audio)).toBe('Test text: A')
    expect(r.timings.recognizeMs).toBeNull()
    expect(r.timings.translateMs).toBeGreaterThanOrEqual(0)
    expect(r.timings.synthesizeMs).toBeGreaterThanOrEqual(0)
    expect(r.warnings).toEqual([])
  })

  it('音频轮：识别 → 翻译 → 朗读；speak = false 时不合成', async () => {
    const { provider } = make()
    const r = await provider.turn({
      audio: encodeText('测试文本：甲'),
      from: ['zh-Hans'],
      to: 'en',
      speak: false,
    })
    expect(r.source).toMatchObject({ text: '测试文本：甲', lang: 'zh-Hans', confidence: 0.9 })
    expect(r.translation.text).toBe('Test text: A')
    expect(r.audio).toBeNull()
    expect(r.timings.synthesizeMs).toBeNull()
    expect(r.timings.recognizeMs).toBeGreaterThanOrEqual(0)
  })

  it('合成失败不让整轮失败：译文照常，audio 为空并记 warning', async () => {
    const { provider, synth } = make()
    synth.fail = true
    const r = await provider.turn({ text: '测试文本：甲', from: ['zh-Hans'], to: 'en' })
    expect(r.translation.text).toBe('Test text: A')
    expect(r.audio).toBeNull()
    expect(r.warnings).toEqual(['synthesize_failed'])
  })

  it('同语种直接原样返回，不调翻译', async () => {
    const { provider, translator } = make()
    expect(
      await provider.translate({ text: '测试文本：丁', from: 'zh-Hans', to: 'zh-Hans' }),
    ).toEqual({
      text: '测试文本：丁',
    })
    expect(translator.calls).toBe(0)
  })

  it('错误统一成 SpeechTranslateError：不支持、超时、提供方报错、没说话', async () => {
    const { provider, translator } = make({ timeoutMs: 50 })
    await expect(
      provider.translate({ text: 'x', from: 'zh-Hans', to: 'ko' }),
    ).rejects.toMatchObject({ key: 'ST_UNSUPPORTED' })
    await expect(
      make({ recognizer: false }).provider.recognize({
        pcm16k: encodeText('x'),
        langs: ['zh-Hans'],
      }),
    ).rejects.toMatchObject({ key: 'ST_UNSUPPORTED' })
    translator.delayMs = 500
    await expect(
      provider.turn({ text: '测试文本：甲', from: ['zh-Hans'], to: 'en' }),
    ).rejects.toMatchObject({ key: 'ST_TIMEOUT' })
    translator.delayMs = 0
    translator.fail = 'ST_QUOTA_EXCEEDED'
    const err = await provider
      .turn({ text: '测试文本：甲', from: ['zh-Hans'], to: 'en' })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SpeechTranslateError)
    expect(err).toMatchObject({ key: 'ST_QUOTA_EXCEEDED' })
    await expect(
      provider.turn({ audio: new Int16Array(0), from: ['zh-Hans'], to: 'en' }),
    ).rejects.toMatchObject({ key: 'ST_NO_SPEECH' })
  })
})

describe('提供方登记表', () => {
  it('生产登记表为空：不接付费或要实名的服务，假提供方只在测试里注入', () => {
    expect(PRODUCTION_SPEECH_TRANSLATE_PROVIDERS).toEqual([])
  })

  it('missingFields：必填缺失、地址格式不对、密钥缺失都列出', () => {
    const option = {
      fields: [
        { key: 'endpoint', label: '', kind: 'url', required: true, placeholder: null, hint: null },
        { key: 'model', label: '', kind: 'text', required: false, placeholder: null, hint: null },
        { key: 'apiKey', label: '', kind: 'secret', required: true, placeholder: null, hint: null },
      ],
    } as unknown as SpeechTranslateProviderOption
    expect(missingFields(option, {}, false)).toEqual(['endpoint', 'apiKey'])
    expect(missingFields(option, { endpoint: 'ftp://x' }, true)).toEqual(['endpoint'])
    expect(missingFields(option, { endpoint: 'http://127.0.0.1:9000' }, true)).toEqual([])
  })
})
