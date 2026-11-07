/**
 * 语音合成（多语言与语音 §4）：提供方接口、Azure Speech（REST）、SSML 构造与读音词典、去重哈希、
 * ffmpeg 后处理（EBU R128 两遍响度归一到 −16 LUFS，转 Ogg Opus + MP3，测时长与波形峰值）。
 *
 * Azure REST 请求格式依据微软官方文档（2026-11-08 查阅）：
 * - 合成：POST https://{region}.tts.speech.microsoft.com/cognitiveservices/v1
 *   请求头 Ocp-Apim-Subscription-Key、Content-Type: application/ssml+xml、X-Microsoft-OutputFormat、User-Agent
 *   https://learn.microsoft.com/azure/ai-services/speech-service/rest-text-to-speech
 * - 音色列表：GET https://{region}.tts.speech.microsoft.com/cognitiveservices/voices/list
 * - Azure 中国（世纪互联）：https://{region}.tts.speech.azure.cn/cognitiveservices/v1
 *   https://docs.azure.cn/zh-cn/ai-services/speech-service/regions
 * 不实现 Edge 在线朗读（非官方接口）：只在提供方状态里留实验开关位，默认关闭。
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LANGUAGE_INFO, normalizeContent } from '@zhijing/core'

export type TtsErrorKey =
  | 'TTS_AUTH_FAILED'
  | 'TTS_QUOTA_EXCEEDED'
  | 'TTS_RATE_LIMITED'
  | 'TTS_BAD_SSML'
  | 'TTS_PROVIDER_DOWN'

/** 提供方错误：key 进错误目录；retryable 决定队列是否退避重试 */
export class TtsError extends Error {
  constructor(
    readonly key: TtsErrorKey,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message)
  }
  get retryable() {
    return this.key === 'TTS_RATE_LIMITED' || this.key === 'TTS_PROVIDER_DOWN'
  }
}

export interface VoiceInfo {
  name: string
  locale: string
  displayName: string
  gender: 'female' | 'male' | 'neutral' | null
}

export interface TtsProvider {
  readonly id: string
  capabilities(): { formats: ('pcm' | 'opus' | 'mp3')[]; maxCharsPerRequest: number; ssml: 'full' }
  listVoices(locale?: string): Promise<VoiceInfo[]>
  /** 返回 16 bit 单声道 WAV（后处理统一转码，所以只要 PCM） */
  synthesize(req: {
    ssml: string
    signal?: AbortSignal
  }): Promise<{ audio: Uint8Array; billedChars: number }>
}

/** 计费字符估算：SSML 里的可读文本（去掉标签，实体按一个字计） */
export function billedChars(ssml: string): number {
  const text = ssml
    .replace(/<sub alias="([^"]*)">[^<]*<\/sub>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|apos);/g, '_')
  return [...text.replace(/\s+/g, ' ').trim()].length
}

export interface AzureConfig {
  cloud: 'global' | 'china'
  region: string
  key: string
  endpoint?: string | null
}

export function azureEndpoint(config: Pick<AzureConfig, 'cloud' | 'region' | 'endpoint'>) {
  if (config.endpoint) return config.endpoint.replace(/\/$/, '')
  const host =
    config.cloud === 'china'
      ? `${config.region}.tts.speech.azure.cn`
      : `${config.region}.tts.speech.microsoft.com`
  return `https://${host}`
}

/** Azure Speech（官方 REST）。fetch 可注入，单测用它模拟 HTTP 层（不模拟业务数据） */
export class AzureSpeechProvider implements TtsProvider {
  readonly id = 'azure-speech'
  readonly #config: AzureConfig
  readonly #fetch: typeof fetch

  constructor(config: AzureConfig, fetchImpl: typeof fetch = fetch) {
    this.#config = config
    this.#fetch = fetchImpl
  }

  capabilities() {
    // 单次请求的文本上限以官方配额文档为准；按句切分时取保守值（初始值）
    return {
      formats: ['pcm' as const, 'opus' as const, 'mp3' as const],
      maxCharsPerRequest: 3000,
      ssml: 'full' as const,
    }
  }

