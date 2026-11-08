import { assertObjectKey, type ObjectStorage, type StoredObject } from './types.ts'

/** 内存驱动：只给单元测试用，语义与 fs / s3 驱动一致。 */
export class MemoryObjectStorage implements ObjectStorage {
  readonly driver = 'fs' as const
  readonly #objects = new Map<string, StoredObject>()

  async put(key: string, body: Uint8Array, { contentType }: { contentType: string }) {
    assertObjectKey(key)
    const object = { key, contentType, byteSize: body.byteLength, body: new Uint8Array(body) }
    this.#objects.set(key, object)
    return { key, contentType, byteSize: object.byteSize }
  }

  async get(key: string) {
    assertObjectKey(key)
    return this.#objects.get(key) ?? null
  }

  async head(key: string) {
    const object = await this.get(key)
    return object ? { key, contentType: object.contentType, byteSize: object.byteSize } : null
  }

  async getRange(key: string, offset: number, length: number) {
    const object = await this.get(key)
    return object ? object.body.slice(offset, offset + length) : null
  }

  async delete(key: string) {
    assertObjectKey(key)
    this.#objects.delete(key)
  }
}
