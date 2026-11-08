/**
 * 组合档（多语言与语音 §6.3「云端组合」）：任意识别 + 任意翻译 + TTS 串成一个 SpeechTranslateProvider。
 * TTS 段默认是 PipelineSynthesizer：复用讲解音频的语音提供方与管线（VoiceService.speak），不另配合成。
 *
 * - 每段单独限时（默认 8 秒）；超时、提供方报错都抛 SpeechTranslateError，由调用方当次降到常用短语库（§6.4）。
 * - 合成失败不让整轮失败：译文照常返回，audio = null，warnings 记一条。
 * - 只记各段耗时，不记内容（§6.5、§6.6）。
 */
import type {
  RecognizeRequest,
  RecognizeResult,
  SpeechRecognizer,
  SpeechSynthesizer,
  SpeechTranslateCapabilities,
  SpeechTranslateErrorKey,
  SpeechTranslateProvider,
  SpeechTranslateTurnRequest,
  SpeechTranslateTurnResult,
  SynthesizeRequest,
  SynthesizeResult,
  TextTranslator,
  TranslateRequest,
  TranslateResult,
} from '@zhijing/contract'
import { TtsError } from '../content/speech.js'
import type { ContentActor } from '../content/texts.pg.js'
import type { VoiceService } from '../content/voice.pg.js'

export class SpeechTranslateError extends Error {
  constructor(
    readonly key: SpeechTranslateErrorKey,
    message: string,
  ) {
    super(message)
  }
}

/** 默认每段限时（初始值，测试台实测延迟后修订，§6.5） */
export const STAGE_TIMEOUT_MS = 8_000