  #headers(extra: Record<string, string> = {}) {
    return { 'Ocp-Apim-Subscription-Key': this.#config.key, 'User-Agent': 'zhijing-tts', ...extra }
  }

  #fail(status: number, retryAfter: string | null): never {
    // 官方状态码表：401 密钥或区域不对；429 超出配额或速率；400 参数 / SSML 不合法；502 / 503 服务端问题。
    // 403 按额度用尽处理（F0 免费层超额时的拒绝），批次暂停而不是失败
    if (status === 401) throw new TtsError('TTS_AUTH_FAILED', `HTTP ${status}`)
    if (status === 403) throw new TtsError('TTS_QUOTA_EXCEEDED', `HTTP ${status}`)
    if (status === 429) {
      const seconds = Number(retryAfter)
      throw new TtsError(
        'TTS_RATE_LIMITED',
        'HTTP 429',
        Number.isFinite(seconds) ? seconds : undefined,
      )
    }
    if (status === 400 || status === 415) throw new TtsError('TTS_BAD_SSML', 'HTTP 400')
    throw new TtsError('TTS_PROVIDER_DOWN', `HTTP ${status}`)
  }

  async listVoices(locale?: string): Promise<VoiceInfo[]> {
    const res = await this.#fetch(`${azureEndpoint(this.#config)}/cognitiveservices/voices/list`, {
      headers: this.#headers(),
    })
    if (!res.ok) this.#fail(res.status, res.headers.get('retry-after'))
    const list = (await res.json()) as {
      ShortName: string
      Locale: string
      LocalName?: string
      DisplayName?: string
      Gender?: string
    }[]
    return list
      .filter((v) => !locale || v.Locale === locale)
      .map((v) => ({
        name: v.ShortName,
        locale: v.Locale,
        displayName: v.LocalName || v.DisplayName || v.ShortName,
        gender:
          v.Gender === 'Female'
            ? 'female'
            : v.Gender === 'Male'
              ? 'male'
              : v.Gender
                ? 'neutral'
                : null,
      }))
  }

  async synthesize(req: { ssml: string; signal?: AbortSignal }) {
    let res: Response
    try {
      res = await this.#fetch(`${azureEndpoint(this.#config)}/cognitiveservices/v1`, {
        method: 'POST',
        headers: this.#headers({
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'riff-48khz-16bit-mono-pcm',
        }),
        body: req.ssml,
        ...(req.signal ? { signal: req.signal } : {}),
      })
    } catch (error) {
      throw new TtsError('TTS_PROVIDER_DOWN', (error as Error).message)
    }
    if (!res.ok) this.#fail(res.status, res.headers.get('retry-after'))
    return { audio: new Uint8Array(await res.arrayBuffer()), billedChars: billedChars(req.ssml) }
  }
}

/** 各语种默认音色（Azure 神经网络预置音色名，见官方语言与音色支持列表；可在项目语种里改） */
export const DEFAULT_VOICES: Record<string, string> = {
  'zh-CN': 'zh-CN-XiaoxiaoNeural',
  'zh-TW': 'zh-TW-HsiaoChenNeural',
  'en-US': 'en-US-JennyNeural',
  'ja-JP': 'ja-JP-NanamiNeural',
  'ko-KR': 'ko-KR-SunHiNeural',
  'fr-FR': 'fr-FR-DeniseNeural',
  'de-DE': 'de-DE-KatjaNeural',
  'es-ES': 'es-ES-ElviraNeural',
}

export interface VoiceSettings {
  voice: string
  voiceLocale: string
  rate: number
  pitch: number
}

export function voiceSettingsFor(lang: {
  lang: string
  voice: string | null
  voiceLocale: string | null
  rate: number
  pitch: number
}): VoiceSettings {
  const locale = lang.voiceLocale ?? LANGUAGE_INFO[lang.lang]?.voiceLocale ?? lang.lang
  return {
    voiceLocale: locale,
    voice: lang.voice ?? DEFAULT_VOICES[locale] ?? `${locale}-Neural`,
    rate: lang.rate,
    pitch: lang.pitch,
  }
}

