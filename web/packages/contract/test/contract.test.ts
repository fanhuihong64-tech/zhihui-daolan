import { type AnyContractRouter, isContractProcedure } from '@orpc/contract'
import { describe, expect, it } from 'vitest'
import { API_PREFIX, contract, isPermission, type ProcedureMeta } from '../src/index.js'

type Found = { path: string; route: { method?: string; path?: string }; meta: ProcedureMeta }

function collect(router: AnyContractRouter, prefix: string[] = []): Found[] {
  if (isContractProcedure(router)) {
    const def = router['~orpc']
    return [{ path: prefix.join('.'), route: def.route, meta: def.meta as ProcedureMeta }]
  }
  return Object.entries(router).flatMap(([key, child]) =>
    collect(child as AnyContractRouter, [...prefix, key]),
  )
}

const procedures = collect(contract)

describe('接口契约约定（新增接口自动受检）', () => {
  it('包含示例接口 system.health 与 project.list', () => {
    expect(procedures.map((p) => p.path)).toEqual(
      expect.arrayContaining(['system.health', 'project.list']),
    )
  })

  it.each(procedures)('$path 声明了 HTTP 方法与 /v1 路径', ({ route }) => {
    expect(route.method).toBeDefined()
    expect(route.path?.startsWith(`${API_PREFIX}/`)).toBe(true)
  })

  it.each(procedures)('$path 要么公开，要么声明了已登记的权限点', ({ meta }) => {
    if (meta.public === true) {
      expect(meta.permission).toBeUndefined()
    } else {
      expect(isPermission(meta.permission)).toBe(true)
    }
  })

  it.each(procedures)('$path 若是写接口则声明幂等', ({ route, meta }) => {
    if (route.method !== 'GET') expect(meta.idempotent).toBe(true)
  })

  it('方法 + 路径不重复', () => {
    const keys = procedures.map((p) => `${p.route.method} ${p.route.path}`)
    expect(new Set(keys).size).toBe(keys.length)
  })
})
