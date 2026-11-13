import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { assertObjectKey, type ObjectStorage, type StoredObjectInfo } from './types.ts'

/** 元数据旁路文件后缀：<key>.zjmeta.json 里存 contentType（文件系统没有对象元数据） */
const META_SUFFIX = '.zjmeta.json'

/**
 * 文件系统驱动（本地开发、私有化单机可选）。对象存在 <root>/<key>，元数据在 <root>/<key>.zjmeta.json。
 * 写入先写临时文件再改名，读者不会看到写了一半的文件。
 */
export class FsObjectStorage implements ObjectStorage {
  readonly driver = 'fs' as const
  readonly root: string

  constructor(root: string) {
    this.root = resolve(root)
  }

  #path(key: string): string {
    assertObjectKey(key)
    const path = join(this.root, ...key.split('/'))
    if (!path.startsWith(this.root + sep)) throw new Error(`非法的对象 key：${key}`)
    return path
  }

  async put(key: string, body: Uint8Array, { contentType }: { contentType: string }) {
    const path = this.#path(key)
    await mkdir(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    await writeFile(tmp, body)
    await writeFile(`${path}${META_SUFFIX}`, JSON.stringify({ contentType }))
    await rename(tmp, path)
    return { key, contentType, byteSize: body.byteLength }
  }

  /** 流式写：逐块落临时文件再改名，与 put 同款「读者不见半成品」语义，峰值内存只与块大小同阶 */
  async putStream(
    key: string,
    source: AsyncIterable<Uint8Array>,
    { contentType }: { contentType: string },
  ) {
    const path = this.#path(key)
    await mkdir(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    let byteSize = 0
    const counted = (async function* () {
      for await (const chunk of source) {
        byteSize += chunk.byteLength
        yield chunk
      }
    })()
    try {
      await pipeline(Readable.from(counted), createWriteStream(tmp))
    } catch (error) {
      await rm(tmp, { force: true })
      throw error
    }
    await writeFile(`${path}${META_SUFFIX}`, JSON.stringify({ contentType }))
    await rename(tmp, path)
    return { key, contentType, byteSize }
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    const path = this.#path(key)
    try {
      const [info, meta] = await Promise.all([
        stat(path),
        readFile(`${path}${META_SUFFIX}`, 'utf8'),
      ])
      const { contentType } = JSON.parse(meta) as { contentType: string }
      return { key, contentType, byteSize: info.size }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  async get(key: string) {
    const info = await this.head(key)
    if (!info) return null
    try {
      return { ...info, body: new Uint8Array(await readFile(this.#path(key))) }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  async getRange(key: string, offset: number, length: number) {
    let handle: Awaited<ReturnType<typeof open>> | undefined
    try {
      handle = await open(this.#path(key), 'r')
      const buffer = new Uint8Array(length)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      return buffer.subarray(0, bytesRead)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    } finally {
      await handle?.close()
    }
  }

  async delete(key: string) {
    const path = this.#path(key)
    await rm(path, { force: true })
    await rm(`${path}${META_SUFFIX}`, { force: true })
  }
}
