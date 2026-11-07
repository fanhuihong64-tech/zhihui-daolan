/**
 * Result：把"可预期的失败"放进返回值而不是抛异常。
 * 业务层返回 Result，边界层（路由）再把错误映射成错误目录里的 key。
 */

export type Ok<T> = { readonly ok: true; readonly value: T }
export type Err<E> = { readonly ok: false; readonly error: E }
export type Result<T, E = Error> = Ok<T> | Err<E>

export const ok = <T>(value: T): Ok<T> => ({ ok: true, value })
export const err = <E>(error: E): Err<E> => ({ ok: false, error })

export const isOk = <T, E>(result: Result<T, E>): result is Ok<T> => result.ok
export const isErr = <T, E>(result: Result<T, E>): result is Err<E> => !result.ok

export function map<T, U, E>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> {
  return result.ok ? ok(fn(result.value)) : result
}

export function mapErr<T, E, F>(result: Result<T, E>, fn: (error: E) => F): Result<T, F> {
  return result.ok ? result : err(fn(result.error))
}

export function andThen<T, U, E, F>(
  result: Result<T, E>,
  fn: (value: T) => Result<U, F>,
): Result<U, E | F> {
  return result.ok ? fn(result.value) : result
}

export function unwrapOr<T, E>(result: Result<T, E>, fallback: T): T {
  return result.ok ? result.value : fallback
}

/** 取出值；失败时抛出（只在确定不会失败或测试里使用）。 */
export function unwrap<T, E>(result: Result<T, E>): T {
  if (result.ok) return result.value
  throw result.error instanceof Error ? result.error : new Error(String(result.error))
}

/** 把可能抛异常的同步调用包成 Result。 */
export function tryCatch<T>(fn: () => T): Result<T, unknown> {
  try {
    return ok(fn())
  } catch (error) {
    return err(error)
  }
}

/** 把可能 reject 的 Promise 包成 Result。 */
export async function fromPromise<T>(promise: PromiseLike<T>): Promise<Result<T, unknown>> {
  try {
    return ok(await promise)
  } catch (error) {
    return err(error)
  }
}
