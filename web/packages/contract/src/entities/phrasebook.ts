/**
 * 常用短语库（实时语音翻译第一期，多语言与语音 §2.7、§6.4）：分类、短语（意图）、各语种文字与预生成音频。
 * 没有云端、终端也没有本地模型时，翻译退成「点选」：点一条短语，屏幕显示双方语言并朗读。
 */
import { z } from 'zod'
import { idSchema, timestampSchema, versionSchema } from '../conventions/index.js'
import { languageSchema } from './common.js'

const isoTime = timestampSchema

/** 分类键与意图键：小写字母开头，字母数字下划线，≤ 32 位（与内容包分类键同一规则） */
export const phraseKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,31}$/)
  .meta({ description: '英文小写键（字母开头，字母、数字、下划线，≤ 32 位）', examples: ['toilet'] })

/** 一种语言下的短语文字上限（屏幕上要一眼读完） */
export const PHRASE_TEXT_MAX = 200

export const phraseCategorySchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    key: phraseKeySchema,
    /** 各语种名称（语种 → 名称） */
    names: z.record(z.string(), z.string()),
    sort: z.int(),
    presetKey: z.string().nullable(),
    phraseCount: z.int().nonnegative(),
    version: versionSchema,
  })
  .meta({ id: 'PhraseCategory', title: '短语分类' })

export const phraseAudioStateSchema = z
  .enum(['none', 'pending', 'ready', 'stale', 'failed'])
  .meta({
    description:
      'none 未生成 · pending 排队或合成中 · ready 可播放 · stale 文字或音色变了、音频未更新 · failed 失败（errorKey 说原因）',
  })

export const phraseTextSchema = z
  .object({
    lang: languageSchema,
    text: z.string(),
    audio: z.object({
      state: phraseAudioStateSchema,
      /** Ogg Opus（终端用）资源 ID */
      opusAssetId: idSchema.nullable(),
      /** MP3（手机与后台试听兼容）资源 ID */
      mp3AssetId: idSchema.nullable(),
      durationMs: z.int().nullable(),
      provider: z.string().nullable(),
      voice: z.string().nullable(),
      errorKey: z.string().nullable(),
      generatedAt: isoTime.nullable(),
    }),
  })
  .meta({ id: 'PhraseText', title: '短语在一种语言下的文字与音频' })

export const phraseSchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    categoryId: idSchema,
    intent: phraseKeySchema,
    sort: z.int(),
    enabled: z.boolean(),
    presetKey: z.string().nullable(),
    texts: z.array(phraseTextSchema),
    version: versionSchema,
    updatedAt: isoTime,
  })
  .meta({ id: 'Phrase', title: '常用短语' })

export const phrasebookSchema = z
  .object({
    /** 项目启用的语种（默认语种在前）：后台按它出列、生成音频、出包 */
    languages: z.array(languageSchema),
    categories: z.array(phraseCategorySchema),
    phrases: z.array(phraseSchema),
    /** 启用短语 × 启用语种的音频统计（缺文字的格不计） */
    audio: z.object({
      texts: z.int().nonnegative(),
      ready: z.int().nonnegative(),
      stale: z.int().nonnegative(),
      none: z.int().nonnegative(),
      pending: z.int().nonnegative(),
      failed: z.int().nonnegative(),
      /** 启用短语里缺某个启用语种文字的格数 */
      missingTexts: z.int().nonnegative(),
    }),
    /** 平台预置短语里还没导入本项目的条数（为 0 时不再显示「导入预置」） */
    presetsAvailable: z.int().nonnegative(),
    /** 生成音频会用哪个提供方；null = 没有可用提供方（不报错，界面给开通说明） */
    provider: z.string().nullable(),
  })
  .meta({ id: 'Phrasebook', title: '项目的常用短语库' })

export const phrasebookPresetResultSchema = z
  .object({
    categoriesCreated: z.int().nonnegative(),
    phrasesCreated: z.int().nonnegative(),
    textsCreated: z.int().nonnegative(),
    /** 已导入过（按预置键）而跳过的短语 */
    skipped: z.int().nonnegative(),
    /** 预置只带中英日韩；项目启用的其他语种需要手工补文字 */
    langsCovered: z.array(languageSchema),
  })
  .meta({ id: 'PhrasebookPresetResult', title: '导入预置短语的结果' })

export const phrasebookAudioResultSchema = z
  .object({
    outcome: z.enum(['queued', 'unconfigured', 'nothing']).meta({
      description: '已排队 · 没有可用提供方（不报错，界面引导配置）· 范围内没有要生成的',
    }),
    /** 排队合成的条数 */
    queued: z.int().nonnegative(),
    /** 同去重键已有音频、直接复用的条数 */
    reused: z.int().nonnegative(),
    provider: z.string().nullable(),
  })
  .meta({ id: 'PhrasebookAudioResult', title: '生成短语音频的结果' })

export type PhraseCategory = z.infer<typeof phraseCategorySchema>
export type Phrase = z.infer<typeof phraseSchema>
export type PhraseText = z.infer<typeof phraseTextSchema>
export type PhraseAudioState = z.infer<typeof phraseAudioStateSchema>
export type Phrasebook = z.infer<typeof phrasebookSchema>
export type PhrasebookPresetResult = z.infer<typeof phrasebookPresetResultSchema>
export type PhrasebookAudioResult = z.infer<typeof phrasebookAudioResultSchema>
