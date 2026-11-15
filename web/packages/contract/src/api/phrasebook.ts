/**
 * 常用短语库接口（实时语音翻译第一期，多语言与语音 §6.4、§8.5）。
 * 读：ai.livetranslate.use（测试台与后台浏览、试听）；写与生成音频：ai.livetranslate.configure（§2.8 权限点表）。
 * 两个权限点都对象级覆盖到 voice 功能包：没开通「多语言语音」的租户整块不可用。
 */
import { z } from 'zod'
import { API_PREFIX, expectedVersionSchema, idSchema } from '../conventions/index.js'
import { languageSchema } from '../entities/common.js'
import {
  PHRASE_TEXT_MAX,
  phrasebookAudioResultSchema,
  phrasebookPresetResultSchema,
  phrasebookSchema,
  phraseCategorySchema,
  phraseKeySchema,
  phraseSchema,
} from '../entities/phrasebook.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

const projectInput = z.object({ projectId: idSchema })

const phraseTextInput = z.object({
  lang: languageSchema,
  /** 空字符串 = 删掉这个语种的文字（连同它的音频） */
  text: z.string().max(PHRASE_TEXT_MAX),
})

export const phrasebook = {
  get: base
    .meta({ permission: 'ai.livetranslate.use' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/phrasebook`,
      summary: '项目的常用短语库',
      description:
        '分类、短语（含停用的）、各语种文字与音频状态；音频「过期」按当前文字、读音词典与音色现算。另给启用语种、音频统计、还能导入的预置条数、生成会用的提供方。',
      tags: ['phrasebook'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(projectInput)
    .output(phrasebookSchema),

  importPresets: base
    .meta({ permission: 'ai.livetranslate.configure', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/phrasebook/presets`,
      summary: '导入平台预置短语',
      description:
        '把平台预置的景区常用问答（洗手间、出口、售票处、急救、走失儿童、营业时间、无障碍通道、充电、寄存等，中英日韩）复制进项目。按预置键幂等：已导入的跳过，不覆盖人工改过的文字；只写项目启用语种的文字。',
      tags: ['phrasebook'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(projectInput)
    .output(phrasebookPresetResultSchema),

  saveCategory: base
    .meta({ permission: 'ai.livetranslate.configure', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/phrasebook/categories`,
      summary: '新建或修改短语分类',
      description: '带 id 与 expectedVersion 是修改，否则新建。键在项目内唯一。',
      tags: ['phrasebook'],
    })
    .errors(
      errorsFor(
        'PROJECT_NOT_FOUND',
        'PHRASE_CATEGORY_NOT_FOUND',
        'PHRASE_KEY_TAKEN',
        'VERSION_CONFLICT',
        'LANGUAGE_INVALID',
      ),
    )
    .input(
      z.object({
        projectId: idSchema,
        id: idSchema.optional(),
        expectedVersion: expectedVersionSchema.optional(),
        key: phraseKeySchema,
        names: z.record(languageSchema, z.string().max(40)),
        sort: z.int().min(0).max(9999).optional(),
      }),
    )
    .output(phraseCategorySchema),

  removeCategory: base
    .meta({ permission: 'ai.livetranslate.configure', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/phrasebook/categories/{id}`,
      summary: '删除短语分类',
      description: '分类里还有短语时拒绝（PHRASE_CATEGORY_NOT_EMPTY），不连带删除短语。',
      tags: ['phrasebook'],
    })
    .errors(errorsFor('PHRASE_CATEGORY_NOT_FOUND', 'PHRASE_CATEGORY_NOT_EMPTY'))
    .input(z.object({ id: idSchema }))
    .output(z.object({ removed: z.boolean() })),

  savePhrase: base
    .meta({ permission: 'ai.livetranslate.configure', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/phrasebook/phrases`,
      summary: '新建或修改短语',
      description:
        '带 id 与 expectedVersion 是修改，否则新建。texts 只写传来的语种：空字符串删掉该语种；文字没变的音频保留，变了的音频转为过期（不自动重合成，在短语库点「生成音频」）。语种必须是项目已有的语种。',
      tags: ['phrasebook'],
    })
    .errors(
      errorsFor(
        'PROJECT_NOT_FOUND',
        'PHRASE_NOT_FOUND',
        'PHRASE_CATEGORY_NOT_FOUND',
        'PHRASE_KEY_TAKEN',
        'VERSION_CONFLICT',
        'LANGUAGE_INVALID',
      ),
    )
    .input(
      z.object({
        projectId: idSchema,
        id: idSchema.optional(),
        expectedVersion: expectedVersionSchema.optional(),
        categoryId: idSchema,
        intent: phraseKeySchema,
        enabled: z.boolean().optional(),
        sort: z.int().min(0).max(9999).optional(),
        texts: z.array(phraseTextInput).max(32),
      }),
    )
    .output(phraseSchema),

  removePhrase: base
    .meta({ permission: 'ai.livetranslate.configure', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/phrasebook/phrases/{id}`,
      summary: '删除短语',
      description: '软删除，下次发布起不再下发到终端。',
      tags: ['phrasebook'],
    })
    .errors(errorsFor('PHRASE_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(z.object({ removed: z.boolean() })),

  generateAudio: base
    .meta({ permission: 'ai.livetranslate.configure', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/phrasebook/audio`,
      summary: '生成短语音频',
      description:
        '用讲解音频的同一条管线（提供方选择、读音词典与 SSML、限速与熔断、响度归一、opus + mp3、按去重键复用）为短语生成音频。范围：missing 没有音频的、stale 过期的、failed 失败的（默认三者都要）；可限定短语与语种。同去重键已有音频的直接复用不再合成。没有可用提供方时不报错，返回 outcome = unconfigured。',
      tags: ['phrasebook'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(
      z.object({
        projectId: idSchema,
        phraseIds: z.array(idSchema).max(500).optional(),
        langs: z.array(languageSchema).max(32).optional(),
        /** 连可播放的也重做（换了音色想整体重来时用） */
        force: z.boolean().optional(),
      }),
    )
    .output(phrasebookAudioResultSchema),
}
