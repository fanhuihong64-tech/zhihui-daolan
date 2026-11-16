// @vitest-environment jsdom

import type { PoiType, ProjectLanguage } from '@zhijing/contract'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TypeNamesPanel } from '../src/pages/content/type-names.tsx'

/**
 * 类型名称块：缺译计数、只中文时的空状态、失焦保存失败回退、Enter 跳下一行。
 * 与 test/objects 同一做法：jsdom + react-dom/client，不引 @testing-library（admin 没装）。
 */
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const enOnly = [
  { lang: 'zh-Hans', enabled: true },
  { lang: 'en', enabled: true },
] as unknown as ProjectLanguage[]

const fourLangs = [
  { lang: 'zh-Hans', enabled: true },
  { lang: 'en', enabled: true },
  { lang: 'ja', enabled: true },
  { lang: 'ko', enabled: true },
] as unknown as ProjectLanguage[]

const sevenLangs = [
  { lang: 'zh-Hans', enabled: true },
  { lang: 'en', enabled: true },
  { lang: 'ja', enabled: true },
  { lang: 'ko', enabled: true },
  { lang: 'fr', enabled: true },
  { lang: 'de', enabled: true },
  { lang: 'es', enabled: true },
] as unknown as ProjectLanguage[]

const types = [
  { id: 't1', name: { zh: '景点', en: 'Scenic' }, iconKey: 'ic_poi_scenic' },
  { id: 't2', name: { zh: '停车场' } },
] as unknown as PoiType[]

const baseProps = {
  pending: false,
  canEdit: true,
  canAddLanguage: true,
  onAddLanguage: () => {},
  onRetry: () => {},
}

let container: HTMLDivElement
let root: Root

function render(overrides: Partial<Parameters<typeof TypeNamesPanel>[0]> = {}) {
  act(() =>
    root.render(
      h(TypeNamesPanel, {
        types,
        languages: enOnly,
        onSave: async () => {},
        ...baseProps,
        ...overrides,
      }),
    ),
  )
}

function setValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const inputs = () => [...container.querySelectorAll<HTMLInputElement>('input')]

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('类型名称块', () => {
  it('只启用中文时就地一句话 +「添加语种」按钮，不给空表格', () => {
    render({ languages: [{ lang: 'zh-Hans', enabled: true }] as unknown as ProjectLanguage[] })
    expect(container.textContent).toContain('现在只启用中文')
    expect(container.textContent).toContain('添加语种')
    expect(inputs()).toHaveLength(0)
  })

  it('卡头显示缺译数，填满的行不算', () => {
    render()
    const head = container.textContent ?? ''
    expect(head).toContain('缺')
    expect(head).toContain('1')
    expect(inputs().map((i) => i.value)).toEqual(['Scenic', ''])
  })

  it('失焦保存失败：格子退回上一次存下的名字，并显示失败形态', async () => {
    const onSave = vi.fn(async () => {
      throw new Error('保存失败')
    })
    render({ onSave })
    const input = inputs()[0] as HTMLInputElement
    act(() => setValue(input, 'Attraction'))
    await act(async () => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith(types[0], 'en', 'Attraction')
    expect(input.value).toBe('Scenic')
    const cell = input.closest<HTMLElement>('.zj-type-name-cell')
    expect(cell?.getAttribute('data-status')).toBe('error')
  })

  it('失焦保存成功：保留新值并显示已存', async () => {
    const onSave = vi.fn(async () => {})
    render({ onSave })
    const input = inputs()[0] as HTMLInputElement
    act(() => setValue(input, ' Attraction '))
    await act(async () => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(onSave).toHaveBeenCalledWith(types[0], 'en', ' Attraction ')
    expect(input.value).toBe('Attraction')
    expect(input.closest<HTMLElement>('.zj-type-name-cell')?.getAttribute('data-status')).toBe(
      'saved',
    )
  })

  it('值没变时失焦不发请求', async () => {
    const onSave = vi.fn(async () => {})
    render({ onSave })
    const input = inputs()[0] as HTMLInputElement
    await act(async () => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(onSave).not.toHaveBeenCalled()
  })

  it('1440 宽（块 1112）四语种：一行一个类型 + 列头，语种格 ≥200px 不换卡', () => {
    render({
      languages: fourLangs,
      blockWidth: 1112,
      types: [{ id: 't1', name: { zh: '景点', en: 'Scenic', ja: '名所' } }] as unknown as PoiType[],
    })
    const list = container.querySelector<HTMLElement>('.zj-type-names__list')
    expect(list?.getAttribute('data-layout')).toBe('row')
    expect(container.querySelector('.zj-type-names__head')).not.toBeNull()
    const cells = [...container.querySelectorAll<HTMLElement>('.zj-type-name-cell')]
    expect(cells).toHaveLength(3)
    // 行式的语种由列头说明，格内标签仍在 DOM 里但 CSS 隐藏
    expect(cells.map((c) => c.querySelector('.zj-type-name-cell__lang')?.textContent)).toEqual([
      '英文',
      '日文',
      '韩文',
    ])
  })

  it('窄块（358）四语种：换成一类型一张卡，语种标签挪到每格左边', () => {
    render({
      languages: fourLangs,
      blockWidth: 358,
      types: [{ id: 't1', name: { zh: '景点', en: 'Scenic', ja: '名所' } }] as unknown as PoiType[],
    })
    const list = container.querySelector<HTMLElement>('.zj-type-names__list')
    expect(list?.getAttribute('data-layout')).toBe('cards')
    expect(container.querySelector('.zj-type-names__head')).toBeNull()
    const cells = [...container.querySelectorAll<HTMLElement>('.zj-type-name-cell')]
    expect(cells).toHaveLength(3)
    expect(cells.map((c) => c.querySelector('.zj-type-name-cell__lang')?.textContent)).toEqual([
      '英文',
      '日文',
      '韩文',
    ])
  })

  it('1440 宽但启用七个语种（6 个可编辑）：放不下行式，自动换卡片且不丢格', () => {
    render({
      languages: sevenLangs,
      blockWidth: 1112,
      types: [
        { id: 't1', name: { zh: '景点', en: 'Scenic', ja: '名所', ko: '명소' } },
      ] as unknown as PoiType[],
    })
    expect(container.querySelector('.zj-type-names__list')?.getAttribute('data-layout')).toBe(
      'cards',
    )
    expect(container.querySelector('.zj-type-names__head')).toBeNull()
    expect(inputs()).toHaveLength(6)
  })

  it('Enter 跳到下一行同语种格', () => {
    render()
    const [first, second] = inputs()
    act(() => first?.focus())
    act(() => {
      first?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      )
    })
    expect(document.activeElement).toBe(second)
  })
})
