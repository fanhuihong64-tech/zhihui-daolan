/**
 * 开关解析：系统级看平台设定值 ai.enabled，租户级看功能包 ai，两个都开才启用。
 * 默认关闭；设定值缺失或格式不对一律按关处理，不抛错。
 */
import { AI_TENANT_FEATURE } from '@zhijing/contract'

export interface AiSwitches {
  systemEnabled: boolean
  tenantEnabled: boolean
  /** 两个都开才为 true；调用入口只看它 */
  enabled: boolean
}

/** 系统设定值：{ enabled: boolean }；也接受裸布尔，方便测试与运维手填。缺省为关。 */
export function systemAiEnabled(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (value && typeof value === 'object' && 'enabled' in value)
    return (value as { enabled?: unknown }).enabled === true
  return false
}

/** 租户级：features 里有没有 ai 功能包。 */
export function tenantAiEnabled(features: Iterable<string>): boolean {
  for (const feature of features) if (feature === AI_TENANT_FEATURE) return true
  return false
}

export function resolveAiSwitches(input: {
  system: unknown
  tenantFeatures: Iterable<string>
}): AiSwitches {
  const systemEnabled = systemAiEnabled(input.system)
  const tenantEnabled = tenantAiEnabled(input.tenantFeatures)
  return { systemEnabled, tenantEnabled, enabled: systemEnabled && tenantEnabled }
}
