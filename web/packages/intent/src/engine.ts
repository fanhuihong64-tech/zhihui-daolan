import { type Intent, intentSchema } from '@zhijing/contract'
import { ACTION_BY_ID, ACTIONS } from './catalog.js'
import { renderExplanation } from './explain.js'
import { intentKey } from './frecency.js'
import { ruleProvider } from './rules.js'
import type { ActionDef, IntentContext, IntentProvider, ParseResult } from './types.js'

export interface EngineOptions {
  /** 解析器；默认只有本地规则。大模型、向量检索以追加方式接入，结果与规则融合 */
  providers?: readonly IntentProvider[]
  catalog?: readonly ActionDef[]
  /** 低于它要澄清（给 2–3 个候选让用户选） */
  clarifyBelow?: number
  /** 首选与次选的置信差小于它也要澄清 */
  clarifyGap?: number
  /** 异步解析器（大模型、向量）的超时：超时就只用已有结果，不让面板卡住 */
  providerTimeoutMs?: number
  /** 外部解析器出错时的回调（记日志用）；出错不影响规则结果 */
  onProviderError?: (providerId: string, error: unknown) => void
}

export interface IntentEngine {
  parse(text: string, ctx: IntentContext): Promise<ParseResult>
  /** 只跑同步解析器（规则），给逐字输入时用；外部解析器在停顿后再 parse 融合 */
  parseSync(text: string, ctx: IntentContext): ParseResult
  readonly catalog: readonly ActionDef[]
}

const CLARIFY_BELOW = 0.62
const CLARIFY_GAP = 0.06

/**
 * 融合：同一意图（动作 + 槽位实体）被多个解析器给出时按"带权 noisy-OR"合并置信分——
 * 1 − Π(1 − wᵢ·sᵢ)，几家都认同时更有把握，任何一家都不会把别人的结果"替换"掉。
 * 外部解析器（大模型、向量）的结果先过校验：动作必须在目录里、实体必须在上下文里存在、
 * 权限照样按当前角色判断，防止"编造"的对象或越权动作混进来。
 */
export function fuse(
  lists: readonly { provider: IntentProvider; intents: readonly Intent[] }[],
  ctx: IntentContext,
  catalog: readonly ActionDef[],
): Intent[] {
  const byId = catalog === ACTIONS ? ACTION_BY_ID : new Map(catalog.map((a) => [a.id, a]))
  const entityIds = new Set(ctx.entities.map((e) => `${e.type}:${e.id}`))
  const merged = new Map<string, { intent: Intent; miss: number; sources: Set<string> }>()
  for (const { provider, intents } of lists) {
    for (const raw of intents) {
      const parsed = intentSchema.safeParse(raw)
      if (!parsed.success) continue
      const intent = parsed.data
      const def = byId.get(intent.action)
      if (!def) continue
      if (provider.id !== 'rules' && !slotsExist(intent, entityIds, ctx)) continue
      const key = intentKey(intent)
      const w = Math.max(0, Math.min(1, provider.weight))
      const prev = merged.get(key)
      if (!prev) {
        merged.set(key, {
          intent: normalizeExternal(intent, def, ctx),
          miss: 1 - w * intent.confidence,
          sources: new Set([provider.id]),
        })
      } else {
        prev.miss *= 1 - w * intent.confidence
        prev.sources.add(provider.id)
      }
    }
  }
  return [...merged.values()].map(({ intent, miss, sources }) => ({
    ...intent,
    confidence: Math.round((1 - miss) * 1000) / 1000,
    sources: [...sources],
  }))
}

function slotsExist(intent: Intent, ids: Set<string>, ctx: IntentContext): boolean {
  for (const slot of ['project', 'space', 'poi', 'device', 'member'] as const) {
    const ref = intent.slots[slot]
    if (ref && !ids.has(`${ref.type}:${ref.id}`) && ref.id !== ctx.currentProject?.id) return false
  }
  return true
}

/** 外部结果：说明、确认、权限都按目录与当前角色重算，不信外部给的 */
function normalizeExternal(intent: Intent, def: ActionDef, ctx: IntentContext): Intent {
  const denied =
    def.permission && !ctx.permissions.has(def.permission)
      ? (intent.denied ?? '当前角色无权执行')
      : undefined
  const { denied: _d, confirm: _c, ...rest } = intent
  return {
    ...rest,
    explanation: renderExplanation(def, intent.slots),
    ...(def.confirm ? { confirm: true } : {}),
    ...(denied ? { denied } : {}),
  }
}

/** 排序：置信分 + 个性化（frecency，≤0.08）+ 所在页面（0.03）；无权限的排在可执行的后面 */
export function rank(intents: Intent[], ctx: IntentContext): Intent[] {
  const now = ctx.now
  const keyed = intents.map((i) => {
    const boost =
      (ctx.frecency ? 0.08 * ctx.frecency.score(intentKey(i), now) : 0) +
      (ctx.currentModule && i.object === ctx.currentModule ? 0.03 : 0)
    return {
      i,
      sortScore: i.confidence + boost - (i.denied ? 1 : 0) - (i.missing?.length ? 0.05 : 0),
    }
  })
  keyed.sort((a, b) => b.sortScore - a.sortScore)
  return keyed.map((k) => k.i)
}

export function decide(
  intents: Intent[],
  clarifyBelow = CLARIFY_BELOW,
  clarifyGap = CLARIFY_GAP,
): ParseResult {
  const allowed = intents.filter((i) => !i.denied)
  const top = allowed[0]
  const second = allowed[1]
  const clarify =
    !top ||
    top.confidence < clarifyBelow ||
    Boolean(top.missing?.length) ||
    (second !== undefined && top.confidence - second.confidence < clarifyGap)
  // 无权限的只在它本身很贴切时留下（说明原因），否则不出现
  const visible = intents.filter((i) => !i.denied || i.confidence >= 0.6)
  return { intents: visible, clarify, top: clarify ? undefined : top }
}

export function createIntentEngine(options: EngineOptions = {}): IntentEngine {
  const catalog = options.catalog ?? ACTIONS
  const providers = options.providers ?? [ruleProvider]
  const timeout = options.providerTimeoutMs ?? 1200
  const clarifyBelow = options.clarifyBelow ?? CLARIFY_BELOW
  const clarifyGap = options.clarifyGap ?? CLARIFY_GAP

  const runSync = (text: string, ctx: IntentContext) =>
    providers.flatMap((provider) => {
      const r = provider.parse(text, ctx, catalog)
      return Array.isArray(r) ? [{ provider, intents: r }] : []
    })

  return {
    catalog,
    parseSync(text, ctx) {
      return decide(rank(fuse(runSync(text, ctx), ctx, catalog), ctx), clarifyBelow, clarifyGap)
    },
    async parse(text, ctx) {
      const lists = await Promise.all(
        providers.map(async (provider) => {
          try {
            const result = provider.parse(text, ctx, catalog)
            const intents = Array.isArray(result)
              ? result
              : await Promise.race([
                  result,
                  new Promise<Intent[]>((resolve) => setTimeout(() => resolve([]), timeout)),
                ])
            return { provider, intents }
          } catch (error) {
            options.onProviderError?.(provider.id, error)
            return { provider, intents: [] as Intent[] }
          }
        }),
      )
      return decide(rank(fuse(lists, ctx, catalog), ctx), clarifyBelow, clarifyGap)
    },
  }
}