async function withTimeout<T>(
  ms: number,
  outer: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const timeout = AbortSignal.timeout(ms)
  const signal = outer ? AbortSignal.any([outer, timeout]) : timeout
  let fail: (() => void) | null = null
  const aborted = new Promise<never>((_, reject) => {
    fail = () =>
      reject(
        timeout.aborted
          ? new SpeechTranslateError('ST_TIMEOUT', `超过 ${ms} ms`)
          : new SpeechTranslateError('ST_PROVIDER_DOWN', '已取消'),
      )
  })
  // 先挂上空处理：比赛结束后才触发的中止不会变成未处理的拒绝
  aborted.catch(() => {})
  const onAbort = () => fail?.()
  if (signal.aborted) onAbort()
  else signal.addEventListener('abort', onAbort, { once: true })
  try {
    return await Promise.race([run(signal), aborted])
  } catch (error) {
    if (error instanceof SpeechTranslateError) throw error
    if (error instanceof TtsError)
      throw new SpeechTranslateError(
        error.key === 'TTS_AUTH_FAILED'
          ? 'ST_AUTH_FAILED'
          : error.key === 'TTS_QUOTA_EXCEEDED'
            ? 'ST_QUOTA_EXCEEDED'
            : error.key === 'TTS_RATE_LIMITED'
              ? 'ST_RATE_LIMITED'
              : 'ST_PROVIDER_DOWN',
        error.message,
      )
    throw new SpeechTranslateError('ST_PROVIDER_DOWN', (error as Error).message)
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

const elapsed = (start: number) => Math.round(performance.now() - start)

export class CompositeSpeechTranslate implements SpeechTranslateProvider {
  readonly id: string
  readonly #recognizer: SpeechRecognizer | null
  readonly #translator: TextTranslator
  readonly #synthesizer: SpeechSynthesizer | null
  readonly #timeoutMs: number

  constructor(parts: {
    recognizer: SpeechRecognizer | null
    translator: TextTranslator
    synthesizer: SpeechSynthesizer | null
    timeoutMs?: number | undefined
  }) {
    this.#recognizer = parts.recognizer
    this.#translator = parts.translator
    this.#synthesizer = parts.synthesizer
    this.#timeoutMs = parts.timeoutMs ?? STAGE_TIMEOUT_MS
    this.id = `composite:${parts.recognizer?.id ?? 'none'}+${parts.translator.id}+${parts.synthesizer?.id ?? 'none'}`
  }

  capabilities(): SpeechTranslateCapabilities {
    return {
      recognize: this.#recognizer?.capabilities() ?? null,
      translate: this.#translator.capabilities(),
      synthesize: this.#synthesizer?.capabilities() ?? null,
    }
  }

  /** 这一轮能不能走提供方：文字轮要能翻这对语种；音频轮还要能识别说话方语种 */
  supports(kind: 'text' | 'audio', from: readonly string[], to: string) {
    const t = this.#translator.capabilities().langs
    if (!t.includes(to) || !from.some((l) => t.includes(l))) return false
    if (kind === 'text') return true
    const r = this.#recognizer?.capabilities().langs ?? []
    return from.some((l) => r.includes(l))
  }

  async recognize(req: RecognizeRequest): Promise<RecognizeResult> {
    const r = this.#recognizer
    if (!r) throw new SpeechTranslateError('ST_UNSUPPORTED', '没有识别能力')
    const langs = req.langs.filter((l) => r.capabilities().langs.includes(l))
    if (!langs.length) throw new SpeechTranslateError('ST_UNSUPPORTED', '识别不支持这个语种')
    return withTimeout(this.#timeoutMs, req.signal, (signal) =>
      r.recognize({ ...req, langs, signal }),
    )
  }

  async translate(req: TranslateRequest): Promise<TranslateResult> {
    if (req.from === req.to) return { text: req.text }
    const langs = this.#translator.capabilities().langs
    if (!langs.includes(req.from) || !langs.includes(req.to))
      throw new SpeechTranslateError('ST_UNSUPPORTED', '翻译不支持这对语种')
    const glossary = this.#translator.capabilities().glossary ? req.glossary : undefined
    return withTimeout(this.#timeoutMs, req.signal, (signal) =>
      this.#translator.translate({ ...req, glossary, signal }),
    )
  }

  async synthesize(req: SynthesizeRequest): Promise<SynthesizeResult> {
    const s = this.#synthesizer
    if (!s) throw new SpeechTranslateError('ST_UNSUPPORTED', '没有可用的语音合成')
    return withTimeout(this.#timeoutMs, req.signal, (signal) => s.synthesize({ ...req, signal }))
  }

  async turn(req: SpeechTranslateTurnRequest): Promise<SpeechTranslateTurnResult> {
    const warnings: string[] = []
    let recognizeMs: number | null = null
    let source: SpeechTranslateTurnResult['source']
    const text = req.text?.trim()
    if (text) source = { text, lang: req.from[0] ?? req.to, confidence: null }
    else if (req.audio?.length) {
      const start = performance.now()
      const r = await this.recognize({ pcm16k: req.audio, langs: req.from, signal: req.signal })
      recognizeMs = elapsed(start)
      if (!r.text.trim()) throw new SpeechTranslateError('ST_NO_SPEECH', '没有识别到说话')
      source = { text: r.text.trim(), lang: r.lang, confidence: r.confidence }
    } else throw new SpeechTranslateError('ST_NO_SPEECH', '这一轮没有文字也没有音频')

    const tStart = performance.now()
    const translated = await this.translate({
      text: source.text,
      from: source.lang,
      to: req.to,
      glossary: req.glossary,
      signal: req.signal,
    })
    const translateMs = elapsed(tStart)

    let audio: SynthesizeResult | null = null
    let synthesizeMs: number | null = null
    if (req.speak !== false) {
      if (!this.#synthesizer) warnings.push('no_synthesizer')
      else {
        const sStart = performance.now()
        try {
          audio = await this.synthesize({ text: translated.text, lang: req.to, signal: req.signal })
        } catch {
          warnings.push('synthesize_failed')
        }
        synthesizeMs = elapsed(sStart)
      }
    }
    return {
      source,
      translation: { text: translated.text, lang: req.to },
      audio,
      timings: { recognizeMs, translateMs, synthesizeMs },
      warnings,
    }
  }
}

/** TTS 段：复用讲解音频的语音提供方与管线（Edge 朗读 / Azure，响度归一），只出 MP3、不落存储 */
export class PipelineSynthesizer implements SpeechSynthesizer {
  readonly id: string
  readonly #voice: VoiceService
  readonly #actor: ContentActor
  readonly #projectId: string
  readonly #langs: string[]

  constructor(deps: {
    voice: VoiceService
    actor: ContentActor
    projectId: string
    /** 项目启用的语种（项目语种设置里每种都有音色） */
    langs: string[]
    /** 语音提供方种类（edge-readaloud / azure-speech） */
    provider: string
  }) {
    this.#voice = deps.voice
    this.#actor = deps.actor
    this.#projectId = deps.projectId
    this.#langs = deps.langs
    this.id = `pipeline:${deps.provider}`
  }

  capabilities() {
    return { langs: this.#langs, source: 'pipeline' as const }
  }

  async synthesize(req: SynthesizeRequest): Promise<SynthesizeResult> {
    const out = await this.#voice.speak(this.#actor, this.#projectId, req.lang, req.text)
    if (!out) throw new SpeechTranslateError('ST_UNSUPPORTED', '这个语种没有可用的音色或提供方')
    return { audio: out.audio, mime: 'audio/mpeg', durationMs: out.durationMs }
  }
}
