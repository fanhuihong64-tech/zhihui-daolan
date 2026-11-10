import { expect, type Page, test } from '@playwright/test'

/**
 * 路网冒烟（@routes）：在 @space 上传的测试底图上沿图里画着的那条路画两段（共用一个路口）→ 路网检查列出没挂上的点位
 * → 「挂到最近的路」→ 保存 → 从设备位试走到 GATE A，出路线与步行时间 → 撤销重做。
 * 依赖 @space 先跑（同一个库里已有底图与 GATE A / HALL B / VIEW C 三个点位）；设备位由本测试经接口建。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

// fixtures/space-basemap.png（1600×900）上那条白色道路的中心线（原图像素，逐列量取）
const ROAD_1 = [
  [130, 693],
  [250, 622],
  [400, 544],
  [600, 455],
  [820, 364],
] as const
const ROAD_2 = [
  [820, 364],
  [1000, 305],
  [1200, 365],
  [1300, 434],
  [1400, 522],
] as const
const SLOT = { x: 175, y: 690 }

type EditorHook = {
  project: (x: number, y: number) => { x: number; y: number }
  zoomTo: (zoom: number, x: number, y: number) => void
  loaded: () => boolean
}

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

test.describe('路网 @routes', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test('画两条路 → 挂接 → 保存 → 试走出路线', async ({ page }) => {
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
    const space = spaces.find((s) => s.basemap)
    test.skip(!space, '没有底图：先跑 @space')
    const pois = (
      await (await page.request.get(`/v1/pois?projectId=${project.id}&limit=100`)).json()
    ).items as { name: { zh: string } }[]
    test.skip(!pois.some((p) => p.name.zh === 'GATE A'), '没有 GATE A：先跑 @space')
    // 设备位（「您在这里」的出发点）
    const slot = await page.request.post('/v1/device-slots', {
      data: {
        projectId: project.id,
        name: 'E2E 入口机',
        spaceId: space?.id,
        position: { pixel: SLOT, floor: 0 },
      },
      headers: { 'idempotency-key': crypto.randomUUID() },
    })
    expect(slot.ok(), `建设备位失败：${slot.status()}`).toBe(true)

    await page.goto(`/space?p=${project.id}&space=${space?.id}`)
    await expect(page.getByRole('heading', { level: 1, name: '空间与点位' })).toBeVisible()
    await page.waitForFunction(
      () => (window as unknown as { __zjEditorMap?: EditorHook }).__zjEditorMap?.loaded(),
      null,
      { timeout: 20_000 },
    )
    await page.getByRole('tab', { name: /路网/ }).click()
    // 没画路之前：点位都没挂上
    const check = page.getByRole('region', { name: '路网检查' })
    await expect(check.getByText('「GATE A」还没挂上路网')).toBeVisible()

    // 画路：R 进入画路，逐点点击，回车结束；第二条从第一条的终点（路口）接着画
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('r')
    for (const road of [ROAD_1, ROAD_2]) {
      for (const [x, y] of road) {
        const s = await at(page, x, y)
        await page.mouse.click(s.x, s.y)
        await page.waitForTimeout(100)
      }
      await page.keyboard.press('Enter')
    }
    await expect(page.getByRole('tab', { name: /路网\s*8/ })).toBeVisible()
    // exact：页面上还有「大屏预览（未保存也会刷新）」，子串匹配会撞多元素；只认路网这个未保存标记
    await expect(page.getByText('未保存', { exact: true })).toBeVisible()

    // 撤销最后一段再重做
    await page.keyboard.press('Control+z')
    await expect(page.getByRole('tab', { name: /路网\s*7/ })).toBeVisible()
    await page.keyboard.press('Control+Shift+z')
    await expect(page.getByRole('tab', { name: /路网\s*8/ })).toBeVisible()
    await page.keyboard.press('v')

    // 挂接：GATE A 与设备位离路近，挂得上；HALL B、VIEW C 离路远，仍列在检查里
    await check.getByRole('button', { name: '挂到最近的路' }).click()
    await expect(check.getByText('「GATE A」还没挂上路网')).toHaveCount(0)
    await expect(check.getByText('「VIEW C」还没挂上路网')).toBeVisible()

    await page.getByRole('button', { name: '保存路网' }).click()
    await expect(page.getByText(/路网已保存/)).toBeVisible({ timeout: 10_000 })
    const saved = await (await page.request.get(`/v1/spaces/${space?.id}/route-network`)).json()
    expect(saved.edges.length).toBeGreaterThanOrEqual(10)
    expect(saved.nodes.some((n: { slotId: string | null }) => n.slotId)).toBe(true)

    // 试走：设备位 → GATE A
    const trial = page.getByRole('region', { name: '试走' })
    await trial.getByRole('checkbox', { name: 'GATE A' }).click()
    const result = page.getByRole('status', { name: '试走结果' })
    await expect(result).toBeVisible()
    await expect(result.getByText('分钟')).toBeVisible()
    await expect(result.getByText('全程无台阶')).toBeVisible()

    // 服务端同一套寻路给出同样可达的结论
    const plan = await page.request.post(`/v1/spaces/${space?.id}/route-network/plan`, {
      data: {
        from: { slotId: (await slot.json()).slot?.id ?? (await slot.json()).id },
        stops: [{ poiId: saved.nodes.find((n: { poiId: string | null }) => n.poiId)?.poiId }],
      },
      headers: { 'idempotency-key': crypto.randomUUID() },
    })
    expect((await plan.json()).reachable).toBe(true)
  })
})
