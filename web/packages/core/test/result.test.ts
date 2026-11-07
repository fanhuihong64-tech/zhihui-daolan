import { describe, expect, it } from 'vitest'
import {
  andThen,
  err,
  fromPromise,
  isErr,
  isOk,
  map,
  mapErr,
  ok,
  type Result,
  tryCatch,
  unwrap,
  unwrapOr,
} from '../src/index.js'

const half = (n: number): Result<number, string> => (n % 2 === 0 ? ok(n / 2) : err('奇数'))

describe('Result', () => {
  it('ok / err 与类型守卫', () => {
    expect(isOk(ok(1))).toBe(true)
    expect(isErr(err('x'))).toBe(true)
  })

  it('map / mapErr / andThen 只作用于对应分支', () => {
    expect(map(ok(2), (n) => n + 1)).toEqual(ok(3))
    expect(map(err('e') as Result<number, string>, (n) => n + 1)).toEqual(err('e'))
    expect(mapErr(err('e'), (e) => `${e}!`)).toEqual(err('e!'))
    expect(andThen(ok(8), half)).toEqual(ok(4))
    expect(andThen(ok(3), half)).toEqual(err('奇数'))
  })

  it('unwrap / unwrapOr', () => {
    expect(unwrap(ok('v'))).toBe('v')
    expect(() => unwrap(err('坏了'))).toThrow('坏了')
    expect(unwrapOr(err('x') as Result<number, string>, 7)).toBe(7)
  })

  it('tryCatch / fromPromise 把异常收进 Result', async () => {
    expect(
      tryCatch(() => {
        throw new Error('boom')
      }).ok,
    ).toBe(false)
    expect(await fromPromise(Promise.resolve(1))).toEqual(ok(1))
    expect((await fromPromise(Promise.reject(new Error('no')))).ok).toBe(false)
  })
})
