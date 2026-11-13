import { describe, expect, it, vi } from 'vitest'
import {
  type AiProvider,
  type AiSwitches,
  type AiUsageRecord,
  createAiGateway,
  createAiRegistry,
  createEmptyProvider,
} from '../src/index.js'

const ON: AiSwitches = { systemEnabled: true, tenantEnabled: true, enabled: true }

function textProvider(id: string, generateText: AiProvider['generateText']): AiProvider {
  return { id, label: id, capabilities: ['text'], generateText }
}

describe('调用入口：开关', () => {
  it('系统总开关关着直接返回未启用，不调提供者', async () => {
    const generateText = vi.fn(async () => ({ status: 'ok' as const, value: { text: 'x' } }))
    const gateway = createAiGateway({
      registry: createAiRegistry([textProvider('alpha', generateText)]),
      switches: () => ({ systemEnabled: false, tenantEnabled: true, enabled: false }),
    })
    await expect(gateway.call('text', { prompt: '你好' }, { tenantId: 't1' })).resolves.toEqual({
      status: 'disabled',
      reason: 'system',
    })
    expect(generateText).not.toHaveBeenCalled()
  })

  it('租户开关关着直接返回未启用，不调提供者', async () => {
    const generateText = vi.fn(async () => ({ status: 'ok' as const, value: { text: 'x' } }))
    const gateway = createAiGateway({
      registry: createAiRegistry([textProvider('alpha', generateText)]),
      switches: () => ({ systemEnabled: true, tenantEnabled: false, enabled: false }),
    })
    await expect(gateway.call('text', { prompt: '你好' }, { tenantId: 't1' })).resolves.toEqual({
      status: 'disabled',
      reason: 'tenant',
    })
    expect(generateText).not.toHaveBeenCalled()
  })

  it('开关按调用时的租户现读，不缓存', async () => {
    const seen: string[] = []
    const gateway = createAiGateway({
      registry: createAiRegistry([
        textProvider('alpha', async () => ({ status: 'ok', value: { text: 'x' } })),
      ]),
      switches: ({ tenantId }) => {
        seen.push(tenantId)
        return tenantId === 't1'
          ? ON
          : { systemEnabled: true, tenantEnabled: false, enabled: false }
      },
    })
    await gateway.call('text', { prompt: 'a' }, { tenantId: 't1' })
    await gateway.call('text', { prompt: 'b' }, { tenantId: 't2' })
    expect(seen).toEqual(['t1', 't2'])
  })
})

describe('调用入口：提供者与降级', () => {
  it('没有注册提供者时返回不可用', async () => {
    const gateway = createAiGateway({ registry: createAiRegistry(), switches: () => ON })
    await expect(gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })).resolves.toEqual({
      status: 'unavailable',
      reason: 'no_provider',
    })
  })

  it('有提供者但都不具备这类能力时返回不可用', async () => {
    const gateway = createAiGateway({
      registry: createAiRegistry([
        {
          id: 'speech-only',
          label: '只有语音',
          capabilities: ['speech'],
          synthesizeSpeech: async () => ({ status: 'not_enabled' }),
        },
      ]),
      switches: () => ON,
    })
    await expect(gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })).resolves.toEqual({
      status: 'unavailable',
      reason: 'no_capability',
    })
  })

  it('成功时返回提供者、结果与耗时', async () => {
    let clock = 100
    const gateway = createAiGateway({
      registry: createAiRegistry([
        textProvider('alpha', async () => ({ status: 'ok', value: { text: '你好' } })),
      ]),
      switches: () => ON,
      now: () => (clock += 7),
    })
    await expect(gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })).resolves.toEqual({
      status: 'ok',
      provider: 'alpha',
      value: { text: '你好' },
      elapsedMs: 7,
    })
  })

  it('第一个提供者失败时按降级顺序换下一个', async () => {
    const gateway = createAiGateway({
      registry: createAiRegistry([
        textProvider('broken', async () => ({ status: 'error', message: '连不上' })),
        textProvider('backup', async () => ({ status: 'ok', value: { text: '备用' } })),
      ]),
      switches: () => ON,
      provider: 'broken',
      fallbacks: ['backup'],
    })
    await expect(gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })).resolves.toMatchObject({
      status: 'ok',
      provider: 'backup',
      value: { text: '备用' },
    })
  })

  it('本次指定的提供者优先于网关默认，降级顺序也按本次在前', async () => {
    const registry = createAiRegistry([
      textProvider('default', async () => ({ status: 'ok', value: { text: '默认' } })),
      textProvider('chosen', async () => ({ status: 'error', message: '坏了' })),
      textProvider('other', async () => ({ status: 'ok', value: { text: '另一个' } })),
    ])
    const withDefault = createAiGateway({ registry, switches: () => ON, provider: 'default' })
    await expect(
      withDefault.call('text', { prompt: 'x' }, { tenantId: 't1', provider: 'chosen' }),
    ).resolves.toMatchObject({ status: 'ok', provider: 'default' })

    const noDefault = createAiGateway({ registry, switches: () => ON })
    await expect(
      noDefault.call(
        'text',
        { prompt: 'x' },
        { tenantId: 't1', provider: 'chosen', fallbacks: ['other'] },
      ),
    ).resolves.toMatchObject({ status: 'ok', provider: 'other' })
  })

  it('提供者返回未配置时按未启用处理，仍会尝试下一个', async () => {
    const gateway = createAiGateway({
      registry: createAiRegistry([
        createEmptyProvider(),
        textProvider('alpha', async () => ({ status: 'ok', value: { text: '有内容' } })),
      ]),
      switches: () => ON,
      provider: 'empty',
    })
    await expect(gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })).resolves.toMatchObject({
      status: 'ok',
      provider: 'alpha',
    })
  })

  it('全部失败时返回最后一次失败，不抛错', async () => {
    const gateway = createAiGateway({
      registry: createAiRegistry([
        textProvider('first', async () => ({ status: 'error', message: '一' })),
        textProvider('second', async () => ({ status: 'error', message: '二' })),
      ]),
      switches: () => ON,
    })
    await expect(gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })).resolves.toMatchObject({
      status: 'failed',
      provider: 'second',
      message: '二',
    })
  })
})

