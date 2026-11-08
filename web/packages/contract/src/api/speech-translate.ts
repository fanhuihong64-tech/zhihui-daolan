/**
 * 语音翻译提供方与一轮翻译（实时语音翻译第一期第 2 步，多语言与语音 §6.3、§6.4）。
 * 读状态与翻译：ai.livetranslate.use；配置提供方：ai.livetranslate.configure（含密钥，需二次验证）。
 * 没有任何提供方时 turn 不报错，自动走常用短语库（按短语、意图或相近说法匹配，返回译文与预生成音频）。
 */
import { z } from 'zod'
import { API_PREFIX, idSchema } from '../conventions/index.js'
import { languageSchema } from '../entities/common.js'
import { phraseKeySchema } from '../entities/phrasebook.js'
import {
  SPEECH_TRANSLATE_MAX_AUDIO_SECONDS,
  SPEECH_TRANSLATE_TEXT_MAX,
  speechTranslateStatusSchema,
  speechTranslateTurnSchema,
} from '../entities/speech-translate.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

/** base64 长度上限：16 kHz × 16 bit × 秒数，再 × 4/3 */
const MAX_AUDIO_BASE64 = Math.ceil((16_000 * 2 * SPEECH_TRANSLATE_MAX_AUDIO_SECONDS * 4) / 3) + 4

export const speechTranslate = {
  status: base
    .meta({ permission: 'ai.livetranslate.use' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/speech-translate/status`,
      summary: '语音翻译提供方状态',
      description:
        '本部署可选的识别 / 翻译提供方、本租户的配置（密钥只给末 4 位）、当前档位。没有可用提供方时 ready = false、tier = phrasebook：翻译照常可用，走常用短语库。朗读译文复用讲解音频的语音提供方。',
      tags: ['speech-translate'],
    })
    .input(z.object({}))
    .output(speechTranslateStatusSchema),

  configure: base
    .meta({ permission: 'ai.livetranslate.configure', stepUp: true, idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/speech-translate/provider`,
      summary: '配置语音翻译提供方',
      description:
        '选本部署登记过的提供方并填它声明的设置。密钥只存密文（AES-256-GCM，与语音提供方同一套），接口永不返回明文；不传密钥时保留原密钥，换提供方时旧密钥作废。需要 10 分钟内做过二次验证。',
      tags: ['speech-translate'],
    })
    .errors(errorsFor('TRANSLATE_PROVIDER_UNKNOWN', 'TRANSLATE_PROVIDER_INCOMPLETE'))
    .input(
      z.object({
        provider: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
        enabled: z.boolean().default(true),
        /** 非密设置：键是提供方声明的字段 */
        options: z.record(z.string(), z.string().max(500)).default({}),
        key: z.string().min(8).max(500).optional(),
      }),
    )
    .output(speechTranslateStatusSchema),

  remove: base
    .meta({ permission: 'ai.livetranslate.configure', stepUp: true, idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/speech-translate/provider`,
      summary: '移除语音翻译提供方',
      description: '删除配置与密钥，之后翻译走常用短语库。',
      tags: ['speech-translate'],
    })
    .input(z.object({}))
    .output(speechTranslateStatusSchema),

  turn: base
    // 不改数据；声明幂等是契约约定（非 GET 都接受 Idempotency-Key），重放同一键得到同一结果
    .meta({ permission: 'ai.livetranslate.use', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/speech-translate/turns`,
      summary: '翻译一句话',
      description: `一句话（文字，或 16 kHz 单声道 16 bit PCM 的 base64，最长 ${SPEECH_TRANSLATE_MAX_AUDIO_SECONDS} 秒）从说话方语种译到目标语种，并朗读译文。也可以直接指定短语（phraseId 或 intent）。有提供方时走 识别 → 翻译 → 朗读（朗读复用讲解音频的语音提供方，译音内联返回、不落存储）；原话正好是一条短语时直接用短语库的人工译文与预生成音频。没有提供方、提供方不支持或出错时不报错，自动走常用短语库：按意图或相近说法匹配，返回译文、预生成音频与可能想说的短语；音频轮没有识别能力时返回 needs_selection 请点选。原音与转写都不保存。`,
      tags: ['speech-translate'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'LANGUAGE_INVALID', 'PHRASE_NOT_FOUND'))
    .input(
      z.object({
        projectId: idSchema,
        /** 说话方语种 */
        from: languageSchema,
        to: languageSchema,
        text: z.string().max(SPEECH_TRANSLATE_TEXT_MAX).optional(),
        audio: z.base64().max(MAX_AUDIO_BASE64).optional(),
        phraseId: idSchema.optional(),
        intent: phraseKeySchema.optional(),
        /** 是否要译音（默认要） */
        speak: z.boolean().default(true),
      }),
    )
    .output(speechTranslateTurnSchema),
}
