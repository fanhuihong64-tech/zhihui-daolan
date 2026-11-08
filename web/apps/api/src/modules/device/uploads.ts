import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { isUuidV7 } from '@zhijing/core'
import type { ObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'

/** 终端截屏上传与后台查看原图（不走 oRPC：请求体是图片字节）。 */
export const SCREENSHOT_UPLOAD_PATH = '/v1/device/uploads/screenshots/:commandId'

/** 截屏原图上限：4K 宽 JPEG 质量 80 一般 1–3 MB，留余量 */
export const SCREENSHOT_MAX_BYTES = 8 * 1024 * 1024

export type UploadMethod = 'put' | 'get'

/** 对象 key 只由服务端按指令推出，终端与浏览器都不能指定 */
export function screenshotKey(tenantId: string, deviceId: string, commandId: string) {
  return `device-screenshots/${tenantId}/${deviceId}/${commandId}.jpg`
}

/**
 * 截屏的限时签名地址：HMAC(用途.租户.设备.指令.过期时间)。上传（put）绑定一条截屏指令、只能写那一个对象；
 * 查看（get）给后台浏览器用，10 分钟有效。换成 S3 / CDN 预签名时地址仍由这里生成，路由可去掉。
 */
export class UploadSigner {
  readonly #key: Buffer
  readonly #baseUrl: string

  constructor(secret: string, baseUrl: string) {
    this.#key = createHash('sha256').update(`zhijing-upload:${secret}`).digest()
    this.#baseUrl = baseUrl.replace(/\/$/, '')
  }

  #mac(method: UploadMethod, t: string, d: string, c: string, exp: number) {
    return createHmac('sha256', this.#key)
      .update(`${method}.${t}.${d}.${c}.${exp}`)
      .digest('base64url')
  }

  url(
    method: UploadMethod,
    tenantId: string,
    deviceId: string,
    commandId: string,
    expiresAt: Date,
  ) {
    const exp = Math.floor(expiresAt.getTime() / 1000)
    const q = new URLSearchParams({
      m: method,
      t: tenantId,
      d: deviceId,
      e: String(exp),
      s: this.#mac(method, tenantId, deviceId, commandId, exp),
    })
    return `${this.#baseUrl}${SCREENSHOT_UPLOAD_PATH.replace(':commandId', commandId)}?${q}`
  }

  verify(
    method: UploadMethod,
    commandId: string,
    q: Record<string, string | undefined>,
    now = Date.now(),
  ): { tenantId: string; deviceId: string } | null {
    const { m, t, d, e, s } = q
    if (m !== method || !t || !d || !e || !s) return null
    if (!isUuidV7(t) || !isUuidV7(d) || !isUuidV7(commandId)) return null
    const exp = Number(e)
    if (!Number.isInteger(exp) || exp * 1000 < now) return null
    const expected = Buffer.from(this.#mac(method, t, d, commandId, exp))
    const given = Buffer.from(s)
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
    return { tenantId: t, deviceId: d }
  }
}

const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

/** PUT 上传（终端）与 GET 查看（后台）同一路径，用途写在签名里，互不通用 */
export function registerScreenshotUploads(
  app: FastifyInstance,
  deps: { storage: ObjectStorage; signer: UploadSigner },
) {
  app.register(async (scope) => {
    scope.addContentTypeParser(
      ['image/jpeg', 'application/octet-stream'],
      { parseAs: 'buffer', bodyLimit: SCREENSHOT_MAX_BYTES },
      (_request, body, done) => done(null, body),
    )
    scope.put<{ Params: { commandId: string }; Querystring: Record<string, string> }>(
      SCREENSHOT_UPLOAD_PATH,
      { logLevel: 'warn' },
      async (request, reply) => {
        const who = deps.signer.verify('put', request.params.commandId, request.query)
        if (!who) return reply.code(403).send({ code: 'UPLOAD_LINK_INVALID' })
        const body = request.body as Buffer | undefined
        if (!body?.length || !isJpeg(body)) return reply.code(400).send({ code: 'UPLOAD_NOT_JPEG' })
        const key = screenshotKey(who.tenantId, who.deviceId, request.params.commandId)
        const info = await deps.storage.put(key, new Uint8Array(body), {
          contentType: 'image/jpeg',
        })
        return reply.code(201).send({ key: info.key, bytes: info.byteSize })
      },
    )
    scope.get<{ Params: { commandId: string }; Querystring: Record<string, string> }>(
      SCREENSHOT_UPLOAD_PATH,
      { logLevel: 'warn' },
      async (request, reply) => {
        const who = deps.signer.verify('get', request.params.commandId, request.query)
        if (!who) return reply.code(403).send({ code: 'UPLOAD_LINK_INVALID' })
        const object = await deps.storage.get(
          screenshotKey(who.tenantId, who.deviceId, request.params.commandId),
        )
        if (!object) return reply.code(404).send({ code: 'NOT_FOUND' })
        return reply
          .header('content-type', 'image/jpeg')
          .header('cache-control', 'private, max-age=600')
          .header('content-length', String(object.byteSize))
          .send(Buffer.from(object.body))
      },
    )
  })
}
