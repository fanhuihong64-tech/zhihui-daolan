/**
 * 外部解析器的适配位（默认都不启用，后台无模型时功能完整）：
 * - 大模型提供方：给一个 complete(system, user) → 文本 的函数即可接入任何模型（自建、云端都行）；
 * - 本地向量检索：给一个 search(text, k) 函数，背后可以是 pgvector 上的"动作说明 + 实体名"向量表。
 * 两者产出的意图都会经引擎校验（动作在目录里、实体存在、权限按当前角色重算）后与规则结果融合。
 */
import { type EntityRef, type Intent, intentSchema } from '@zhijing/contract'
import { z } from 'zod'
import type { ActionDef, IntentContext, IntentProvider } from './types.js'

export interface LlmProviderOptions {
  id?: string
  /** 融合权重，默认 0.9 */
  weight?: number
  /** 调用模型：返回模型的原始文本输出（期望是 JSON 数组） */
  complete(request: { system: string; user: string }): Promise<string>
}

/** 给模型的系统提示：动作目录 + 上下文里可用的实体 + 输出格式 */
export function buildLlmPrompt(ctx: IntentContext, catalog: readonly ActionDef[]): string {
  const actions = catalog
    .filter((a) => !a.permission || ctx.permissions.has(a.permission))
    .map(
      (a) =>
        `- ${a.id}：${a.label}（动词 ${a.verbs.join('/')}，对象 ${a.object}${a.requires?.length ? `，必填 ${a.requires.join('、')}` : ''}）`,
    )
    .join('\n')
  const entities = ctx.entities
    .slice(0, 200)
    .map((e) => `- ${e.type} ${e.id} ${e.name}`)
    .join('\n')
  return [
    '你是导览系统后台的命令理解器。把用户的一句话理解为下列动作之一，只输出 JSON 数组，每项形如',
    '{"action","verb","object","slots":{...},"confidence":0-1,"explanation":"…","sources":["llm"]}。',
    '实体槽位只能引用下面列出的实体（type/id/name 原样照抄），不认识就不要填；没有把握就降低 confidence。',
    `当前项目：${ctx.currentProject?.name ?? '无'}；当前选中：${ctx.selection?.name ?? '无'}；时区 ${ctx.timeZone}；现在 ${ctx.now.toISOString()}。`,
    '动作：',
    actions,
    '实体：',
    entities || '（无）',
  ].join('\n')
}

export function createLlmProvider(options: LlmProviderOptions): IntentProvider {
  return {
    id: options.id ?? 'llm',
    weight: options.weight ?? 0.9,
    async parse(text, ctx, catalog) {
      const raw = await options.complete({ system: buildLlmPrompt(ctx, catalog), user: text })
      const json = raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1)
      const parsed = z.array(z.unknown()).safeParse(JSON.parse(json || '[]'))
      if (!parsed.success) return []
      return parsed.data.flatMap((item) => {
        const r = intentSchema.safeParse({ sources: ['llm'], ...(item as object) })
        return r.success ? [r.data] : []
      })
    },
  }
}

export interface VectorHit {
  action: string
  /** 命中的实体（如按名称向量找到的设备） */
  entity?: EntityRef
  /** 相似度 0–1 */
  score: number
}

export interface VectorProviderOptions {
  id?: string
  /** 融合权重，默认 0.7 */
  weight?: number
  /** 相似检索：例如调用后端的 pgvector 检索接口 */
  search(text: string, k: number): Promise<VectorHit[]>
}

export function createVectorProvider(options: VectorProviderOptions): IntentProvider {
  return {
    id: options.id ?? 'vector',
    weight: options.weight ?? 0.7,
    async parse(text, _ctx, catalog) {
      const hits = await options.search(text, 8)
      return hits.flatMap((h): Intent[] => {
        const def = catalog.find((a) => a.id === h.action)
        if (!def) return []
        const slots = h.entity ? { [h.entity.type]: h.entity } : {}
        return [
          {
            action: def.id,
            verb: def.verbs[0] as Intent['verb'],
            object: def.object,
            slots,
            confidence: Math.max(0, Math.min(1, h.score)),
            explanation: def.label,
            sources: ['vector'],
          },
        ]
      })
    },
  }
}
