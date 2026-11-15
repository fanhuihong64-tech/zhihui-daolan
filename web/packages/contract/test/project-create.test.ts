import { describe, expect, it } from 'vitest'
import { contract } from '../src/index.js'

const create = contract.project.create['~orpc']

function parse(value: unknown) {
  const schema = create.inputSchema
  if (!schema) throw new Error('project.create 没有输入校验')
  return schema.safeParse(value)
}

describe('project.create 契约（单位里新建项目）', () => {
  it('只给名称就过校验', () => {
    const parsed = parse({ name: '滨江公园' })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data).toEqual({ name: '滨江公园' })
  })

  it('名称为空或超长被拒', () => {
    expect(parse({ name: '' }).success).toBe(false)
    expect(parse({ name: '　' }).success).toBe(false)
    expect(parse({ name: 'x'.repeat(101) }).success).toBe(false)
  })

  it('短码格式不对被拒；对的和名称一起过', () => {
    expect(parse({ name: '滨江公园', code: 'p-123' }).success).toBe(false)
    expect(parse({ name: '滨江公园', code: 'P-123' }).success).toBe(true)
    expect(parse({ name: '滨江公园', code: 'A' }).success).toBe(false)
    expect(parse({ name: '滨江公园', code: 'P-1234567890123456789012345678901' }).success).toBe(
      false,
    )
  })

  it('简称超过 12 字被拒', () => {
    expect(parse({ name: '滨江公园', shortName: '滨江公园'.repeat(4) }).success).toBe(false)
    expect(parse({ name: '滨江公园', shortName: '滨江' }).success).toBe(true)
  })

  it('权限点是创建项目、写接口声明幂等', () => {
    expect(create.meta).toMatchObject({
      permission: 'project.project.create',
      idempotent: true,
    })
    expect(create.route).toMatchObject({ method: 'POST', path: '/v1/projects' })
  })
})
