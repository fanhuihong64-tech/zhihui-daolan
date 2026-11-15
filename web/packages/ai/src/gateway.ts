/**
 * 统一调用入口：开关 → 选提供者 → 超时 → 失败降级 → 用量钩子。
 * 任何情况都返回结构化状态，不抛异常：调用方按「未启用 / 不可用」继续走非 AI 路径。
 */
import type { AiCapability } from '@zhijing/contract'
import type { AiRegistry } from './registry.js'
import type { AiSwitches } from './settings.js'
import type {
  AiCallContext,
  AiProvider,
  AiProviderOutcome,
  AiRequestOf,
  AiResultOf,
} from './types.js'

/** 每次调用尝试的结果状态（用量钩子按它计数）。 */
export type AiCallStatus = 'ok' | 'disabled' | 'timeout' | 'failed'

export type AiCallResult<T> =
  | { status: 'ok'; provider: string; value: T; elapsedMs: number }
  | { status: 'disabled'; reason: 'system' | 'tenant' | 'provider' }
  | { status: 'unavailable'; reason: 'no_provider' | 'no_capability' }
  | { status: 'timeout'; provider: string; elapsedMs: number }
  | { status: 'failed'; provider: string; message: string; elapsedMs: number }

export interface AiUsageRecord {
  capability: AiCapability
  provider: string
  tenantId: string
  status: AiCallStatus
  elapsedMs: number
  at: Date
}

export interface AiGatewayOptions {
  registry: AiRegistry
  /** 每次调用现读开关（租户级开关随会话变化，不缓存） */
  switches: (context: { tenantId: string }) => AiSwitches | Promise<AiSwitches>
  /** 默认提供者；缺省用第一个具备该能力的 */
  provider?: string
  /** 默认提供者失败或未配置时按顺序尝试的提供者 */
  fallbacks?: readonly string[]
  /** 单次尝试的超时（毫秒），默认 15 秒；降级到下一个提供者时重新计时 */
  timeoutMs?: number
  /** 用量计数钩子：每次真正调用了提供者后记一条（含失败与超时）；钩子抛错不影响调用结果 */
  onUsage?: (record: AiUsageRecord) => void
  /** 计时来源，测试可注入 */
  now?: () => number
}

export interface AiCallOptions {
  tenantId: string
  userId?: string
  /** 本次指定提供者，优先于网关配置 */
  provider?: string
  /** 本次的额外降级顺序，接在网关配置之后 */
  fallbacks?: readonly string[]
}

export interface AiGateway {
  call<C extends AiCapability>(
    capability: C,
    request: AiRequestOf[C],
    options: AiCallOptions,
  ): Promise<AiCallResult<AiResultOf[C]>>
}

class AiTimeoutError extends Error {
  override readonly name = 'AiTimeoutError'
}

/** 提供者方法按能力分派；注册表已保证声明与实现一致，这里只做类型收窄与兜底。 */
function invoke<C extends AiCapability>(
  provider: AiProvider,
  capability: C,
  request: AiRequestOf[C],
  context: AiCallContext,
): Promise<AiProviderOutcome<AiResultOf[C]>> {
  if (capability === 'text') {
    const method = provider.generateText
    if (!method) return unsupported(provider, capability)
    return method(request as AiRequestOf['text'], context) as Promise<
      AiProviderOutcome<AiResultOf[C]>
    >
  }
  if (capability === 'embedding') {
    const method = provider.embed
    if (!method) return unsupported(provider, capability)
    return method(request as AiRequestOf['embedding'], context) as Promise<
      AiProviderOutcome<AiResultOf[C]>
    >
  }
  const method = provider.synthesizeSpeech
  if (!method) return unsupported(provider, capability)
  return method(request as AiRequestOf['speech'], context) as Promise<
    AiProviderOutcome<AiResultOf[C]>
  >
}

function unsupported<C extends AiCapability>(
  provider: AiProvider,
  capability: C,
): Promise<AiProviderOutcome<AiResultOf[C]>> {
  return Promise.resolve({
    status: 'error',
    message: `提供者 ${provider.id} 不支持 ${capability}`,
  })
}

