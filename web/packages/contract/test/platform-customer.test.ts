import { describe, expect, it } from 'vitest'
import type { ZodTypeAny } from 'zod'
import { contract } from '../src/index.js'

const inputSchemaOf = (procedure: unknown): ZodTypeAny =>
  (procedure as { '~orpc': { inputSchema: ZodTypeAny } })['~orpc'].inputSchema

const createCustomerInput = inputSchemaOf(contract.platform.createCustomer)
const createProjectInput = inputSchemaOf(contract.platform.createCustomerProject)
const addAdminInput = inputSchemaOf(contract.platform.createCustomerAdmin)

/** 契约层：开通客户只给名称能过校验，旧的全量传参照样能过；项目/管理员都可以只给名称或账号 */
describe('平台开通客户输入（只填名称也能开通）', () => {
  it('只给名称能过校验，features 取默认值', () => {
    const parsed = createCustomerInput.safeParse({ name: '某某景区管理处' })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data).toMatchObject({
        name: '某某景区管理处',
        features: ['release', 'voice'],
      })
      expect(parsed.data).not.toHaveProperty('admin')
      expect(parsed.data).not.toHaveProperty('project')
      expect(parsed.data).not.toHaveProperty('slug')
    }
  })

  it('旧的全量传参照旧通过', () => {
    const parsed = createCustomerInput.safeParse({
      name: '旧版开通的客户',
      slug: 'legacy-customer',
      features: ['release', 'voice'],
      admin: {
        identifier: 'legacy@zj.test',
        displayName: '老管理员',
        password: 'Legacy-Pass-2026',
      },
      project: { name: '老项目', code: 'LEGACY-1', shortName: '老项目', kind: 'park' },
    })
    expect(parsed.success).toBe(true)
  })

  it('标识不合法、密码太短、短码不合法时仍然拒绝', () => {
    expect(createCustomerInput.safeParse({ name: '客户', slug: 'Bad Slug' }).success).toBe(false)
    expect(
      createCustomerInput.safeParse({
        name: '客户',
        admin: { identifier: 'a@b.test', password: 'short' },
      }).success,
    ).toBe(false)
    expect(
      createCustomerInput.safeParse({
        name: '客户',
        project: { name: '项目', code: 'bad code' },
      }).success,
    ).toBe(false)
    expect(createCustomerInput.safeParse({ name: '' }).success).toBe(false)
  })

  it('项目的短码与简称可以不给；管理员姓名与密码可以不给', () => {
    expect(createCustomerInput.safeParse({ name: '客户', project: { name: '项目' } }).success).toBe(
      true,
    )
    expect(
      createCustomerInput.safeParse({
        name: '客户',
        admin: { identifier: 'only-account@zj.test' },
      }).success,
    ).toBe(true)
  })

  it('给已有客户建项目只需要名称', () => {
    const parsed = createProjectInput.safeParse({
      id: '019a5d00-0000-7000-8000-000000000001',
      name: '新项目',
    })
    expect(parsed.success).toBe(true)
    expect(createProjectInput.safeParse({ id: 'nope', name: '新项目' }).success).toBe(false)
  })

  it('给已有客户加管理员只需要账号', () => {
    const parsed = addAdminInput.safeParse({
      id: '019a5d00-0000-7000-8000-000000000001',
      identifier: 'someone@zj.test',
    })
    expect(parsed.success).toBe(true)
  })
})
