// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Poi, PoiType } from '@zhijing/contract'
import { ToastProvider } from '@zhijing/ui'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 空间页分类（t3g）：多分类、删分类要问谁、介绍合成一段；
 * 以及「新建分类即时出现」——分类管理里回车建好，同一页的点位分类下拉与列表筛选不等后台刷新就有。
 */
const mocks = vi.hoisted(() => {
  const now = new Date().toISOString()
  const mk = (id: string, zh: string, sort: number) => ({
    id,
    tenantId: 't',
    projectId: 'p1',
    name: { zh },
    icon: null,
    iconKey: null,
    sort,
    poiCount: 0,
    version: 1,
    createdAt: now,
    updatedAt: now,
    createdBy: null,
    updatedBy: null,
  })
  let calls = 0
  return {
    mk,
    types: vi.fn(async () => {
      calls += 1
      // 第一次给现有分类；之后的后台刷新一直不回来——证明新分类不是靠刷新出现的
      if (calls === 1) return { items: [mk('a', '景点', 1)] }
      return new Promise<never>(() => {})
    }),
    createType: vi.fn(async ({ name }: { name: { zh: string } }) =>
      mk('00000000-0000-7000-8000-00000000000b', name.zh, 2),
    ),
  }
})

vi.mock('../src/api/client.ts', () => ({
  api: { poi: { types: mocks.types, createType: mocks.createType } },
  assetUrl: (id: string) => id,
}))

import { usePoiTypes } from '../src/api/queries.ts'
import { CategoryManager } from '../src/pages/space-editor/category-manager.tsx'
import { CategoryPicker } from '../src/pages/space-editor/category-picker.tsx'
import {
  deleteNeedsAsk,
  matchPoi,
  mergeIntro,
  onlyInType,
  poisInType,
  typeIdsOf,
  withType,
} from '../src/pages/space-editor/poi-categories.ts'
import { PoiListPane } from '../src/pages/space-editor/poi-list-pane.tsx'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const poi = (id: string, typeIds: string[], typeId: string | null = typeIds[0] ?? null) =>
  ({ id, name: { zh: id }, aliases: [], typeId, typeIds }) as unknown as Poi

describe('多分类与删分类', () => {
  it('typeIds 为准，旧数据只有 typeId 时按它算，去重', () => {
    expect(typeIdsOf(poi('x', ['a', 'b', 'a']))).toEqual(['a', 'b'])
    expect(typeIdsOf({ typeId: 'a' } as Poi)).toEqual(['a'])
    expect(typeIdsOf({ typeId: null, typeIds: [] } as unknown as Poi)).toEqual([])
  })
  it('空分类直接删；有点位时只问唯一分类是它的', () => {
    const pois = [poi('只在a', ['a']), poi('a和b', ['a', 'b']), poi('只在b', ['b'])]
    expect(poisInType(pois, 'a').map((p) => p.id)).toEqual(['只在a', 'a和b'])
    expect(onlyInType(pois, 'a').map((p) => p.id)).toEqual(['只在a'])
    expect(deleteNeedsAsk(pois, 'a')).toBe(true)
    expect(deleteNeedsAsk([poi('a和b', ['a', 'b'])], 'a')).toBe(false)
    expect(deleteNeedsAsk(pois, 'c')).toBe(false)
  })
  it('新分类按排序插进列表，同 id 替换', () => {
    const a = mocks.mk('a', '景点', 1) as PoiType
    const b = mocks.mk('b', '亲子', 0) as PoiType
    expect(withType([a], b).map((t) => t.id)).toEqual(['b', 'a'])
    expect(
      withType([a, b], { ...a, name: { zh: '名胜' } }).find((t) => t.id === 'a')?.name.zh,
    ).toBe('名胜')
  })
  it('介绍框：最长的一段为底，不重复的接在后面', () => {
    expect(mergeIntro({ body: '长长的正文', summary: '长长的正文', script: '' })).toBe('长长的正文')
    expect(mergeIntro({ body: '正文内容', summary: '简介', script: null })).toBe('正文内容\n\n简介')
  })
  it('拼音别名也能搜到', () => {
    const p = { name: { zh: '韶山烈士陵园' }, aliases: ['sslsly'] } as unknown as Poi
    expect(matchPoi(p, 'SSL')).toBe(true)
    expect(matchPoi(p, '陵园')).toBe(true)
    expect(matchPoi(p, '故居')).toBe(false)
  })
})

let container: HTMLDivElement
let root: Root

function setValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const NEW_ID = '00000000-0000-7000-8000-00000000000b'

/** 和空间页一样：分类管理、点位分类下拉、列表筛选都读同一个 usePoiTypes */
function Harness() {
  const types = usePoiTypes('p1').data ?? []
  return h(
    'div',
    null,
    h(CategoryManager, { projectId: 'p1', types, pois: [], canEdit: true, onBack: () => {} }),
    h('div', { 'data-testid': 'picker' }, [
      h(CategoryPicker, {
        key: 'picker',
        projectId: 'p1',
        types,
        // 点位已经勾着这个 id（例如刚在下拉里建好）：分类一进缓存，小标签就该出现
        value: [NEW_ID],
        onChange: () => {},
      }),
    ]),
    h('div', { 'data-testid': 'list' }, [
      h(PoiListPane, {
        key: 'list',
        pois: [poi('点1', ['a'])],
        types,
        filter: 'all',
        onFilter: () => {},
        onPick: () => {},
        onCategories: () => {},
        onIcons: () => {},
      }),
    ]),
  )
}

describe('新建分类即时出现', () => {
  it('分类管理回车建好：下拉小标签与分类管理立刻有它，不等后台刷新；还没点位的分类不进列表筛选', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await act(async () => {
      root.render(h(QueryClientProvider, { client: qc }, h(ToastProvider, null, h(Harness))))
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    const filter = () => container.querySelector('[data-testid="zj-poi-filter"]')?.textContent ?? ''
    const picker = () => container.querySelector('[data-testid="picker"]')?.textContent ?? ''
    expect(filter()).toContain('景点')
    expect(filter()).not.toContain('亲子')
    expect(picker()).not.toContain('亲子')

    const input = container.querySelector<HTMLInputElement>('[data-testid="zj-category-new"]')
    expect(input).toBeTruthy()
    await act(async () => {
      setValue(input as HTMLInputElement, '亲子')
    })
    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(mocks.createType).toHaveBeenCalledWith({ projectId: 'p1', name: { zh: '亲子' } })
    // 后台刷新被挂住了（mock 永不返回），能看到就是缓存即时写入的结果
    // 新分类还没有点位：列表筛选不显示数量为 0 的分类，分类管理里照样有
    expect(filter()).not.toContain('亲子')
    expect(picker()).toContain('亲子')
    expect(container.querySelector('[data-testid="zj-category-list"]')?.textContent).toContain(
      '亲子',
    )
  })
})
