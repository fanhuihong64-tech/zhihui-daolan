import { readFileSync, writeFileSync } from 'node:fs'
import {
  type CustomizePatch,
  customizeLayers,
  packageDeviceSchema,
  packageTerminalConfigSchema,
  resolveCustomization,
  toPackageTerminal,
} from '@zhijing/contract'
import { DEFAULT_CATEGORIES, DEFAULT_TERMINAL, pickTerminal } from '@zhijing/pack'
import { describe, expect, it } from 'vitest'

/**
 * 终端定制测试向量（docs/内容包格式.md §5.3）：五层方案 → 清单 terminal（公共）+ 每个设备层的 terminal（与公共不同才有）
 * → 终端按「设备层有就整体用它，否则用清单的」选用。Node 在这里重算并比对；Kotlin（TerminalCustomizationTest）读同一份文件，
 * 校验能解析 expected 里的每个 terminal、并按 pickTerminal 规则选出 effective。
 * 重新生成：UPDATE_VECTORS=1 pnpm --filter @zhijing/package-build test terminal-custom
 */
const FILE = new URL('./vectors/terminal-custom-v1.json', import.meta.url)

interface VectorInput {
  ctx: { languages: string[]; defaultLanguage: string }
  templateId: string | null
  project: CustomizePatch | null
  groups: Array<{ id: string; deviceIds: string[]; patch: CustomizePatch }>
  devices: Array<{ id: string; patch: CustomizePatch }>
  slots: Array<{ id: string; deviceIds: string[] }>
}

/** 输入里的设备、设备组、设备位 ID 都是虚构的测试值 */
const INPUT: VectorInput = {
  ctx: { languages: ['zh-Hans', 'en', 'ja', 'ko'], defaultLanguage: 'zh-Hans' },
  templateId: 'day-light',
  project: {
    'theme.brandColor': '#2B5F92',
    'idle.homeSeconds': 90,
    categories: [
      { key: 'toilet', enabled: true, name: '卫生间' },
      { key: 'scenic', enabled: true, name: null },
      { key: 'venue', enabled: true, name: null },
      { key: 'service', enabled: true, name: null },
      { key: 'food', enabled: false, name: null },
      { key: 'transport', enabled: true, name: null },
    ],
    'sound.periods': [{ from: '08:00', to: '18:00', percent: 60 }],
    'sound.otherPercent': 0,
  },
  groups: [
    {
      id: '019a0000-0000-7000-8000-00000000a001',
      deviceIds: ['019a0000-0000-7000-8000-00000000d002', '019a0000-0000-7000-8000-00000000d003'],
      patch: { 'theme.mode': 'timed', 'theme.lightFrom': '07:30', 'theme.darkFrom': '18:00' },
    },
    {
      id: '019a0000-0000-7000-8000-00000000a002',
      deviceIds: ['019a0000-0000-7000-8000-00000000d003'],
      patch: { 'layout.portrait': 'large', 'a11y.largeText': true, 'theme.mode': 'dark' },
    },
  ],
  devices: [
    {
      id: '019a0000-0000-7000-8000-00000000d003',
      patch: { 'idle.homeSeconds': 120, 'power.enabled': true, 'power.offWeekdays': [1] },
    },
  ],
  slots: [
    {
      id: '019a0000-0000-7000-8000-00000000b001',
      deviceIds: ['019a0000-0000-7000-8000-00000000d001'],
    },
    {
      id: '019a0000-0000-7000-8000-00000000b002',
      deviceIds: ['019a0000-0000-7000-8000-00000000d002'],
    },
    {
      id: '019a0000-0000-7000-8000-00000000b003',
      deviceIds: ['019a0000-0000-7000-8000-00000000d003'],
    },
    { id: '019a0000-0000-7000-8000-00000000b004', deviceIds: [] },
  ],
}

function compute(input: VectorInput) {
  const ctx = { categories: DEFAULT_CATEGORIES, ...input.ctx }
  const base = { templateId: input.templateId, project: input.project }
  const common = toPackageTerminal(resolveCustomization(customizeLayers(base)).values, ctx)
  const layers = input.slots.map((slot) => {
    const deviceId = [...slot.deviceIds].sort().at(-1)
    const groups = input.groups
      .filter((g) => deviceId && g.deviceIds.includes(deviceId))
      .map((g) => ({ id: g.id, patch: g.patch }))
    const device = input.devices.find((d) => d.id === deviceId)
    const own =
      deviceId && (groups.length || device)
        ? toPackageTerminal(
            resolveCustomization(
              customizeLayers({
                ...base,
                groups,
                device: device ? { id: device.id, patch: device.patch } : null,
              }),
            ).values,
            ctx,
          )
        : null
    const terminal = own && JSON.stringify(own) !== JSON.stringify(common) ? own : undefined
    return {
      slotId: slot.id,
      ...(terminal ? { terminal } : {}),
      effective: pickTerminal({ terminal: common }, { terminal }),
    }
  })
  return { common, layers }
}

describe('终端定制测试向量', () => {
  if (process.env.UPDATE_VECTORS)
    writeFileSync(FILE, `${JSON.stringify({ input: INPUT, expected: compute(INPUT) }, null, 2)}\n`)
  const vector = JSON.parse(readFileSync(FILE, 'utf8')) as {
    input: VectorInput
    expected: ReturnType<typeof compute>
  }

  it('重算结果与向量逐字节一致', () => {
    expect(JSON.stringify(compute(vector.input))).toBe(JSON.stringify(vector.expected))
  })

  it('向量里每个 terminal 都能被清单 / 设备层契约解析', () => {
    expect(packageTerminalConfigSchema.safeParse(vector.expected.common).success).toBe(true)
    for (const l of vector.expected.layers) {
      expect(
        packageDeviceSchema.safeParse({
          deviceId: null,
          slotName: null,
          hereSpaceId: null,
          hereX: null,
          hereY: null,
          headingDeg: null,
          diagonalInches: null,
          bottomHeightMm: null,
          slotId: l.slotId,
          ...(l.terminal ? { terminal: l.terminal } : {}),
        }).success,
      ).toBe(true)
    }
  })

  it('选用规则：只在设备组 / 单台层的设备位带 terminal；后建的组与单台覆盖前面的', () => {
    const [s1, s2, s3, s4] = vector.expected.layers
    expect(s1?.terminal).toBeUndefined()
    expect(s4?.terminal).toBeUndefined()
    expect(s1?.effective).toEqual(vector.expected.common)
    expect(s2?.terminal?.themeSchedule).toEqual({ lightFrom: '07:30', darkFrom: '18:00' })
    expect(s3?.terminal).toMatchObject({
      theme: 'dark',
      themeSchedule: null,
      layoutPortrait: 'large',
      idleHomeSeconds: 120,
      power: { on: '07:30', off: '22:00', offWeekdays: [1] },
    })
    expect(vector.expected.common).toMatchObject({ theme: 'light', idleHomeSeconds: 90 })
    expect(vector.expected.common.categories.map((c) => c.key)).toEqual([
      'toilet',
      'scenic',
      'venue',
      'service',
      'transport',
    ])
  })

  it('没有任何定制时，基础字段与内容包默认一致', () => {
    const { common } = compute({
      ...INPUT,
      templateId: null,
      project: null,
      groups: [],
      devices: [],
    })
    for (const key of Object.keys(DEFAULT_TERMINAL) as Array<keyof typeof DEFAULT_TERMINAL>)
      expect(common[key], key).toEqual(DEFAULT_TERMINAL[key])
  })
})
