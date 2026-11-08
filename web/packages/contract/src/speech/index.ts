/**
 * 语音翻译提供方抽象（多语言与语音 §6.3）：识别（ASR）、翻译（MT）、合成（TTS）三段，各自声明能力、各自可调用。
 *
 * - `SpeechTranslateProvider` 是 api 与日后终端本地档共用的形状：capabilities() 声明三段各支持哪些语种，
 *   recognize / translate / synthesize 是单段调用，turn() 把「一句话」走完整条链并记各段耗时。
 * - 组合档（`CompositeSpeechTranslate`，在 api）把任意识别 + 任意翻译 + 现有 TTS 管线串起来；云端一体档的实现
 *   （一次请求完成识别与翻译）直接实现本接口即可。
 * - 第一期按「一句话一轮」调用（按住说话松手后整句送出）；§6.3 草图里的流式 open() / write() / on('partial')
 *   要中间结果实时上屏时再加，本接口的 turn() 结果字段与之兼容（final = source，translation = translation）。
 * - 这里只放类型与能力声明的结构，不含任何具体服务：不接付费或要实名的服务，本地开源方案只留扩展点。
 */
import { z } from 'zod'
import { languageSchema } from '../entities/common.js'

/** 链上的三段 */
export const SPEECH_TRANSLATE_STAGES = ['recognize', 'translate', 'synthesize'] as const
export type SpeechTranslateStage = (typeof SPEECH_TRANSLATE_STAGES)[number]

/** 能力声明：某段为 null = 不提供这一段（例如只做翻译的提供方，识别为 null，只能处理文字轮） */
export const speechTranslateCapabilitiesSchema = z
  .object({
    recognize: z
      .object({
        /** 能识别的语种（BCP 47） */
        langs: z.array(languageSchema),
        /** 能否在启用语种里自动判别说话语种 */
        autoDetect: z.boolean(),
        /** 是否支持流式中间结果（第一期只用整句） */
        streaming: z.boolean(),
      })
      .nullable(),
    translate: z
      .object({
        /** 能互译的语种：其中任意两种之间都能翻 */
        langs: z.array(languageSchema),
        /** 能否套用项目术语表（§7.2） */
        glossary: z.boolean(),
      })
      .nullable(),
    synthesize: z
      .object({
        langs: z.array(languageSchema),
        /** pipeline = 复用讲解音频的 TTS 管线（语音提供方设置里选的那个）；own = 提供方自带合成 */
        source: z.enum(['pipeline', 'own']),
      })
      .nullable(),
  })
  .meta({ id: 'SpeechTranslateCapabilities', title: '语音翻译能力声明' })

export type SpeechTranslateCapabilities = z.infer<typeof speechTranslateCapabilitiesSchema>

/** 错误：key 进错误目录；retryable 决定当次是否值得重试（实时对话里一律当次降到短语库，不重试） */
export type SpeechTranslateErrorKey =
  | 'ST_UNSUPPORTED'
  | 'ST_AUTH_FAILED'
  | 'ST_QUOTA_EXCEEDED'
  | 'ST_RATE_LIMITED'
  | 'ST_TIMEOUT'
  | 'ST_PROVIDER_DOWN'
  | 'ST_NO_SPEECH'

export interface RecognizeRequest {
  /** 16 kHz 单声道 16 bit PCM（小端） */
  pcm16k: Int16Array
  /** 候选语种：游客已选的一种，或在启用语种里自动判别 */
  langs: readonly string[]
  signal?: AbortSignal | undefined
}
export interface RecognizeResult {
  text: string
  /** 实际识别出的语种 */
  lang: string
  confidence: number | null
}

export interface TranslateRequest {
  text: string
  from: string
  to: string
  /** 项目术语表（原文 → 固定译法），提供方声明 glossary = true 时才会传 */
  glossary?: ReadonlyArray<{ source: string; target: string }> | undefined
  signal?: AbortSignal | undefined
}
export interface TranslateResult {
  text: string
}

export interface SynthesizeRequest {
  text: string
  lang: string
  signal?: AbortSignal | undefined
}
export interface SynthesizeResult {
  audio: Uint8Array
  mime: 'audio/mpeg' | 'audio/ogg'
  durationMs: number | null
}

/** 一轮：说一句（音频）或打一句（文字）→ 识别 → 翻译 → 合成 */
export interface SpeechTranslateTurnRequest {
  /** 音频与文字二选一；都给时以文字为准（跳过识别） */
  audio?: Int16Array | undefined
  text?: string | undefined
  /** 说话方语种；音频轮可给多个让识别自动判别 */
  from: readonly string[]
  to: string
  /** 只要文字不要音频时为 false（省一次合成） */
  speak?: boolean | undefined
  glossary?: TranslateRequest['glossary']
  signal?: AbortSignal | undefined
}

export interface SpeechTranslateTurnResult {
  source: { text: string; lang: string; confidence: number | null }
  translation: { text: string; lang: string }
  /** 合成失败或没有可用合成时为 null（文字照常返回，不让整轮失败） */
  audio: SynthesizeResult | null
  /** 各段耗时（毫秒）；跳过的段为 null。只记耗时，不记内容（§6.5、§6.6） */
  timings: { recognizeMs: number | null; translateMs: number; synthesizeMs: number | null }
  /** 不致命的问题，如 synthesize_failed */
  warnings: string[]
}

export interface SpeechTranslateProvider {
  /** 实现 id，如 composite:<识别>+<翻译> */
  readonly id: string
  capabilities(): SpeechTranslateCapabilities
  recognize(req: RecognizeRequest): Promise<RecognizeResult>
  translate(req: TranslateRequest): Promise<TranslateResult>
  synthesize(req: SynthesizeRequest): Promise<SynthesizeResult>
  turn(req: SpeechTranslateTurnRequest): Promise<SpeechTranslateTurnResult>
}

/** 组合档的三个零件：各自只做一段 */
export interface SpeechRecognizer {
  readonly id: string
  capabilities(): NonNullable<SpeechTranslateCapabilities['recognize']>
  recognize(req: RecognizeRequest): Promise<RecognizeResult>
}
export interface TextTranslator {
  readonly id: string
  capabilities(): NonNullable<SpeechTranslateCapabilities['translate']>
  translate(req: TranslateRequest): Promise<TranslateResult>
}
export interface SpeechSynthesizer {
  readonly id: string
  capabilities(): NonNullable<SpeechTranslateCapabilities['synthesize']>
  synthesize(req: SynthesizeRequest): Promise<SynthesizeResult>
}
