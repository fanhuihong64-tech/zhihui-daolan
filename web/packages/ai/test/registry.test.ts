import { describe, expect, it } from 'vitest'
import {
  type AiProvider,
  AiRegistryError,
  createAiRegistry,
  createEmptyProvider,
} from '../src/index.js'

function textProvider(id: string): AiProvider {
  return {
    id,
    label: `提供者 ${id}`,
    capabilities: ['text'],
    generateText: async () => ({ status: 'ok', value: { text: id } }),
  }
}

describe('提供者注册表', () => {
  it('按名字注册、取用、列出，保持注册顺序', () => {
    const registry = createAiRegistry()
    registry.register(textProvider('alpha'))
    registry.register(textProvider('beta'))
    expect(registry.has('alpha')).toBe(true)
    expect(registry.get('alpha')?.label).toBe('提供者 alpha')
    expect(registry.get('nope')).toBeUndefined()
    expect(registry.list().map((p) => p.id)).toEqual(['alpha', 'beta'])
  })

  it('按能力过滤', () => {
    const registry = createAiRegistry([
      textProvider('alpha'),
      createEmptyProvider(),
      {
        id: 'speech-only',
        label: '只有语音',
        capabilities: ['speech'],
        synthesizeSpeech: async () => ({ status: 'not_enabled' }),
      },
    ])
    expect(registry.listFor('text').map((p) => p.id)).toEqual(['alpha', 'empty'])
    expect(registry.listFor('speech').map((p) => p.id)).toEqual(['empty', 'speech-only'])
    expect(registry.listFor('embedding').map((p) => p.id)).toEqual(['empty'])
  })

  it('重名注册直接报错，不悄悄覆盖', () => {
    const registry = createAiRegistry([textProvider('alpha')])
    expect(() => registry.register(textProvider('alpha'))).toThrow(AiRegistryError)
  })

  it('名字不合法、没有中文名、没声明能力都拒绝注册', () => {
    expect(() => createAiRegistry([textProvider('Alpha')])).toThrow(/名字不合法/)
    expect(() => createAiRegistry([textProvider('a')])).toThrow(/名字不合法/)
    expect(() =>
      createAiRegistry([{ ...textProvider('alpha'), label: '  ' } satisfies AiProvider]),
    ).toThrow(/缺少中文名/)
    expect(() =>
      createAiRegistry([{ id: 'alpha', label: '空', capabilities: [] } satisfies AiProvider]),
    ).toThrow(/至少要声明一类能力/)
  })

  it('声明了能力却没实现、实现了却没声明，都拒绝注册', () => {
    expect(() =>
      createAiRegistry([
        { id: 'alpha', label: '没实现', capabilities: ['text'] } satisfies AiProvider,
      ]),
    ).toThrow(/没有实现对应方法/)
    expect(() =>
      createAiRegistry([
        {
          id: 'alpha',
          label: '多写了方法',
          capabilities: ['text'],
          generateText: textProvider('alpha').generateText,
          embed: async () => ({ status: 'not_enabled' }),
        } satisfies AiProvider,
      ]),
    ).toThrow(/没声明 embedding 能力/)
  })

  it('重复声明同一类能力拒绝注册', () => {
    expect(() =>
      createAiRegistry([
        { ...textProvider('alpha'), capabilities: ['text', 'text'] } satisfies AiProvider,
      ]),
    ).toThrow(/重复声明/)
  })
})
