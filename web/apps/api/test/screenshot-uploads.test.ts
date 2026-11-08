import { MemoryObjectStorage } from '@zhijing/storage'
import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import {
  registerScreenshotUploads,
  SCREENSHOT_MAX_BYTES,
  screenshotKey,
  UploadSigner,
} from '../src/modules/device/uploads.js'

const T = '019a5d00-0000-7000-8000-0000000000f1'
const D = '019a5d00-0000-7000-8000-0000000000d1'
const C = '019a5d00-0000-7000-8000-0000000000c1'
const later = () => new Date(Date.now() + 600_000)
const path = (url: string) => {
  const u = new URL(url)
  return `${u.pathname}${u.search}`
}
// 构造的最小 JPEG 字节（SOI + APP0 头），不是真实截图
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(512, 7)])

describe('截屏签名地址', () => {
  const signer = new UploadSigner('secret-a', 'http://api.test/')

  it('签名绑定用途、租户、设备、指令与过期时间', () => {
    const url = new URL(signer.url('put', T, D, C, later()))
    expect(url.origin).toBe('http://api.test')
    const q = Object.fromEntries(url.searchParams)
    expect(signer.verify('put', C, q)).toEqual({ tenantId: T, deviceId: D })
    expect(signer.verify('get', C, q)).toBeNull()
    expect(signer.verify('put', '019a5d00-0000-7000-8000-0000000000c2', q)).toBeNull()
    expect(signer.verify('put', C, { ...q, d: '019a5d00-0000-7000-8000-0000000000d2' })).toBeNull()
    expect(signer.verify('put', C, { ...q, e: String(Number(q.e) + 1) })).toBeNull()
    expect(new UploadSigner('secret-b', 'http://api.test').verify('put', C, q)).toBeNull()
    const expired = Object.fromEntries(
      new URL(signer.url('put', T, D, C, new Date(Date.now() - 1000))).searchParams,
    )
    expect(signer.verify('put', C, expired)).toBeNull()
  })

  it('对象 key 只由服务端按指令推出', () => {
    expect(screenshotKey(T, D, C)).toBe(`device-screenshots/${T}/${D}/${C}.jpg`)
  })

  it('路由：只收 JPEG、超限拒绝；查看地址读得到、上传地址读不到', async () => {
    const storage = new MemoryObjectStorage()
    const app = Fastify()
    registerScreenshotUploads(app, { storage, signer })
    await app.ready()
    const put = path(signer.url('put', T, D, C, later()))
    const send = (url: string, payload: Buffer) =>
      app.inject({ method: 'PUT', url, headers: { 'content-type': 'image/jpeg' }, payload })

    expect((await send(put, Buffer.from('<html>'))).statusCode).toBe(400)
    expect((await send(put, Buffer.alloc(SCREENSHOT_MAX_BYTES + 1, 0xff))).statusCode).toBe(413)
    expect((await send(`${put.split('&s=')[0]}&s=forged`, jpeg)).statusCode).toBe(403)
    const ok = await send(put, jpeg)
    expect(ok.statusCode).toBe(201)
    expect(ok.json()).toEqual({ key: screenshotKey(T, D, C), bytes: jpeg.length })

    expect((await app.inject({ method: 'GET', url: put })).statusCode).toBe(403)
    const got = await app.inject({ method: 'GET', url: path(signer.url('get', T, D, C, later())) })
    expect(got.statusCode).toBe(200)
    expect(got.headers['cache-control']).toBe('private, max-age=600')
    expect(Buffer.compare(got.rawPayload, jpeg)).toBe(0)
    const missing = path(signer.url('get', T, D, '019a5d00-0000-7000-8000-0000000000c9', later()))
    expect((await app.inject({ method: 'GET', url: missing })).statusCode).toBe(404)
    await app.close()
  })
})
