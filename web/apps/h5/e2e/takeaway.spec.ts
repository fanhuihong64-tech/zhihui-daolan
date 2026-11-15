import { createPrivateKey, randomUUID, sign } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type APIRequestContext, expect, test } from '@playwright/test'

/**
 * 扫码带走 H5 冒烟（@h5）：后台登录取租户 → 项目 / 设备 / 路网起点与挂了点位的终点 →
 * 用与 API 同一把设备令牌私钥以终端身份签访问令牌 → POST /v1/takeaways 生成短链 → 375 宽打开 /t/<token> →
 * 断言路线图（带路线的短链）与讲解播放条（带讲解音频的点位）→ 截图。
 * 数据来自后台冒烟（@routes 画的路网、@devices 的设备、@release 发布的带测试音调讲解的版本），不是业务数据。
 * 截图写到 ZJ_H5_SHOTS（默认 test-results/shots）。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const privateKey = process.env.DEVICE_TOKEN_PRIVATE_KEY
const kid = process.env.DEVICE_TOKEN_KID || 'k1'
const SHOTS = process.env.ZJ_H5_SHOTS || join(import.meta.dirname, '..', 'test-results', 'shots')

type Node = { id: string; poiId: string | null; slotId: string | null }
type Poi = { id: string; name: Record<string, string | undefined> }
type Link = { token: string; url: string; expiresAt: string }

const b64u = (v: string | Buffer) => Buffer.from(v).toString('base64url')

/** 与 api 的 DeviceTokenSigner 同一格式：紧凑 JWS，EdDSA（Ed25519），kid 选公钥 */
function deviceToken(claims: { sub: string; tid: string; pid: string }) {
  const pem = (privateKey as string).includes('BEGIN')
    ? (privateKey as string)
    : Buffer.from(privateKey as string, 'base64').toString('utf8')
  const iat = Math.floor(Date.now() / 1000)
  const payload = { ...claims, sid: null, cid: claims.sub, iat, exp: iat + 900, jti: randomUUID() }
  const input = `${b64u(JSON.stringify({ alg: 'EdDSA', typ: 'JWT', kid }))}.${b64u(JSON.stringify(payload))}`
  const key = createPrivateKey(pem.replace(/\\n/g, '\n'))
  return `${input}.${b64u(sign(null, Buffer.from(input), key))}`
}

async function get<T>(request: APIRequestContext, path: string): Promise<T> {
  const r = await request.get(path)
  expect(r.ok(), `GET ${path} → ${r.status()} ${await r.text()}`).toBe(true)
  return (await r.json()) as T
}

const items = <T>(v: { items?: T[] } | T[]) => (Array.isArray(v) ? v : (v.items ?? []))

test.describe('扫码带走 H5 @h5', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.skip(!privateKey, '未配置 DEVICE_TOKEN_PRIVATE_KEY（与 API 同一把设备令牌私钥）')

  test('终端生成短链 → 手机打开路线与讲解', async ({ page, request }) => {
    mkdirSync(SHOTS, { recursive: true })
    const login = await request.post('/v1/auth/login', { data: { identifier, password } })
    expect(login.ok(), `登录失败：${login.status()}`).toBe(true)
    const session = await get<{ tenant: { id: string } }>(request, '/v1/auth/session')
    const project = items(
      await get<{ items: { id: string }[] }>(request, '/v1/projects?limit=1'),
    )[0]
    test.skip(!project, '库里没有项目')
    if (!project) return
    const space = items(
      await get<{ items: { id: string }[] }>(request, `/v1/spaces?projectId=${project.id}`),
    )[0]
    if (!space) throw new Error('项目没有空间')
    const device = items(
      await get<{ items: { id: string }[] }>(
        request,
        `/v1/devices?projectId=${project.id}&limit=1`,
      ),
    )[0]
    test.skip(!device, '项目没有设备：先跑 @devices')
    if (!device) return
    const network = await get<{ nodes: Node[] }>(request, `/v1/spaces/${space.id}/route-network`)
    const dest = network.nodes.find((n) => n.poiId)
    const start =
      network.nodes.find((n) => n.slotId && n.id !== dest?.id) ??
      network.nodes.find((n) => !n.poiId && n.id !== dest?.id)
    test.skip(!dest || !start, '路网没有挂了点位的节点：先跑 @routes')
    if (!dest || !start) return
    const pois = items(
      await get<{ items: Poi[] }>(request, `/v1/pois?projectId=${project.id}&limit=100`),
    )
    // @release 新增的点位带已审核讲解稿与测试音调讲解音频（mp3）
    const narrated = pois.filter((p) => p.name.zh?.startsWith('冒烟服务点')).at(-1)

    const accessToken = () =>
      deviceToken({ sub: device.id, tid: session.tenant.id, pid: project.id })
    const create = async (data: Record<string, unknown>) => {
      const r = await request.post('/v1/takeaways', {
        data: { accessToken: accessToken(), lang: 'zh-Hans', ...data },
      })
      expect(r.ok(), `POST /v1/takeaways → ${r.status()} ${await r.text()}`).toBe(true)
      const link = (await r.json()) as Link
      expect(link.url).toMatch(new RegExp(`/t/${link.token}$`))
      // 有效期 7 天
      const days = (Date.parse(link.expiresAt) - Date.now()) / 86_400_000
      expect(days).toBeGreaterThan(6.9)
      expect(days).toBeLessThanOrEqual(7)
      return link
    }

    // 1. 导航中扫码：带路线
    const route = await create({
      poiIds: [dest.poiId],
      route: true,
      startNodeId: start.id,
    })
    await page.goto(`/t/${route.token}`)
    const map = page.getByTestId('route-map')
    await expect(map).toBeVisible()
    await expect(map.locator('svg path').first()).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('前往')
    // 不收集访客信息：不写 Cookie 与 localStorage
    expect(await page.evaluate(() => localStorage.length)).toBe(0)
    await page.screenshot({ path: join(SHOTS, 'h5-route.png'), fullPage: true })

    // 2. 点位详情扫码：带讲解音频的点位出播放条
    test.skip(!narrated, '没有带讲解音频的点位：先跑 @release')
    if (!narrated) return
    const detail = await create({ poiIds: [narrated.id], route: false })
    await page.goto(`/t/${detail.token}`)
    const player = page.getByTestId('player')
    await expect(player).toBeVisible()
    await expect(player.getByRole('button')).toBeVisible()
    await expect(player.getByRole('slider')).toBeVisible()
    await expect(page.getByTestId('route-map')).toHaveCount(0)
    await page.screenshot({ path: join(SHOTS, 'h5-detail.png'), fullPage: true })

    // 3. 失效的短链：友好提示，不白屏
    await page.goto('/t/AAAAAAAAAAAAAAAAAAAAAA')
    await expect(page.locator('.message')).toBeVisible()
    await page.screenshot({ path: join(SHOTS, 'h5-notfound.png') })
  })
})