export interface LexiconItem {
  grapheme: string
  kind: 'alias' | 'phoneme'
  value: string
  alphabet: string | null
}

const xml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

/** 停顿（初始值，项目可调） */
export const PAUSE = { sentenceMs: 300, paragraphMs: 600 }

/**
 * 构造 SSML：段落之间 600 ms、句末 300 ms；「[停顿 1 秒]」「[pause 2s]」转 break；读音词典只替换本条稿子里出现的词，
 * 命中的词条集合算进 lexiconHash（改一个词条，只有含这个词的稿子会过期）。
 */
export function buildSsml(script: string, voice: VoiceSettings, lexicon: readonly LexiconItem[]) {
  const text = normalizeContent(script)
  const hits = lexicon
    .filter((e) => e.grapheme && text.includes(e.grapheme))
    .sort((a, b) => b.grapheme.length - a.grapheme.length || a.grapheme.localeCompare(b.grapheme))
  const lexiconHash = sha256Hex(
    JSON.stringify(hits.map((h) => [h.grapheme, h.kind, h.value, h.alphabet])),
  )
  const renderSentence = (sentence: string) => {
    // 先切出词典命中位置，再逐段转义
    let parts: (string | LexiconItem)[] = [sentence]
    for (const hit of hits) {
      parts = parts.flatMap((p) =>
        typeof p !== 'string'
          ? [p]
          : p.split(hit.grapheme).flatMap((seg, i) => (i === 0 ? [seg] : [hit, seg])),
      )
    }
    return parts
      .map((p) => {
        if (typeof p === 'string') {
          return xml(p).replace(
            /\[(?:停顿|pause)\s*(\d+(?:\.\d+)?)\s*(秒|s|ms)?\]/giu,
            (_m, n: string, unit?: string) =>
              `<break time="${unit === 'ms' ? Math.round(Number(n)) : Math.round(Number(n) * 1000)}ms"/>`,
          )
        }
        return p.kind === 'phoneme'
          ? `<phoneme alphabet="${xml(p.alphabet ?? 'ipa')}" ph="${xml(p.value)}">${xml(p.grapheme)}</phoneme>`
          : `<sub alias="${xml(p.value)}">${xml(p.grapheme)}</sub>`
      })
      .join('')
  }
  const paragraphs = text
    .split(/\n\s*\n|\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) =>
      (p.match(/[^。！？!?.]+[。！？!?.]*|[。！？!?.]+/gu) ?? [p])
        .map((s) => s.trim())
        .filter(Boolean)
        .map(renderSentence)
        .join(`<break time="${PAUSE.sentenceMs}ms"/>`),
    )
  const pitch = voice.pitch === 0 ? '+0st' : `${voice.pitch > 0 ? '+' : ''}${voice.pitch}st`
  const ssml =
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${xml(voice.voiceLocale)}">` +
    `<voice name="${xml(voice.voice)}"><prosody rate="${voice.rate.toFixed(2)}" pitch="${pitch}">` +
    paragraphs.join(`<break time="${PAUSE.paragraphMs}ms"/>`) +
    '</prosody></voice></speak>'
  return { ssml, lexiconHash, ssmlHash: sha256Hex(ssml) }
}

/** 后处理参数版本：改了响度目标、码率、补静音时 +1，所有音频的去重键随之变化 */
export const POSTPROCESS_VERSION = 'pp1'

export function synthHash(
  provider: string,
  voice: VoiceSettings,
  ssmlHash: string,
  loudness: number,
) {
  return sha256Hex(
    JSON.stringify([
      provider,
      voice.voice,
      voice.voiceLocale,
      voice.rate,
      voice.pitch,
      null,
      ssmlHash,
      POSTPROCESS_VERSION,
      loudness,
    ]),
  )
}

export function sha256Hex(value: string | Uint8Array) {
  return createHash('sha256').update(value).digest('hex')
}

// ───────────────────────── ffmpeg 后处理 ─────────────────────────

