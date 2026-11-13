/**
 * 提供者注册表：按名字注册 / 取用 / 列出，注册时校验声明与实现一致。
 * 进程内一张表；以后接大脑、语音、讲解生成，各写一个提供者注册进来即可。
 */
import type { AiCapability } from '@zhijing/contract'
import type { AiProvider } from './types.js'

const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/

export class AiRegistryError extends Error {
  override readonly name = 'AiRegistryError'
}

export interface AiRegistry {
  /** 注册一个提供者；名字重复、声明与实现不一致时抛 AiRegistryError */
  register(provider: AiProvider): void
  get(id: string): AiProvider | undefined
  has(id: string): boolean
  /** 按注册顺序列出全部提供者 */
  list(): readonly AiProvider[]
  /** 具备某类能力的提供者，按注册顺序 */
  listFor(capability: AiCapability): readonly AiProvider[]
}

/** 声明与实现必须一一对应：声明了 text 就得有 generateText，写了方法就得声明能力。 */
const METHODS: readonly [AiCapability, keyof AiProvider][] = [
  ['text', 'generateText'],
  ['embedding', 'embed'],
  ['speech', 'synthesizeSpeech'],
]

export function assertProvider(provider: AiProvider): void {
  if (!PROVIDER_ID_PATTERN.test(provider.id))
    throw new AiRegistryError(
      `提供者名字不合法：${provider.id}（小写字母开头，2–40 位字母数字与连字符）`,
    )
  if (!provider.label.trim()) throw new AiRegistryError(`提供者 ${provider.id} 缺少中文名`)
  if (provider.capabilities.length === 0)
    throw new AiRegistryError(`提供者 ${provider.id} 至少要声明一类能力`)
  if (new Set(provider.capabilities).size !== provider.capabilities.length)
    throw new AiRegistryError(`提供者 ${provider.id} 重复声明了同一类能力`)
  for (const capability of provider.capabilities) {
    const method = METHODS.find(([c]) => c === capability)?.[1]
    if (!method || typeof provider[method] !== 'function')
      throw new AiRegistryError(`提供者 ${provider.id} 声明了 ${capability}，但没有实现对应方法`)
  }
  for (const [capability, method] of METHODS) {
    if (typeof provider[method] === 'function' && !provider.capabilities.includes(capability))
      throw new AiRegistryError(
        `提供者 ${provider.id} 实现了 ${method}，但没声明 ${capability} 能力`,
      )
  }
}

export function createAiRegistry(initial: readonly AiProvider[] = []): AiRegistry {
  const providers = new Map<string, AiProvider>()
  const registry: AiRegistry = {
    register(provider) {
      assertProvider(provider)
      if (providers.has(provider.id)) throw new AiRegistryError(`提供者 ${provider.id} 已注册`)
      providers.set(provider.id, provider)
    },
    get: (id) => providers.get(id),
    has: (id) => providers.has(id),
    list: () => [...providers.values()],
    listFor: (capability) =>
      [...providers.values()].filter((provider) => provider.capabilities.includes(capability)),
  }
  for (const provider of initial) registry.register(provider)
  return registry
}
