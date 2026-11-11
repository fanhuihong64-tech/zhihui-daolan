import { EMPTY_PAYLOAD_HASH, encodeRfc3986, sha256Hex, signRequest, toAmzDate } from './sigv4.ts'
import { assertObjectKey, type ObjectStorage, type StoredObjectInfo } from './types.ts'

export interface S3StorageOptions {
  /** 如 http://localhost:9000（MinIO/Silo）、https://oss-cn-hangzhou.aliyuncs.com */
  endpoint: string
  bucket: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  /** 测试注入 */
  fetch?: typeof globalThis.fetch
  now?: () => Date
}

/**
 * S3 兼容驱动：路径风格寻址（<endpoint>/<bucket>/<key>），SigV4 签名，原生 fetch，无第三方依赖。
 * 与 FsObjectStorage 语义一致：不存在时 get/head 返回 null；put 覆盖。
 */
export class S3ObjectStorage implements ObjectStorage {
  readonly driver = 's3' as const
  readonly #options: S3StorageOptions
  readonly #fetch: typeof globalThis.fetch

  constructor(options: S3StorageOptions) {
    this.#options = options
    this.#fetch = options.fetch ?? globalThis.fetch
  }

  #url(key: string): URL {
    assertObjectKey(key)
    const base = this.#options.endpoint.replace(/\/+$/, '')
    return new URL(`${base}/${encodeRfc3986(this.#options.bucket)}/${encodeRfc3986(key, true)}`)
  }

  async #send(
    method: string,
    key: string,
    body?: Uint8Array,
    contentType?: string,
    extra: Record<string, string> = {},
  ) {
    const url = this.#url(key)
    const payloadHash = body ? sha256Hex(body) : EMPTY_PAYLOAD_HASH
    const amzDate = toAmzDate((this.#options.now ?? (() => new Date()))())
    const headers: Record<string, string> = {
      host: url.host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      ...(contentType ? { 'content-type': contentType } : {}),
      ...extra,
    }
    const { authorization } = signRequest(
      { method, url, headers, payloadHash },
      {
        accessKeyId: this.#options.accessKeyId,
        secretAccessKey: this.#options.secretAccessKey,
        region: this.#options.region,
      },
      amzDate,
    )
    const { host: _host, ...sendHeaders } = headers
    return this.#fetch(url, {
      method,
      headers: { ...sendHeaders, authorization },
      ...(body ? { body } : {}),
    })
  }

  async put(key: string, body: Uint8Array, { contentType }: { contentType: string }) {
    const res = await this.#send('PUT', key, body, contentType)
    if (!res.ok) throw new Error(`对象存储写入失败（${res.status}）：${key}`)
    return { key, contentType, byteSize: body.byteLength }
  }

  /**
   * 流式写接口：单次 PutObject 必须先知道完整长度，本驱动内部仍拼整包再发
   * （语义一致、内存不降）。真要降内存需改分片上传，另行立项。
   */
  async putStream(
    key: string,
    source: AsyncIterable<Uint8Array>,
    { contentType }: { contentType: string },
  ) {
    const parts: Uint8Array[] = []
    let byteSize = 0
    for await (const chunk of source) {
      parts.push(chunk)
      byteSize += chunk.byteLength
    }
    const body = new Uint8Array(byteSize)
    let at = 0
    for (const part of parts) {
      body.set(part, at)
      at += part.byteLength
    }
    return this.put(key, body, { contentType })
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    const res = await this.#send('HEAD', key)
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`对象存储读取失败（${res.status}）：${key}`)
    return {
      key,
      contentType: res.headers.get('content-type') ?? 'application/octet-stream',
      byteSize: Number(res.headers.get('content-length') ?? 0),
    }
  }

  async get(key: string) {
    const res = await this.#send('GET', key)
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`对象存储读取失败（${res.status}）：${key}`)
    const body = new Uint8Array(await res.arrayBuffer())
    return {
      key,
      contentType: res.headers.get('content-type') ?? 'application/octet-stream',
      byteSize: body.byteLength,
      body,
    }
  }

  async getRange(key: string, offset: number, length: number) {
    if (length <= 0) return new Uint8Array(0)
    const res = await this.#send('GET', key, undefined, undefined, {
      range: `bytes=${offset}-${offset + length - 1}`,
    })
    if (res.status === 404) return null
    if (res.status === 416) return new Uint8Array(0)
    if (!res.ok) throw new Error(`对象存储读取失败（${res.status}）：${key}`)
    const body = new Uint8Array(await res.arrayBuffer())
    // 不支持 Range 的实现会返回整个对象（200），这里自己截
    return res.status === 206 ? body : body.slice(offset, offset + length)
  }

  async delete(key: string) {
    const res = await this.#send('DELETE', key)
    if (!res.ok && res.status !== 404) throw new Error(`对象存储删除失败（${res.status}）：${key}`)
  }
}
