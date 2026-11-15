import { describe, expect, it } from 'vitest'
import {
  createAiGateway,
  createAiRegistry,
  createEmptyProvider,
  EMPTY_PROVIDER_ID,
} from '../src/index.js'

describe('空提供者', () => {
  it('三类能力都只回答「未启用」，不产出内容', async () => {
    const provider = createEmptyProvider()
    expect(provider.id).toBe(EMPTY_PROVIDER_ID)
    expect(provider.capabilities).toEqual(['text', 'embedding', 'speech'])
    const context = { tenantId: 't1', signal: new AbortController().signal }
    await expect(provider.generateText?.({ prompt: 'x' }, context)).resolves.toEqual({
      status: 'not_enabled',
    })
    await expect(provider.embed?.({ texts: ['x'] }, context)).resolves.toEqual({
      status: 'not_enabled',
    })
    await expect(provider.synthesizeSpeech?.({ text: 'x' }, context)).resolves.toEqual({
      status: 'not_enabled',
    })
  })

  it('注册后开关打开，调用入口返回「未启用·提供者」而不是报错', async () => {
    const gateway = createAiGateway({
      registry: createAiRegistry([createEmptyProvider()]),
      switches: () => ({ systemEnabled: true, tenantEnabled: true, enabled: true }),
    })
    await expect(gateway.call('speech', { text: '你好' }, { tenantId: 't1' })).resolves.toEqual({
      status: 'disabled',
      reason: 'provider',
    })
  })
})
