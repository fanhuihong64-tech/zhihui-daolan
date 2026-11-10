import { expect, test } from '@playwright/test'

/**
 * 知识库冒烟（@knowledge）：同步点位内容 → 新建 FAQ → 上传 md 看切块预览再入库 →
 * 问答试验台以设备位为「您在这里」问「最近的厕所在哪」，得到回答、路线小地图与步行距离。
 *
 * 依赖 @space / @routes 先跑（测试底图、GATE A、保存过的路网、设备位「E2E 入口机」）；@content 跑过时点位内容有东西可同步。
 * 厕所点位用中性示例名「WC D」，由本测试经接口建在测试底图那条路的旁边并挂上路网，可重复执行。
 * FAQ 与文档内容一律是「测试文本」，不描述任何真实景区。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

// 测试底图（fixtures/space-basemap.png）上第二段路的一个拐点附近（见 routes.spec.ts ROAD_2）
const ROAD_POINT = { x: 1200, y: 365 }
const WC = { zh: 'WC D', en: 'WC D', pixel: { x: 1200, y: 400 } }

const FAQ = {
  title: '寄存服务（测试文本）',
  question: '哪里可以寄存行李\n有没有寄存柜',
  body: '测试文本：寄存柜在示例入口旁边，本条只用于检查 FAQ 检索。',
}

const DOC = `# 游览须知（测试文本）

测试文本：第一段，用于检查 Markdown 按标题切块。

## 开放时间（测试文本）

测试文本：这里的时间只是示例，不代表任何真实景区。

## 失物招领（测试文本）

测试文本：捡到物品可以交给示例服务台。
`

const idem = () => ({ 'idempotency-key': crypto.randomUUID() })

/** 路网节点与路段 ID 要求 UUIDv7：前 48 位毫秒时间戳，版本位 7 */
function uuidv7(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  const ms = BigInt(Date.now())
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn)
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

type Node = { id: string; x: number; y: number; poiId: string | null; slotId: string | null }
type Edge = { id: string; from: string; to: string }

