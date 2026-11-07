import type { IdempotencyBeginInput, IdempotencyBeginResult, IdempotencyStore } from '@zhijing/db'

/** 内存版幂等键存储（单元测试用，语义与 PgIdempotencyStore 一致）。 */
export class InMemoryIdempotencyStore implements IdempotencyStore {
  readonly #entries = new Map<
    string,
    {
      fingerprint: string
      status: 'in_progress' | 'completed'
      response: unknown
      expiresAt: number
    }
  >()
  readonly #ttlMs: number

  constructor(ttlSeconds = 24 * 60 * 60) {
    this.#ttlMs = ttlSeconds * 1000
  }

  async begin(input: IdempotencyBeginInput): Promise<IdempotencyBeginResult> {
    const existing = this.#entries.get(input.scope)
    if (!existing || existing.expiresAt < Date.now()) {
      this.#entries.set(input.scope, {
        fingerprint: input.fingerprint,
        status: 'in_progress',
        response: null,
        expiresAt: Date.now() + this.#ttlMs,
      })
      return { kind: 'started' }
    }
    if (existing.fingerprint !== input.fingerprint) return { kind: 'mismatch' }
    if (existing.status === 'completed') return { kind: 'replay', response: existing.response }
    return { kind: 'in_progress' }
  }

  async complete(input: { scope: string; response: unknown }) {
    const entry = this.#entries.get(input.scope)
    if (entry) Object.assign(entry, { status: 'completed', response: input.response })
  }

  async release(input: { scope: string }) {
    if (this.#entries.get(input.scope)?.status === 'in_progress') this.#entries.delete(input.scope)
  }
}
