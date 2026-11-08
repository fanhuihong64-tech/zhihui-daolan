import { expect, type Page, test } from '@playwright/test'

/**
 * 路网与寻路引擎（@route-engine）：在 @space 上传的测试底图左上角空白处（fixtures/space-basemap.png，1600×900）
 * 画两条交叉线 → 交点自动成路口 → 撤销 / 重做（快捷键与工具栏）→ 画到一半点「保存」不拉线、画面不跳
 * → 删一段 → 双击选整条删掉 → 路线检查出图 → 显卡上下文丢失自动恢复。结束时把路网恢复原样、删掉测试点位。
 * 点位与设备位用「测试文本：……」中性占位，经接口建。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

const H = [
  [300, 120],
  [700, 120],
] as const
const V = [
  [500, 40],
  [500, 260],
] as const
const W = [
  [200, 330],
  [300, 380],
  [400, 330],
  [500, 385],
] as const
const CROSS = { x: 500, y: 120 }

type EditorHook = {
  project: (x: number, y: number) => { x: number; y: number }
  loaded: () => boolean
  status: () => string
  featureCount: (id: string) => number
  camera: () => { lng: number; lat: number; zoom: number }
  loseContext: () => void
}

const hook = (page: Page) =>
  page.evaluate(() => Boolean((window as unknown as { __zjEditorMap?: EditorHook }).__zjEditorMap))

async function at(page: Page, x: number, y: number) {
  return page.evaluate(
    ([x, y]) => {
      const p = (window as unknown as { __zjEditorMap: EditorHook }).__zjEditorMap.project(x, y)
      const r = document.querySelector('[data-testid="space-map"]')?.getBoundingClientRect()
      if (!r) throw new Error('找不到地图')
      return { x: r.left + p.x, y: r.top + p.y }
    },
    [x, y] as const,
  )
}

const call = <T>(page: Page, fn: string, arg?: string) =>
  page.evaluate(
    ([fn, arg]) =>
      (
        (window as unknown as { __zjEditorMap: Record<string, (a?: string) => unknown> })
          .__zjEditorMap[fn as string] as (a?: string) => unknown
      )(arg),
    [fn, arg] as const,
  ) as Promise<T>

async function click(page: Page, x: number, y: number) {
  const s = await at(page, x, y)
  await page.mouse.click(s.x, s.y)
  await page.waitForTimeout(80)
}

test.describe('路网与寻路引擎 @route-engine', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test('画交叉线自动成路口 → 撤销重做 → 保存不拉线 → 删一段 / 删整条 → 路线检查', async ({
    page,
  }) => {
    test.setTimeout(150_000)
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
    const space = spaces.find((s) => s.basemap)
    test.skip(!space, '没有底图：先跑 @space')
    const spaceId = space?.id as string
    const original = await (await page.request.get(`/v1/spaces/${spaceId}/route-network`)).json()
    const idem = () => ({ 'idempotency-key': crypto.randomUUID() })
    const poi = await (
      await page.request.post('/v1/pois', {
        data: { spaceId, name: { zh: '测试文本：东门' }, pixel: { x: 680, y: 150 } },
        headers: idem(),
      })
    ).json()
    // 设备位停用要二次验证，测完不删：按名字复用上一次建的，避免越跑越多
    const slotName = '测试文本：路线检查设备'
    const existingSlots = (
      await (await page.request.get(`/v1/device-slots?projectId=${project.id}`)).json()
    ).items as { id: string; name: string }[] | undefined
    const reuse = existingSlots?.find((x) => x.name === slotName)
    const slotRes =
      reuse ??
      (await (
        await page.request.post('/v1/device-slots', {
          data: {
            projectId: project.id,
            name: slotName,
            spaceId,
            position: { pixel: { x: 530, y: 200 }, floor: 0 },
          },
          headers: idem(),
        })
      ).json())
    const slotId = (slotRes.slot?.id ?? slotRes.id) as string
    const edgesTab = (n: number) => page.getByRole('tab', { name: new RegExp(`路网\\s*${n}$`) })

    try {
      await page.goto(`/space?p=${project.id}&space=${spaceId}`)
      await expect(page.getByRole('heading', { level: 1, name: '空间与点位' })).toBeVisible()
      await page.waitForFunction(
        () => (window as unknown as { __zjEditorMap?: EditorHook }).__zjEditorMap?.loaded(),
        null,
        { timeout: 20_000 },
      )
      await page.getByRole('tab', { name: /路网/ }).click()
      const base = original.edges.length as number

      // ① 两条交叉线：画第二条时交点自动打断成路口（1 + 2 → 4 段）
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.keyboard.press('r')
      for (const [x, y] of H) await click(page, x, y)
      await page.keyboard.press('Enter')
      await expect(edgesTab(base + 1)).toBeVisible()
      for (const [x, y] of V) await click(page, x, y)
      await expect(edgesTab(base + 4)).toBeVisible()

      // ② 撤销 / 重做：快捷键与工具栏按钮
      await page.keyboard.press('Control+z')
      await expect(edgesTab(base + 1)).toBeVisible()
      await page.keyboard.press('Control+Shift+z')
      await expect(edgesTab(base + 4)).toBeVisible()
      await page.getByRole('button', { name: /^撤销/ }).click()
      await expect(edgesTab(base + 1)).toBeVisible()
      await page.getByRole('button', { name: /^重做/ }).click()
      await expect(edgesTab(base + 4)).toBeVisible()

      // ③ 还在画（橡皮筋线跟着鼠标）时点「保存」：结束这条线、不留拖线、画面不跳
      // 撤销 / 重做后还在画路模式、但没有起点：点下一个起点，再带着橡皮筋线去点保存
      const drawBtn = page.getByRole('button', { name: /^画路/ })
      if ((await drawBtn.getAttribute('aria-pressed')) !== 'true') await drawBtn.click()
      await click(page, 620, 200)
      const hover = await at(page, 620, 230)
      await page.mouse.move(hover.x, hover.y)
      expect(await call<number>(page, 'featureCount', 'draw')).toBeGreaterThan(0)
      const before = await call<{ lng: number; lat: number; zoom: number }>(page, 'camera')
      await page.getByRole('button', { name: '保存路网' }).click()
      await expect(page.getByText('路网已保存')).toBeVisible({ timeout: 10_000 })
      expect(await call<number>(page, 'featureCount', 'draw')).toBe(0)
      const after = await call<{ lng: number; lat: number; zoom: number }>(page, 'camera')
      expect(after.zoom).toBeCloseTo(before.zoom, 6)
      expect(after.lng).toBeCloseTo(before.lng, 9)
      // 回到地图上移动：已经结束绘制，不会再从上一个点拉出线来
      const blank = await at(page, 1500, 60)
      await page.mouse.move(blank.x, blank.y)
      await page.waitForTimeout(100)
      expect(await call<number>(page, 'featureCount', 'draw')).toBe(0)
      // 交点就是路口：四段路共用 (500,120) 那个节点
      const saved = await (await page.request.get(`/v1/spaces/${spaceId}/route-network`)).json()
      const cross = saved.nodes.find(
        (n: { x: number; y: number }) => Math.hypot(n.x - CROSS.x, n.y - CROSS.y) < 3,
      )
      expect(cross, '交点处应有路口节点').toBeTruthy()
      expect(
        saved.edges.filter((e: { from: string; to: string }) => [e.from, e.to].includes(cross.id)),
      ).toHaveLength(4)

      // ④ 删一段：单击选中两点之间那一小段
      await page.keyboard.press('v')
      await click(page, 400, 120)
      const edgeForm = page.getByRole('region', { name: '路段属性' })
      await expect(edgeForm.getByRole('heading', { name: '路段' })).toBeVisible()
      await edgeForm.getByRole('button', { name: '删除这一段' }).click()
      await expect(edgesTab(base + 3)).toBeVisible()

      // ⑤ 删整条：画一条三段的折线，双击选整条，一键删除
      await page.keyboard.press('r')
      for (const [x, y] of W) await click(page, x, y)
      await page.keyboard.press('Enter')
      await expect(edgesTab(base + 6)).toBeVisible()
      await page.keyboard.press('v')
      const mid = await at(page, 350, 355)
      await page.mouse.dblclick(mid.x, mid.y)
      await expect(edgeForm.getByRole('heading', { name: '已选 3 段' })).toBeVisible()
      await edgeForm.getByRole('button', { name: '删除这 3 段' }).click()
      await expect(edgesTab(base + 3)).toBeVisible()
      // 删整条也能撤销
      await page.keyboard.press('Control+z')
      await expect(edgesTab(base + 6)).toBeVisible()
      await page.keyboard.press('Control+Shift+z')
      await expect(edgesTab(base + 3)).toBeVisible()

      // ⑥ 路线检查：选设备 → 到全部点位的路线；点「东门」那条在图上加粗
      const checkPanel = page.getByRole('region', { name: '路线检查' })
      await checkPanel.getByRole('combobox', { name: '路线检查的设备' }).click()
      await page.getByRole('option', { name: '测试文本：路线检查设备' }).click()
      await checkPanel.getByRole('button', { name: '查看到全部点位的路线' }).click()
      const row = checkPanel.getByRole('button', { name: /测试文本：东门/ })
      await expect(row).toBeVisible()
      await expect(row).toContainText(/分钟|像素/)
      await row.click()
      await expect(row).toHaveAttribute('aria-pressed', 'true')
      expect(await call<number>(page, 'featureCount', 'check')).toBeGreaterThan(0)
      await page.waitForTimeout(400)
      await page.screenshot({ path: test.info().outputPath('route-check.png') })

      // 服务端同一套计算（保存后的网）：设备 → 东门可达
      await page.getByRole('button', { name: '保存路网' }).click()
      await expect(page.getByText('路网已保存')).toBeVisible({ timeout: 10_000 })
      const routes = await (
        await page.request.get(`/v1/spaces/${spaceId}/route-network/slot-routes/${slotId}`)
      ).json()
      expect(routes.originOnNetwork).toBe(true)
      expect(routes.routes.find((x: { poiId: string }) => x.poiId === poi.id)?.reachable).toBe(true)

      // ⑦ 显卡上下文丢了：自动恢复（不恢复就重建），最后地图回到正常
      await call(page, 'loseContext')
      await page.waitForFunction(
        () =>
          (window as unknown as { __zjEditorMap?: EditorHook }).__zjEditorMap?.status() ===
            'ready' &&
          (window as unknown as { __zjEditorMap?: EditorHook }).__zjEditorMap?.loaded(),
        null,
        { timeout: 30_000 },
      )
      expect(await hook(page)).toBe(true)
    } finally {
      // 恢复原来的路网、删掉测试点位
      const now = await (await page.request.get(`/v1/spaces/${spaceId}/route-network`)).json()
      await page.request.put(`/v1/spaces/${spaceId}/route-network`, {
        data: {
          expectedVersion: now.version,
          nodes: original.nodes,
          edges: original.edges.map(
            ({ lengthPx: _p, lengthM: _m, ...e }: Record<string, unknown>) => e,
          ),
        },
        headers: idem(),
      })
      const p = await (await page.request.get(`/v1/pois/${poi.id}`)).json()
      // DELETE 的参数走请求体，不是查询串
      await page.request.delete(`/v1/pois/${poi.id}`, {
        data: { expectedVersion: p.version },
        headers: idem(),
      })
    }
  })
})
