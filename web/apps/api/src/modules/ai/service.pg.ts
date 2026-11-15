/**
 * AI 框架状态（只读）：系统总开关读平台设定值 ai.enabled，租户开关读会话里的功能包 ai。
 * 只回答「开没开、注册了几个提供者」，不调模型、不读密钥。
 */
import { type AiRegistry, resolveAiSwitches } from '@zhijing/ai'
import { AI_SYSTEM_SETTING_KEY, type AiStatus, type Feature } from '@zhijing/contract'
import { type Database, eq, platformSettings, withTenant } from '@zhijing/db'

export interface AiStatusActor {
  tenantId: string
  features: ReadonlySet<Feature>
}

export class AiStatusService {
  readonly #db: Database
  readonly #registry: AiRegistry

  constructor(options: { db: Database; registry: AiRegistry }) {
    this.#db = options.db
    this.#registry = options.registry
  }

  async status(actor: AiStatusActor): Promise<AiStatus> {
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, AI_SYSTEM_SETTING_KEY)),
    )
    const switches = resolveAiSwitches({ system: row?.value, tenantFeatures: actor.features })
    const providers = this.#registry.list().map((provider) => ({
      id: provider.id,
      label: provider.label,
      capabilities: [...provider.capabilities],
    }))
    return {
      enabled: switches.enabled,
      systemEnabled: switches.systemEnabled,
      tenantEnabled: switches.tenantEnabled,
      providerCount: providers.length,
      providers,
    }
  }
}
