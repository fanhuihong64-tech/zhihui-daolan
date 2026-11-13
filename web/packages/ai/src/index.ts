/**
 * @zhijing/ai：AI 底层框架骨架，默认关闭、不接任何模型。
 * 用法：createAiRegistry([provider]) → createAiGateway({ registry, switches, onUsage }) → gateway.call('text', …)。
 * 接入新能力只需实现 AiProvider 并注册；开关、超时、降级、用量计数都由网关统一处理。
 */
export { createEmptyProvider, EMPTY_PROVIDER_ID } from './empty-provider.js'
export {
  type AiCallOptions,
  type AiCallResult,
  type AiCallStatus,
  type AiGateway,
  type AiGatewayOptions,
  type AiUsageRecord,
  createAiGateway,
} from './gateway.js'
export {
  type AiRegistry,
  AiRegistryError,
  assertProvider,
  createAiRegistry,
} from './registry.js'
export {
  type AiSwitches,
  resolveAiSwitches,
  systemAiEnabled,
  tenantAiEnabled,
} from './settings.js'
export type {
  AiCallContext,
  AiEmbeddingRequest,
  AiEmbeddingResult,
  AiProvider,
  AiProviderOutcome,
  AiRequestOf,
  AiResultOf,
  AiSpeechFormat,
  AiSpeechRequest,
  AiSpeechResult,
  AiTextRequest,
  AiTextResult,
} from './types.js'