/** 超时用 abort + race：提供者不理会信号时也能按时返回。 */
async function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<
  { status: 'ok'; value: T } | { status: 'timeout' } | { status: 'error'; message: string }
> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
      reject(new AiTimeoutError(`超过 ${timeoutMs} 毫秒未返回`))
    }, timeoutMs)
  })
  try {
    const value = await Promise.race([run(controller.signal), timeout])
    return { status: 'ok', value }
  } catch (error) {
    if (timedOut) return { status: 'timeout' }
    return { status: 'error', message: error instanceof Error ? error.message : String(error) }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 候选顺序：本次指定 → 网关默认 → 本次降级 → 网关降级 → 其余具备该能力的（注册顺序）。 */
function candidatesFor(
  registry: AiRegistry,
  capability: AiCapability,
  options: AiGatewayOptions,
  call: AiCallOptions,
): AiProvider[] {
  const ordered: AiProvider[] = []
  const seen = new Set<string>()
  const push = (id: string | undefined) => {
    if (!id || seen.has(id)) return
    seen.add(id)
    const provider = registry.get(id)
    if (provider?.capabilities.includes(capability)) ordered.push(provider)
  }
  for (const id of [call.provider, options.provider]) push(id)
  for (const id of call.fallbacks ?? []) push(id)
  for (const id of options.fallbacks ?? []) push(id)
  for (const provider of registry.listFor(capability)) {
    if (seen.has(provider.id)) continue
    seen.add(provider.id)
    ordered.push(provider)
  }
  return ordered
}

export function createAiGateway(options: AiGatewayOptions): AiGateway {
  const timeoutMs = options.timeoutMs ?? 15_000
  const now = options.now ?? Date.now

  const record = (usage: AiUsageRecord) => {
    try {
      options.onUsage?.(usage)
    } catch {
      // 用量记不上不能影响调用本身
    }
  }

  async function run<C extends AiCapability>(
    capability: C,
    request: AiRequestOf[C],
    callOptions: AiCallOptions,
  ): Promise<AiCallResult<AiResultOf[C]>> {
    const switches = await options.switches({ tenantId: callOptions.tenantId })
    if (!switches.systemEnabled) return { status: 'disabled', reason: 'system' }
    if (!switches.tenantEnabled) return { status: 'disabled', reason: 'tenant' }

    if (options.registry.list().length === 0)
      return { status: 'unavailable', reason: 'no_provider' }

    const candidates = candidatesFor(options.registry, capability, options, callOptions)
    if (candidates.length === 0) return { status: 'unavailable', reason: 'no_capability' }

    let last: AiCallResult<AiResultOf[C]> = { status: 'disabled', reason: 'provider' }
    for (const provider of candidates) {
      const startedAt = now()
      const attempt = await withTimeout(
        (signal) =>
          invoke(provider, capability, request, {
            tenantId: callOptions.tenantId,
            ...(callOptions.userId ? { userId: callOptions.userId } : {}),
            signal,
          }),
        timeoutMs,
      )
      const elapsedMs = now() - startedAt
      const finish = (status: AiCallStatus) =>
        record({
          capability,
          provider: provider.id,
          tenantId: callOptions.tenantId,
          status,
          elapsedMs,
          at: new Date(startedAt),
        })

      if (attempt.status === 'timeout') {
        finish('timeout')
        last = { status: 'timeout', provider: provider.id, elapsedMs }
        continue
      }
      if (attempt.status === 'error') {
        finish('failed')
        last = { status: 'failed', provider: provider.id, message: attempt.message, elapsedMs }
        continue
      }
      if (attempt.value.status === 'not_enabled') {
        finish('disabled')
        last = { status: 'disabled', reason: 'provider' }
        continue
      }
      if (attempt.value.status === 'error') {
        finish('failed')
        last = {
          status: 'failed',
          provider: provider.id,
          message: attempt.value.message,
          elapsedMs,
        }
        continue
      }
      finish('ok')
      return {
        status: 'ok',
        provider: provider.id,
        value: attempt.value.value,
        elapsedMs,
      }
    }
    return last
  }

  return { call: run }
}
