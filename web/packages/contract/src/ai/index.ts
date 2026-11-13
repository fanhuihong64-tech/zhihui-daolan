/**
 * AI 底层框架的共享契约：能力分类、提供者摘要与只读状态。
 * 框架骨架默认关闭、不接任何模型；这里的 schema 只描述「有没有、开了没」，不含任何厂商字段。
 */
import { z } from 'zod'

/** 三类可选能力：文本生成、向量嵌入、语音合成。提供者至少声明一类。 */
export const AI_CAPABILITIES = ['text', 'embedding', 'speech'] as const

export const aiCapabilitySchema = z
  .enum(AI_CAPABILITIES)
  .meta({ description: 'AI 能力：文本生成、向量嵌入、语音合成' })

export type AiCapability = (typeof AI_CAPABILITIES)[number]

/** 系统总开关在平台设定值里的键；值是 { enabled: boolean }，没有这行即关。 */
export const AI_SYSTEM_SETTING_KEY = 'ai.enabled'

/** 租户级开关复用现有功能包：租户的 features 含它且系统总开关打开才启用。 */
export const AI_TENANT_FEATURE = 'ai'

export const aiProviderSummarySchema = z
  .object({
    id: z.string().meta({ description: '提供者标识（注册时用的名字）' }),
    label: z.string().meta({ description: '界面上的中文名' }),
    capabilities: z.array(aiCapabilitySchema),
  })
  .meta({ id: 'AiProviderSummary', title: 'AI 提供者' })

export type AiProviderSummary = z.infer<typeof aiProviderSummarySchema>

export const aiStatusSchema = z
  .object({
    enabled: z.boolean().meta({ description: '系统总开关与本单位开关同时打开才为 true' }),
    systemEnabled: z.boolean().meta({ description: '系统级 AI 总开关（平台设定值，默认关）' }),
    tenantEnabled: z.boolean().meta({ description: '本单位开关（套餐功能包 ai，默认关）' }),
    providerCount: z.int().nonnegative().meta({ description: '已注册的提供者数量' }),
    providers: z.array(aiProviderSummarySchema),
  })
  .meta({ id: 'AiStatus', title: 'AI 框架状态' })

export type AiStatus = z.infer<typeof aiStatusSchema>
