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

  it.each(procedures)('$path 公开、仅需登录、权限点三者恰好声明其一，权限点已登记', ({ meta }) => {
    const kinds = [meta.public === true, meta.session === true, meta.permission !== undefined]
    expect(kinds.filter(Boolean)).toHaveLength(1)
    if (meta.permission !== undefined) expect(isPermission(meta.permission)).toBe(true)
  })

  it.each(procedures)(
    '$path 若是业务写接口则声明幂等（auth.* 会话类接口除外）',
    ({ path, route, meta }) => {
      const sessionLevel = meta.public === true || meta.session === true || path.startsWith('auth.')
      if (route.method !== 'GET' && !sessionLevel) expect(meta.idempotent).toBe(true)
    },
  )

  it.each(procedures)('$path 只有登出与退出预览可以在角色预览期间调用', ({ path, meta }) => {
    if (meta.allowInPreview) expect(['auth.logout', 'auth.preview.stop']).toContain(path)
  })

  it.each(procedures)('$path 的 step-up 只用在需登录的接口上', ({ meta }) => {
    if (meta.stepUp) expect(meta.public).not.toBe(true)
  })

  it('方法 + 路径不重复', () => {
    const keys = procedures.map((p) => `${p.route.method} ${p.route.path}`)
    expect(new Set(keys).size).toBe(keys.length)
  })
})
