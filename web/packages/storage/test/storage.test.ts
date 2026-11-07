import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  assertObjectKey,
  createObjectStorage,
  FsObjectStorage,
  type ObjectStorage,
  S3ObjectStorage,
  signRequest,
} from '../src/index.ts'

describe('SigV4 签名', () => {
  // AWS 文档《Signature Calculations for the Authorization Header》GET Object 示例
  it('与 AWS 官方示例一致', () => {
    const url = new URL('https://examplebucket.s3.amazonaws.com/test.txt')
    const payloadHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    const { signature } = signRequest(
      {
        method: 'GET',
        url,
        payloadHash,
        headers: {
          host: 'examplebucket.s3.amazonaws.com',
          range: 'bytes=0-9',
          'x-amz-content-sha256': payloadHash,
          'x-amz-date': '20130524T000000Z',
        },
      },
      {
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        region: 'us-east-1',
      },
      '20130524T000000Z',
    )
    expect(signature).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
  })
})

describe('对象 key 校验', () => {
  it.each(['a.jpg', 't/1/sha256/ab/abcdef.png', 'x_y-z(1).txt'])('%s 合法', (key) => {
    expect(() => assertObjectKey(key)).not.toThrow()
  })
  it.each(['/abs', '../up', 'a/../b', 'a/./b', 'dir/', 'sp ace', ''])('%s 非法', (key) => {
    expect(() => assertObjectKey(key)).toThrow()
  })
})

/** 一个最小的内存版 S3（只认路径风格与 PUT/GET/HEAD/DELETE），验证驱动与 fs 驱动语义一致 */
function fakeS3() {
  const objects = new Map<string, { body: Uint8Array; type: string }>()
  const fetch = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input))
    const headers = new Headers(init?.headers)
    expect(headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 Credential=key\//)
    const path = decodeURIComponent(url.pathname)
    const method = init?.method ?? 'GET'
    if (method === 'PUT') {
      objects.set(path, {
        body: new Uint8Array(init?.body as Uint8Array),
        type: headers.get('content-type') ?? '',
      })
      return new Response(null, { status: 200 })
    }
    const found = objects.get(path)
    if (method === 'DELETE') {
      objects.delete(path)
      return new Response(null, { status: 204 })
    }
    if (!found) return new Response(null, { status: 404 })
    return new Response(method === 'HEAD' ? null : found.body, {
      status: 200,
      headers: { 'content-type': found.type, 'content-length': String(found.body.byteLength) },
    })
  }) as typeof globalThis.fetch
  return { fetch, objects }
}

describe.each([
  ['fs', async () => new FsObjectStorage(await mkdtemp(join(tmpdir(), 'zj-storage-')))],
  [
    's3',
    async () =>
      new S3ObjectStorage({
        endpoint: 'http://localhost:9000/',
        bucket: 'zhijing-test',
        region: 'us-east-1',
        accessKeyId: 'key',
        secretAccessKey: 'secret',
        fetch: fakeS3().fetch,
      }),
  ],
] as const)('%s 驱动', (_name, make) => {
  let storage: ObjectStorage
  beforeAll(async () => {
    storage = await make()
  })
  afterAll(async () => {
    if (storage instanceof FsObjectStorage) await rm(storage.root, { recursive: true, force: true })
  })

  it('写入后可读回内容与元数据，不存在时返回 null', async () => {
    const body = new TextEncoder().encode('底图')
    const info = await storage.put('t/1/a.txt', body, { contentType: 'text/plain' })
    expect(info).toEqual({ key: 't/1/a.txt', contentType: 'text/plain', byteSize: body.byteLength })
    expect(await storage.head('t/1/a.txt')).toEqual(info)
    const got = await storage.get('t/1/a.txt')
    expect(got && new TextDecoder().decode(got.body)).toBe('底图')
    expect(await storage.get('t/1/missing.txt')).toBeNull()
    expect(await storage.head('t/1/missing.txt')).toBeNull()
  })

  it('覆盖写入与删除', async () => {
    await storage.put('t/2/b.bin', new Uint8Array([1, 2, 3]), { contentType: 'image/png' })
    await storage.put('t/2/b.bin', new Uint8Array([9]), { contentType: 'image/png' })
    expect((await storage.get('t/2/b.bin'))?.body).toEqual(new Uint8Array([9]))
    await storage.delete('t/2/b.bin')
    expect(await storage.head('t/2/b.bin')).toBeNull()
    await storage.delete('t/2/b.bin')
  })

  it('按字节范围读：中间一段、越过末尾截短、不存在返回 null', async () => {
    await storage.put('t/3/c.bin', new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]), {
      contentType: 'application/octet-stream',
    })
    expect(await storage.getRange('t/3/c.bin', 2, 3)).toEqual(new Uint8Array([2, 3, 4]))
    expect(await storage.getRange('t/3/c.bin', 6, 10)).toEqual(new Uint8Array([6, 7]))
    expect(await storage.getRange('t/3/missing.bin', 0, 4)).toBeNull()
  })
})

describe('createObjectStorage', () => {
  it('默认文件系统驱动，s3 缺配置时说清缺什么', () => {
    expect(createObjectStorage({}).driver).toBe('fs')
    expect(() => createObjectStorage({ STORAGE_DRIVER: 's3' })).toThrow(/S3_ENDPOINT/)
    expect(
      createObjectStorage({
        STORAGE_DRIVER: 's3',
        S3_ENDPOINT: 'http://x',
        S3_BUCKET: 'b',
        S3_ACCESS_KEY: 'k',
        S3_SECRET_KEY: 's',
      }).driver,
    ).toBe('s3')
  })
})
