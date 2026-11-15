/**
 * 语音翻译提供方状态与一轮翻译的结果（多语言与语音 §6.3、§6.4）。
 * 没有可用提供方时一切照常：tier = phrasebook，按短语或意图匹配常用短语库给出译文与预生成音频，不报错。
 */
import { z } from 'zod'
import { idSchema, timestampSchema } from '../conventions/index.js'
import { speechTranslateCapabilitiesSchema } from '../speech/index.js'
import { languageSchema } from './common.js'

/** 提供方要填的一项设置；kind = secret 的值只进密钥表（密文），接口永不返回明文 */
export const speechTranslateFieldSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-zA-Z0-9]{0,31}$/),
    label: z.string(),
    kind: z.enum(['url', 'text', 'secret']),
    required: z.boolean(),
    placeholder: z.string().nullable(),
    hint: z.string().nullable(),
  })
  .meta({ id: 'SpeechTranslateField', title: '语音翻译提供方的一项设置' })

export const speechTranslateProviderOptionSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
    label: z.string(),
    description: z.string(),
    /** 官方授权接口；非官方的界面要标注 */
    official: z.boolean(),
    /** 不收费、不用注册 */
    free: z.boolean(),
    /** 服务端私有化部署的本地开源方案（数据不出部署环境） */
    local: z.boolean(),
    capabilities: speechTranslateCapabilitiesSchema,
    fields: z.array(speechTranslateFieldSchema),
  })
  .meta({ id: 'SpeechTranslateProviderOption', title: '可选的语音翻译提供方' })

export const speechTranslateConfigSchema = z
  .object({
    provider: z.string(),
    enabled: z.boolean(),
    /** 非密设置（endpoint、region 与提供方声明的其他项） */
    options: z.record(z.string(), z.string()),
    /** 密钥末 4 位；没有密钥为 null。明文永不返回 */
    keyLast4: z.string().nullable(),
    /** 当前部署里这个提供方还在不在（换部署后可能消失，消失时按未配置处理） */
    available: z.boolean(),
    updatedAt: timestampSchema,
  })
  .meta({ id: 'SpeechTranslateConfig', title: '本租户的语音翻译提供方配置' })

export const speechTranslateStatusSchema = z
  .object({
    ready: z.boolean().meta({ description: '有可用的识别 / 翻译提供方（否则一律走常用短语库）' }),
    tier: z.enum(['cloud', 'phrasebook']).meta({
      description: '当前会走哪一档：cloud 识别与翻译走提供方；phrasebook 点选与匹配常用短语库',
    }),
    active: z
      .object({
        provider: z.string(),
        label: z.string(),
        capabilities: speechTranslateCapabilitiesSchema,
      })
      .nullable(),
    synthesizer: z.object({
      /** 朗读译文用的 TTS（讲解音频的语音提供方）；null = 没有可用的，译文只出文字 */
      provider: z.string().nullable(),
    }),
    /** 本部署可选的提供方（不含仅测试用的假提供方） */
    providers: z.array(speechTranslateProviderOptionSchema),
    config: speechTranslateConfigSchema.nullable(),
  })
  .meta({ id: 'SpeechTranslateStatus', title: '语音翻译能力状态' })

export const speechTranslateAudioSchema = z
  .object({
    mime: z.enum(['audio/mpeg', 'audio/ogg']),
    durationMs: z.int().nullable(),
    /** 短语库的预生成音频：资源 ID（经资源接口播放） */
    mp3AssetId: idSchema.nullable(),
    opusAssetId: idSchema.nullable(),
    /** 现场合成的译音：base64 内联返回，不落存储（§6.6 不留存） */
    base64: z.string().nullable(),
  })
  .meta({ id: 'SpeechTranslateAudio', title: '译音' })

export const speechTranslateSuggestionSchema = z
  .object({
    phraseId: idSchema,
    intent: z.string(),
    /** 说话方语种下的短语文字 */
    text: z.string(),
    lang: languageSchema,
    /** 目标语种下的文字（沿回退链取），没有为 null */
    translation: z.string().nullable(),
    score: z.number().min(0).max(1),
  })
  .meta({ id: 'SpeechTranslateSuggestion', title: '可能想说的短语' })

export const speechTranslateTurnSchema = z
  .object({
    tier: z.enum(['cloud', 'phrasebook']),
    outcome: z.enum(['translated', 'matched', 'no_match', 'needs_selection']).meta({
      description:
        'translated 提供方译出 · matched 命中短语 · no_match 短语库里没有相近的（给出建议或请点选）· needs_selection 没有识别能力，请点选短语',
    }),
    reason: z
      .enum(['unconfigured', 'unsupported', 'provider_failed', 'exact_phrase'])
      .nullable()
      .meta({
        description:
          '为什么走短语库：未配置提供方 · 提供方不支持这一段或这对语种 · 提供方出错（当次降级）· 原话正好是一条短语（直接用人工维护的译文与预生成音频）',
      }),
    /** 提供方出错时的错误键（ST_*），供排查；界面只显示「网络不佳，已切换到常用语」 */
    errorKey: z.string().nullable(),
    source: z
      .object({ text: z.string(), lang: languageSchema, confidence: z.number().nullable() })
      .nullable(),
    translation: z
      .object({
        text: z.string(),
        lang: languageSchema,
        /** 目标语种没有这条短语的文字、按回退链取了别的语种 */
        fallback: z.boolean(),
      })
      .nullable(),
    audio: speechTranslateAudioSchema.nullable(),
    phrase: z
      .object({
        id: idSchema,
        intent: z.string(),
        categoryId: idSchema,
        score: z.number().min(0).max(1),
      })
      .nullable(),
    suggestions: z.array(speechTranslateSuggestionSchema),
    timings: z.object({
      recognizeMs: z.int().nullable(),
      translateMs: z.int().nullable(),
      synthesizeMs: z.int().nullable(),
      totalMs: z.int(),
    }),
    warnings: z.array(z.string()),
  })
  .meta({ id: 'SpeechTranslateTurn', title: '一轮语音翻译的结果' })

/** 一次最多送 15 秒音频（16 kHz × 2 字节 × 15 秒），base64 后约 640 KB，在请求体上限之内 */
export const SPEECH_TRANSLATE_MAX_AUDIO_SECONDS = 15
export const SPEECH_TRANSLATE_TEXT_MAX = 500

export type SpeechTranslateField = z.infer<typeof speechTranslateFieldSchema>
export type SpeechTranslateProviderOption = z.infer<typeof speechTranslateProviderOptionSchema>
export type SpeechTranslateConfig = z.infer<typeof speechTranslateConfigSchema>
export type SpeechTranslateStatus = z.infer<typeof speechTranslateStatusSchema>
export type SpeechTranslateAudio = z.infer<typeof speechTranslateAudioSchema>
export type SpeechTranslateSuggestion = z.infer<typeof speechTranslateSuggestionSchema>
export type SpeechTranslateTurn = z.infer<typeof speechTranslateTurnSchema>
