import { describe, expect, it } from 'vitest'
import {
  contract,
  permissionCatalog,
  ROLE_TEMPLATES,
  routeEdgeSchema,
  routeIssueSchema,
  routeNetwork,
  routePlanSchema,
} from '../src/index.js'

const id = '0190f5d2-6c3a-7b1e-8f00-000000000001'

describe('路网契约', () => {
  it('四个接口挂在 contract.routeNetwork 上，写接口要 space.route.manage 并声明幂等', () => {
    expect(contract.routeNetwork).toBe(routeNetwork)
    expect(routeNetwork.save['~orpc'].meta).toMatchObject({
      permission: 'space.route.manage',
      idempotent: true,
    })
    for (const k of ['get', 'check', 'plan'] as const)
      expect(routeNetwork[k]['~orpc'].meta.permission).toBe('space.route.read')
    expect(permissionCatalog['space.route.manage']).toBeTruthy()
  })

  it('内容编辑默认能画路网，只读查看不能', () => {
    const editor = ROLE_TEMPLATES.find((t) => t.key === 'tenant.editor')
    const viewer = ROLE_TEMPLATES.find((t) => t.key === 'tenant.viewer')
    expect(editor?.permissions).toContain('space.route.manage')
    expect(viewer?.permissions).not.toContain('space.route.manage')
    expect(viewer?.permissions).toContain('space.route.read')
  })

  it('路段：通行时段格式校验、默认全天', () => {
    const base = { id, from: id, to: id, kind: 'stairs', accessible: false, oneway: false }
    expect(routeEdgeSchema.parse(base).openHours).toBeNull()
    expect(() =>
      routeEdgeSchema.parse({ ...base, openHours: { from: '8:00', to: '18:00' } }),
    ).toThrow()
  })

  it('检查问题与规划结果按判别字段解析', () => {
    expect(
      routeIssueSchema.parse({
        kind: 'near_nodes',
        nodeIds: [id, id],
        at: { x: 1, y: 2 },
        distancePx: 3,
      }),
    ).toMatchObject({ kind: 'near_nodes' })
    expect(
      routePlanSchema.parse({ reachable: false, accessible: true, reason: 'no_path', stop: 0 }),
    ).toMatchObject({ reachable: false })
  })
})