function run(cmd: string, args: string[]): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let err = ''
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.on('data', (d: Buffer) => {
      err += d.toString()
      if (err.length > 200_000) err = err.slice(-100_000)
    })
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0
        ? resolve({ stdout: Buffer.concat(out), stderr: err })
        : reject(new Error(`${cmd} 退出码 ${code}：${err.slice(-500)}`)),
    )
  })
}

function loudnormJson(stderr: string): Record<string, string> {
  const start = stderr.lastIndexOf('{')
  const end = stderr.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('loudnorm 没有输出测量结果')
  return JSON.parse(stderr.slice(start, end + 1)) as Record<string, string>
}

export interface ProcessedAudio {
  opus: Uint8Array
  mp3: Uint8Array
  durationMs: number
  loudnessLufs: number
  truePeakDb: number
  peaks: number[]
}

/**
 * 修边（去首尾静音再统一补 200 ms）→ EBU R128 两遍 loudnorm 到目标响度（真峰值 ≤ −1.5 dBTP）→
 * Ogg Opus（单声道 48 kHz 40 kbps）与 MP3（单声道 64 kbps）→ ffprobe 时长、复测响度、算 200 个波形峰值。
 */
export async function postprocess(wav: Uint8Array, target = -16): Promise<ProcessedAudio> {
  const dir = await mkdtemp(join(tmpdir(), 'zj-tts-'))
  try {
    const input = join(dir, 'in.wav')
    await writeFile(input, wav)
    const trim =
      'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05,areverse,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05,areverse,adelay=200|200,apad=pad_dur=0.2'
    const first = await run('ffmpeg', [
      '-hide_banner',
      '-nostats',
      '-i',
      input,
      '-af',
      `${trim},loudnorm=I=${target}:TP=-1.5:LRA=11:print_format=json`,
      '-f',
      'null',
      '-',
    ])
    const m = loudnormJson(first.stderr)
    const second =
      `${trim},loudnorm=I=${target}:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}` +
      `:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true:print_format=json`
    const norm = join(dir, 'norm.wav')
    const pass2 = await run('ffmpeg', [
      '-hide_banner',
      '-nostats',
      '-y',
      '-i',
      input,
      '-af',
      second,
      '-ar',
      '48000',
      '-ac',
      '1',
      norm,
    ])
    const measured = loudnormJson(pass2.stderr)
    const opus = join(dir, 'out.opus')
    const mp3 = join(dir, 'out.mp3')
    await run('ffmpeg', [
      '-hide_banner',
      '-y',
      '-i',
      norm,
      '-c:a',
      'libopus',
      '-b:a',
      '40k',
      '-ac',
      '1',
      '-ar',
      '48000',
      '-map_metadata',
      '-1',
      opus,
    ])
    await run('ffmpeg', [
      '-hide_banner',
      '-y',
      '-i',
      norm,
      '-c:a',
      'libmp3lame',
      '-b:a',
      '64k',
      '-ac',
      '1',
      '-map_metadata',
      '-1',
      '-id3v2_version',
      '0',
      mp3,
    ])
    const probe = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      opus,
    ])
    const pcm = await run('ffmpeg', [
      '-hide_banner',
      '-i',
      norm,
      '-ac',
      '1',
      '-ar',
      '8000',
      '-f',
      's16le',
      '-',
    ])
    const samples = new Int16Array(
      pcm.stdout.buffer,
      pcm.stdout.byteOffset,
      Math.floor(pcm.stdout.byteLength / 2),
    )
    const buckets = 200
    const per = Math.max(1, Math.floor(samples.length / buckets))
    const peaks: number[] = []
    for (let i = 0; i < buckets && i * per < samples.length; i++) {
      let peak = 0
      for (let j = i * per; j < Math.min(samples.length, (i + 1) * per); j++)
        peak = Math.max(peak, Math.abs(samples[j] as number))
      peaks.push(Math.round((peak / 32768) * 1000) / 1000)
    }
    return {
      opus: new Uint8Array(await readFile(opus)),
      mp3: new Uint8Array(await readFile(mp3)),
      durationMs: Math.round(Number(probe.stdout.toString().trim()) * 1000),
      loudnessLufs: Number(measured.output_i),
      truePeakDb: Number(measured.output_tp),
      peaks,
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