test.describe('知识库 @knowledge', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test('同步 → FAQ → 上传切块 → 试验台问出路线', async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => {
      localStorage.setItem('zj.theme', 'light')
      localStorage.setItem('zj.motion', 'reduce')
    })
    const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
    expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
    const project = (await (await page.request.get('/v1/projects?limit=1')).json()).items[0]
    test.skip(!project, '库里没有项目：先导入数据集')
    const spaces = (await (await page.request.get(`/v1/spaces?projectId=${project.id}`)).json())
      .items as { id: string; basemap: unknown }[]
    // 借 @routes 的路网与「E2E 入口机」是写明的依赖（见文件头）：按入口机所在空间
    // 定位，不按列表顺序挑——别的套新增空间（G4 后 @device-preview 的专用空间）不许带偏
    const slots = (
      await (await page.request.get(`/v1/device-slots?projectId=${project.id}&limit=100`)).json()
    ).items as { name: string; spaceId: string | null }[]
    const entrance = slots.find((s) => s.name === 'E2E 入口机')
    const space = spaces.find((s) => s.id === entrance?.spaceId) ?? spaces.find((s) => s.basemap)
    test.skip(!space, '没有底图：先跑 @space')
    const spaceId = space?.id as string
    const network = await (await page.request.get(`/v1/spaces/${spaceId}/route-network`)).json()
    const nodes = network.nodes as Node[]
    test.skip(!nodes.some((n) => n.slotId), '路网上没有设备位：先跑 @routes')

    // 厕所点位：建一次，挂到最近的路网节点上
    const pois = (
      await (await page.request.get(`/v1/pois?projectId=${project.id}&limit=100`)).json()
    ).items as { id: string; name: { zh: string } }[]
    let wcId = pois.find((p) => p.name.zh === WC.zh)?.id
    if (!wcId) {
      const created = await page.request.post('/v1/pois', {
        data: {
          spaceId,
          name: { zh: WC.zh, en: WC.en },
          pixel: WC.pixel,
          iconKey: 'ic_poi_toilet',
        },
        headers: idem(),
      })
      expect(created.ok(), `建厕所点位失败：${created.status()}`).toBe(true)
      wcId = (await created.json()).id as string
    }
    if (!nodes.some((n) => n.poiId === wcId)) {
      const near = [...nodes]
        .filter((n) => !n.poiId && !n.slotId)
        .sort(
          (a, b) =>
            Math.hypot(a.x - ROAD_POINT.x, a.y - ROAD_POINT.y) -
            Math.hypot(b.x - ROAD_POINT.x, b.y - ROAD_POINT.y),
        )[0]
      expect(near, '路网里找不到路口节点').toBeTruthy()
      const node: Node = { id: uuidv7(), ...WC.pixel, poiId: wcId, slotId: null }
      const edge = {
        id: uuidv7(),
        from: near?.id,
        to: node.id,
        kind: 'walkway',
        accessible: true,
        oneway: false,
        openHours: null,
      }
      const saved = await page.request.put(`/v1/spaces/${spaceId}/route-network`, {
        data: {
          expectedVersion: network.version,
          nodes: [...nodes, node],
          edges: [...(network.edges as Edge[]), edge],
        },
        headers: idem(),
      })
      expect(saved.ok(), `挂接厕所失败：${saved.status()} ${await saved.text()}`).toBe(true)
    }

    // 1. 同步点位内容
    await page.goto(`/knowledge?p=${project.id}`)
    await expect(page.getByRole('heading', { level: 1, name: '知识库' })).toBeVisible()
    const sync = page.getByRole('region', { name: '点位内容同步' })
    const syncButton = sync.getByRole('button', { name: /同步点位内容|已是最新/ })
    await expect(syncButton).toBeVisible()
    if (await syncButton.isEnabled()) {
      await syncButton.click()
      await expect(page.getByText('已同步点位内容')).toBeVisible()
    }
    await expect(sync.getByRole('button', { name: '已是最新' })).toBeVisible()

    // 2. 新建 FAQ
    await page.getByRole('button', { name: '新建 FAQ' }).click()
    const dialog = page.getByRole('dialog', { name: '新建 FAQ' })
    await dialog.getByLabel('标题').fill(FAQ.title)
    await dialog.getByLabel('问题').fill(FAQ.question)
    await dialog.getByLabel('回答').fill(FAQ.body)
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(page.getByText('已新建 FAQ')).toBeVisible()
    await expect(
      page.getByRole('grid', { name: '知识条目' }).getByText(FAQ.title).first(),
    ).toBeVisible()

    // 3. 上传 md：先看切块预览，再入库
    await page.getByRole('button', { name: '上传文档' }).first().click()
    await page.getByLabel('选择文档').setInputFiles({
      name: '游览须知-测试.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(DOC, 'utf8'),
    })
    const preview = page.getByRole('region', { name: '切块预览' })
    await expect(preview).toBeVisible()
    await expect(preview.getByText('失物招领（测试文本）').first()).toBeVisible()
    await page.getByRole('button', { name: /^入库 \d+ 块$/ }).click()
    await expect(page.getByRole('grid', { name: '知识条目' })).toBeVisible()

    // 4. 试验台：从设备位问最近的厕所
    await page.getByRole('tab', { name: '问答试验台' }).click()
    const ask = page.getByRole('form', { name: '提问' })
    await ask.getByRole('combobox', { name: '您在这里' }).click()
    await page.getByRole('option', { name: 'E2E 入口机' }).first().click()
    await ask.getByLabel('游客问句').fill('最近的厕所在哪')
    await ask.getByRole('button', { name: '问一下' }).click()
    await expect(page.getByTestId('ask-answer')).toContainText(WC.zh)
    await expect(page.getByRole('region', { name: '理解结果' }).getByText('找设施')).toBeVisible()
    await expect(page.getByTestId('ask-route').locator('polyline')).toBeVisible()
    await expect(page.getByRole('region', { name: '路线' }).getByText(/步行/)).toBeVisible()
    await expect(page.getByRole('region', { name: '路线' }).getByText('您在这里')).toBeVisible()

    // 5. 资料类问题引用刚上传的文档，命中字高亮
    await ask.getByLabel('游客问句').fill('捡到物品交给哪里')
    await ask.getByRole('button', { name: '问一下' }).click()
    const sources = page.getByRole('region', { name: '引用资料' })
    await expect(sources.getByText(/游览须知/).first()).toBeVisible()
    await expect(sources.locator('mark').first()).toBeVisible()
  })
})
