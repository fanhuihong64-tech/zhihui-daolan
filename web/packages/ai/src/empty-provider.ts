/**
 * 内置空提供者：不联网、不花钱，只回答「未启用」。
 * 用在单测与「框架已接上但还没有真提供者」的占位；注册后开关打开也不会产出内容。
 */
import type { AiProvider } from './types.js'

export const EMPTY_PROVIDER_ID = 'empty'

export function createEmptyProvider(): AiProvider {
  const notEnabled = async () => ({ status: 'not_enabled' as const })
  return {
    id: EMPTY_PROVIDER_ID,
    label: '空提供者（未启用）',
    capabilities: ['text', 'embedding', 'speech'],
    generateText: notEnabled,
    embed: notEnabled,
    synthesizeSpeech: notEnabled,
  }
}
