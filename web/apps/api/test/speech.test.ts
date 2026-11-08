import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  AzureSpeechProvider,
  azureEndpoint,
  billedChars,
  buildSsml,
  EdgeProvider,
  postprocess,
  ssmlToEdgeRequest,
  synthHash,
  TtsError,
} from '../src/modules/content/speech.js'
import { type FakeTtsEdge, startFakeTtsEdge } from './fake-tts-edge.js'

/**
 * Azure Speech REST 适配器：按微软官方文档的请求格式校验（只模拟 HTTP 层，不模拟业务数据）。
 * https://learn.microsoft.com/azure/ai-services/speech-service/rest-text-to-speech （2026-11-08 查阅）
 */
function recorder(responses: Response[]) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return responses.shift() ?? new Response('', { status: 500 })
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

const voice = { voice: 'ja-JP-NanamiNeural', voiceLocale: 'ja-JP', rate: 1, pitch: 0 }

describe('Azure Speech 适配器', () => {
  it('合成请求：区域终结点、订阅密钥头、SSML 内容类型、48 kHz PCM 输出格式、User-Agent', async () => {
    const wav = new Uint8Array([82, 73, 70, 70])
    const { calls, fetchImpl } = recorder([
      new Response(wav, { status: 200, headers: { 'content-type': 'audio/x-wav' } }),
    ])
    const azure = new AzureSpeechProvider(
      { cloud: 'global', region: 'eastasia', key: 'test-key' },
      fetchImpl,
    )
    const { ssml } = buildSsml('テスト用の文章です。', voice, [])
    const out = await azure.synthesize({ ssml })
    expect(calls[0]?.url).toBe('https://eastasia.tts.speech.microsoft.com/cognitiveservices/v1')
    expect(calls[0]?.init.method).toBe('POST')
    expect(calls[0]?.init.headers).toMatchObject({
      'Ocp-Apim-Subscription-Key': 'test-key',
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'riff-48khz-16bit-mono-pcm',
      'User-Agent': 'zhijing-tts',
    })
    expect(calls[0]?.init.body).toBe(ssml)
    expect(out.audio).toEqual(wav)
    expect(out.billedChars).toBe(billedChars(ssml))
  })

  it('Azure 中国（世纪互联）终结点与自定义终结点', () => {
    expect(azureEndpoint({ cloud: 'china', region: 'chinaeast2' })).toBe(
      'https://chinaeast2.tts.speech.azure.cn',
    )
    expect(
      azureEndpoint({ cloud: 'global', region: 'eastasia', endpoint: 'https://x.example/' }),
    ).toBe('https://x.example')
  })

  it.each([
    [401, 'TTS_AUTH_FAILED', false],
    [403, 'TTS_QUOTA_EXCEEDED', false],
    [400, 'TTS_BAD_SSML', false],
    [429, 'TTS_RATE_LIMITED', true],
    [502, 'TTS_PROVIDER_DOWN', true],
    [503, 'TTS_PROVIDER_DOWN', true],
  ])('HTTP %i → %s（可重试：%s）', async (status, key, retryable) => {
    const { fetchImpl } = recorder([new Response('', { status, headers: { 'retry-after': '7' } })])
    const azure = new AzureSpeechProvider(
      { cloud: 'global', region: 'eastasia', key: 'k' },
      fetchImpl,
    )
    const error = await azure.synthesize({ ssml: '<speak/>' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(TtsError)
    expect((error as TtsError).key).toBe(key)
    expect((error as TtsError).retryable).toBe(retryable)
    if (status === 429) expect((error as TtsError).retryAfterSeconds).toBe(7)
  })

  it('音色列表：按区域筛选、取本地名称与性别', async () => {
    const body = JSON.stringify([
      {
        ShortName: 'ja-JP-NanamiNeural',
        Locale: 'ja-JP',
        LocalName: '七海',
        DisplayName: 'Nanami',
        Gender: 'Female',
      },
      { ShortName: 'en-US-JennyNeural', Locale: 'en-US', LocalName: 'Jenny', Gender: 'Female' },
    ])
    const { calls, fetchImpl } = recorder([new Response(body, { status: 200 })])
    const azure = new AzureSpeechProvider(
      { cloud: 'global', region: 'japaneast', key: 'k' },
      fetchImpl,
    )
    const voices = await azure.listVoices('ja-JP')
    expect(calls[0]?.url).toBe(
      'https://japaneast.tts.speech.microsoft.com/cognitiveservices/voices/list',
    )
    expect(voices).toEqual([
      { name: 'ja-JP-NanamiNeural', locale: 'ja-JP', displayName: '七海', gender: 'female' },
    ])
  })
})

describe('SSML 与去重键', () => {
  it('转义、句末与段落停顿、停顿标记、读音词典只替换出现的词', () => {
    const { ssml, lexiconHash } = buildSsml(
      'A & B 走进<北门>。\n\n[停顿 1 秒]再往前走。',
      { voice: 'zh-CN-XiaoxiaoNeural', voiceLocale: 'zh-CN', rate: 0.9, pitch: 0 },
      [
        { grapheme: '北门', kind: 'alias', value: '北 门', alphabet: null },
        { grapheme: '南门', kind: 'alias', value: '南 门', alphabet: null },
      ],
    )
    expect(ssml).toContain('A &amp; B 走进&lt;<sub alias="北 门">北门</sub>&gt;。')
    expect(ssml).toContain('<break time="600ms"/>')
    expect(ssml).toContain('<break time="1000ms"/>')
    expect(ssml).toContain('<prosody rate="0.90" pitch="+0st">')
    expect(ssml).not.toContain('南门')
    const without = buildSsml('A & B 走进<北门>。', voice, [
      { grapheme: '南门', kind: 'alias', value: '南 门', alphabet: null },
    ])
    const none = buildSsml('A & B 走进<北门>。', voice, [])
    expect(without.lexiconHash).toBe(none.lexiconHash)
    expect(lexiconHash).not.toBe(none.lexiconHash)
  })

  it('去重键随音色、语速、稿子变化，同样参数稳定', () => {
    const a = buildSsml('テスト用の文章です。', voice, [])
    const b = buildSsml('テスト用の文章です。', { ...voice, rate: 1.1 }, [])
    expect(synthHash('azure-speech', voice, a.ssmlHash, -16)).toBe(
      synthHash('azure-speech', voice, a.ssmlHash, -16),
    )
    expect(synthHash('azure-speech', voice, a.ssmlHash, -16)).not.toBe(
      synthHash('azure-speech', { ...voice, rate: 1.1 }, b.ssmlHash, -16),
    )
  })
})

/** Edge 朗读适配器：对着本地假边车（与 web/services/tts-edge 同样的接口）跑真实 HTTP */
describe('Edge 朗读适配器（假边车）', () => {
  let edge: FakeTtsEdge
  beforeAll(async () => {
    edge = await startFakeTtsEdge()
  })
  afterAll(async () => {
    await edge.close()
  })

  it('SSML 降成边车参数：声音、语速百分比、音高 Hz、sub 别名照读、停顿变换行、实体还原', () => {
    const { ssml } = buildSsml(
      '欢迎来到韶山 & 北门。\n\n[停顿 1 秒]请沿步道前行。',
      { voice: 'zh-CN-XiaoxiaoNeural', voiceLocale: 'zh-CN', rate: 0.9, pitch: 2 },
      [{ grapheme: '北门', kind: 'alias', value: '北 门', alphabet: null }],
    )
    expect(ssmlToEdgeRequest(ssml)).toEqual({
      voice: 'zh-CN-XiaoxiaoNeural',
      text: '欢迎来到韶山 & 北 门。\n请沿步道前行。',
      rate: '-10%',
      pitch: '+24Hz',
    })
    const neutral = buildSsml('Hello.', { ...voice, voice: 'en-US-JennyNeural', rate: 1.25 }, [])
    expect(ssmlToEdgeRequest(neutral.ssml)).toMatchObject({ rate: '+25%', pitch: '+0Hz' })
  })

  it('合成：POST /synthesize 发 JSON，拿回 MP3，标明容器；计费字符与 Azure 同口径', async () => {
    const provider = new EdgeProvider({ url: `${edge.url}/` })
    const { ssml } = buildSsml('欢迎来到韶山。', { ...voice, voice: 'zh-CN-XiaoxiaoNeural' }, [])
    const out = await provider.synthesize({ ssml })
    expect(provider.id).toBe('edge-readaloud')
    expect(edge.requests.at(-1)).toEqual({
      text: '欢迎来到韶山。',
      voice: 'zh-CN-XiaoxiaoNeural',
      rate: '+0%',
      pitch: '+0Hz',
      format: 'mp3',
    })
    expect(out.container).toBe('mp3')
    expect(out.audio.byteLength).toBeGreaterThan(1000)
    expect(out.billedChars).toBe(billedChars(ssml))
  })

  it('MP3 走同一条后处理：得到 Opus 与 MP3、−16 LUFS 附近、时长约 1.4 秒（含补的静音）', async () => {
    const provider = new EdgeProvider({ url: edge.url })
    const { ssml } = buildSsml('テスト用の文章です。', voice, [])
    const out = await provider.synthesize({ ssml })
    const processed = await postprocess(out.audio, -16, out.container)
    expect(processed.opus.byteLength).toBeGreaterThan(0)
    expect(processed.mp3.byteLength).toBeGreaterThan(0)
    expect(Math.abs(processed.loudnessLufs + 16)).toBeLessThanOrEqual(1)
    expect(processed.durationMs).toBeGreaterThan(1000)
  }, 30_000)

  it.each([
    [400, 'TTS_BAD_SSML', false],
    [429, 'TTS_RATE_LIMITED', true],
    [502, 'TTS_PROVIDER_DOWN', true],
    [503, 'TTS_PROVIDER_DOWN', true],
  ])('边车 HTTP %i → %s（可重试：%s）', async (status, key, retryable) => {
    edge.failNext = { status, times: 1 }
    const provider = new EdgeProvider({ url: edge.url })
    const { ssml } = buildSsml('中性测试句子。', voice, [])
    const error = await provider.synthesize({ ssml }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(TtsError)
    expect((error as TtsError).key).toBe(key)
    expect((error as TtsError).retryable).toBe(retryable)
  })

  it('边车连不上 → TTS_PROVIDER_DOWN（队列退避重试）', async () => {
    const provider = new EdgeProvider({ url: 'http://127.0.0.1:9' })
    const { ssml } = buildSsml('中性测试句子。', voice, [])
    const error = await provider.synthesize({ ssml }).catch((e: unknown) => e)
    expect((error as TtsError).key).toBe('TTS_PROVIDER_DOWN')
    await expect(provider.listVoices()).rejects.toMatchObject({ key: 'TTS_PROVIDER_DOWN' })
  })

  it('音色列表：GET /voices?locale=…', async () => {
    const provider = new EdgeProvider({ url: edge.url })
    expect(await provider.listVoices('ja-JP')).toEqual([
      { name: 'ja-JP-KeitaNeural', locale: 'ja-JP', displayName: 'Keita', gender: 'male' },
    ])
    expect((await provider.listVoices()).length).toBe(2)
  })
})
