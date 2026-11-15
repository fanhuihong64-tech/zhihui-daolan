import { describe, expect, it } from 'vitest'
import { storableOutput } from '../src/orpc/implementer.js'

describe('幂等存储的密码白名单', () => {
  it('开通客户：generatedPassword 抹成 null', () => {
    const out = { customer: { id: 'c1' }, generatedPassword: 'Secret-Pass-1' }
    expect(storableOutput(['platform', 'createCustomer'], out)).toEqual({
      customer: { id: 'c1' },
      generatedPassword: null,
    })
  })

  it('添加管理员：generatedPassword 抹成 null', () => {
    expect(
      storableOutput(['platform', 'createCustomerAdmin'], { userId: 'u1', generatedPassword: 'x' }),
    ).toEqual({ userId: 'u1', generatedPassword: null })
  })

  it('不在白名单的过程即使出参同名也原样保存', () => {
    const out = { generatedPassword: 'Keep-Me' }
    expect(storableOutput(['demo', 'otherProcedure'], out)).toBe(out)
  })

  it('非对象出参照原样返回', () => {
    expect(storableOutput(['platform', 'createCustomer'], null)).toBeNull()
    expect(storableOutput(['platform', 'createCustomer'], 'text')).toBe('text')
  })
})