describe('调用入口：超时与异常', () => {
  it('超时返回 timeout，并取消信号', async () => {
    let aborted = false
    const gateway = createAiGateway({
      registry: createAiRegistry([
        textProvider(
          'slow',
          (_, context) =>
            new Promise((_, reject) => {
              context.signal.addEventListener('abort', () => {
                aborted = true
                reject(new Error('aborted'))
              })
            }),
        ),
      ]),
      switches: () => ON,
      timeoutMs: 10,
    })
    await expect(gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })).resolves.toMatchObject({
      status: 'timeout',
      provider: 'slow',
    })
    expect(aborted).toBe(true)
  })

  it('提供者不理会取消信号也按时返回超时', async () => {
    const gateway = createAiGateway({
      registry: createAiRegistry([textProvider('hang', () => new Promise(() => {}))]),
      switches: () => ON,
      timeoutMs: 10,
    })
    await expect(gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })).resolves.toMatchObject({
      status: 'timeout',
    })
  })

  it('超时后降级到下一个提供者', async () => {
    const gateway = createAiGateway({
      registry: createAiRegistry([
        textProvider('slow', () => new Promise(() => {})),
        textProvider('fast', async () => ({ status: 'ok', value: { text: '快' } })),
      ]),
      switches: () => ON,
      provider: 'slow',
      fallbacks: ['fast'],
      timeoutMs: 10,
    })
    await expect(gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })).resolves.toMatchObject({
      status: 'ok',
      provider: 'fast',
    })
  })

  it('提供者抛异常时归一为失败状态', async () => {
    const gateway = createAiGateway({
      registry: createAiRegistry([
        textProvider('throws', async () => {
          throw new Error('炸了')
        }),
      ]),
      switches: () => ON,
    })
    await expect(gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })).resolves.toMatchObject({
      status: 'failed',
      provider: 'throws',
      message: '炸了',
    })
  })
})

describe('调用入口：用量计数钩子', () => {
  it('每次真正调用都记一条，含失败与超时', async () => {
    const usage: AiUsageRecord[] = []
    const gateway = createAiGateway({
      registry: createAiRegistry([
        textProvider('broken', async () => ({ status: 'error', message: '一' })),
        textProvider('slow', () => new Promise(() => {})),
      ]),
      switches: () => ON,
      timeoutMs: 10,
      onUsage: (record) => usage.push(record),
    })
    await gateway.call('text', { prompt: 'x' }, { tenantId: 't1', userId: 'u1' })
    expect(usage.map((u) => [u.provider, u.status, u.capability, u.tenantId])).toEqual([
      ['broken', 'failed', 'text', 't1'],
      ['slow', 'timeout', 'text', 't1'],
    ])
    expect(usage[0]?.at).toBeInstanceOf(Date)
  })

  it('开关关闭时不记用量（没有真正调用）', async () => {
    const usage: AiUsageRecord[] = []
    const gateway = createAiGateway({
      registry: createAiRegistry([createEmptyProvider()]),
      switches: () => ({ systemEnabled: false, tenantEnabled: false, enabled: false }),
      onUsage: (record) => usage.push(record),
    })
    await gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })
    expect(usage).toEqual([])
  })

  it('钩子自己抛错不影响调用结果', async () => {
    const gateway = createAiGateway({
      registry: createAiRegistry([
        textProvider('alpha', async () => ({ status: 'ok', value: { text: '好' } })),
      ]),
      switches: () => ON,
      onUsage: () => {
        throw new Error('统计服务挂了')
      },
    })
    await expect(gateway.call('text', { prompt: 'x' }, { tenantId: 't1' })).resolves.toMatchObject({
      status: 'ok',
      value: { text: '好' },
    })
  })
})
