import { expect, type Page, test } from '@playwright/test'

/**
 * 点位内容冒烟（@poi-content）：项目语种启用后点位多出一行、整段混排粘贴自动拆成中英韩、
 * 新建点位按拼音首字母生成编号（韶山广场 → SSGC）与「重新生成编号」、图标按文件名批量对上、分类筛选计数。
 *
 * 点位名只用韶山底图上印着的地名；各语种文字一律是中性的「测试文本」，不描述任何真实景点。
 * 需要 API、库里至少一个项目（CI 导入 e2e/fixtures/dataset，本地导入韶山数据集）。
 * 坐标取在 1600×900 以内：同一个库里 @space / @poi-media 会换成 fixtures 的小底图，点位落在图外会挡住发布前检查。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

/** 韶山广场：自动编号 SSGC；韶山烈士陵园：按名称归「场馆」；车站路：归「出入口交通」，先给个旧编号 */
const POIS = [
  { zh: '韶山广场', pixel: { x: 600, y: 500 } },
  { zh: '韶山烈士陵园', pixel: { x: 1260, y: 590 } },
  { zh: '车站路', pixel: { x: 1350, y: 340 }, code: 'X1' },
] as const

const MIXED = [
  '测试文本：这是一段中文介绍。',
  'Test text: this is an English intro.',
  '테스트 문장: 한국어 소개입니다.',
].join('\n')

const idem = () => ({ 'idempotency-key': crypto.randomUUID() })

const svg = (d: string) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="${d}"/></svg>`,
  )

async function setup(page: Page, width = 1440) {
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript(() => {
    localStorage.setItem('zj.theme', 'light')
    localStorage.setItem('zj.motion', 'reduce')
  })
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const project = (await (await page.request.get('/v1/projects?limit=1')).json()).items[0] as
    | { id: string }
    | undefined
  test.skip(!project, '库里没有项目：先导入数据集')
  const projectId = project?.id as string
  const spaces = (await (await page.request.get(`/v1/spaces?projectId=${projectId}`)).json())
    .items as { id: string; basemap: unknown }[]
  const spaceId = (spaces.find((s) => s.basemap) ?? spaces[0])?.id as string
  const existing = (
    await (await page.request.get(`/v1/pois?projectId=${projectId}&limit=100`)).json()
  ).items as { id: string; code: string | null; name: { zh?: string } }[]
  const ids: Record<string, string> = {}
  const codes: Record<string, string | null> = {}
  for (const p of POIS) {
    const found = existing.find((e) => e.name.zh === p.zh)
    if (found) {
      ids[p.zh] = found.id
      codes[p.zh] = found.code
      continue
    }
    const c = await page.request.post('/v1/pois', {
      headers: idem(),
      data: {
        spaceId,
        name: { zh: p.zh },
        pixel: p.pixel,
        ...('code' in p ? { code: p.code } : {}),
      },
    })
    expect(c.ok(), `建点位失败：${c.status()} ${await c.text()}`).toBe(true)
    const body = (await c.json()) as { id: string; code: string | null }
    ids[p.zh] = body.id
    codes[p.zh] = body.code
  }
  return { projectId, spaceId, ids, codes }
}

/** 项目语种先回到中英两种，测试里再从界面加上韩文 */
async function resetLanguages(page: Page, projectId: string) {
  const r = await page.request.put(`/v1/projects/${projectId}/languages`, {
    headers: idem(),
    data: {
      items: [
        { lang: 'zh-Hans', enabled: true, isDefault: true },
        { lang: 'en', enabled: true, isDefault: false },
        { lang: 'ko', enabled: false, isDefault: false, fallbackLang: 'en' },
      ],
    },
  })
  expect(r.ok(), `设置语种失败：${r.status()} ${await r.text()}`).toBe(true)
}

const narration = (page: Page) => page.getByRole('region', { name: '介绍与讲解' })
const langRow = (page: Page, name: RegExp) => narration(page).getByRole('listitem', { name })

test.describe('点位内容 @poi-content', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('新建点位按拼音首字母生成编号：韶山广场 → SSGC，按编号能搜到', async ({ page }) => {
    const { projectId, codes } = await setup(page)
    expect(codes.韶山广场).toBe('SSGC')
    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByRole('heading', { level: 1, name: '空间与点位' })).toBeVisible({
      timeout: 20_000,
    })
    await page.getByPlaceholder('名称、编号、拼音或别名').fill('ssgc')
    const list = page.getByRole('list', { name: '点位列表' })
    await expect(list.getByRole('listitem')).toHaveCount(1)
    await expect(list.getByText('韶山广场')).toBeVisible()
  })

  test('重新生成编号：先看对照再改，车站路 X1 → CZL', async ({ page }) => {
    const { projectId, ids } = await setup(page)
    await page.goto(`/space?p=${projectId}`)
    const tools = page.getByRole('toolbar', { name: '点位批量工具' })
    await expect(tools).toBeVisible({ timeout: 20_000 })
    await tools.getByRole('button', { name: '重新生成编号' }).click()
    const dialog = page.getByRole('dialog', { name: '按名称重新生成编号' })
    await expect(dialog).toBeVisible()
    const item = dialog
      .getByTestId('code-preview')
      .getByRole('listitem')
      .filter({ hasText: '车站路' })
    await expect(item).toContainText('X1')
    await expect(item).toContainText('CZL')
    await dialog.getByRole('button', { name: '全部改' }).click()
    await expect(dialog).toBeHidden()
    const poi = await (await page.request.get(`/v1/pois/${ids.车站路}`)).json()
    expect(poi.code).toBe('CZL')
  })

  test('项目语种：在点位面板里启用韩文 → 多出韩文一行', async ({ page }) => {
    const { projectId, ids } = await setup(page)
    await resetLanguages(page, projectId)
    await page.goto(`/space?p=${projectId}&poi=${ids.韶山广场}&panel=narration`)
    await expect(narration(page)).toBeVisible({ timeout: 20_000 })
    await expect(langRow(page, /^英文/)).toBeVisible()
    await expect(langRow(page, /^韩文/)).toHaveCount(0)

    await narration(page)
      .getByRole('toolbar', { name: '多语言工具' })
      .getByRole('button', { name: '语种' })
      .click()
    const sheet = page.getByRole('dialog', { name: '项目语种' })
    await expect(sheet.getByTestId('languages-sheet')).toBeVisible()
    await sheet.getByRole('textbox', { name: '搜索语种' }).fill('한국어')
    await sheet.getByRole('checkbox', { name: /韩文/ }).check()
    await expect(sheet.getByTestId('chosen-languages').getByText('韩文')).toBeVisible()
    await sheet.getByRole('button', { name: '保存 3 种语言' }).click()
    await expect(sheet).toBeHidden()
    await expect(langRow(page, /^韩文/)).toBeVisible()
  })

  test('整段粘贴：中英韩混排自动拆成三段 → 写进各语种简介', async ({ page }) => {
    const { projectId, ids } = await setup(page)
    await page.goto(`/space?p=${projectId}&poi=${ids.韶山广场}&panel=narration`)
    await expect(narration(page)).toBeVisible({ timeout: 20_000 })
    await narration(page).getByRole('button', { name: '整段粘贴' }).click()
    const sheet = page.getByRole('dialog', { name: '整段粘贴，自动分语言' })
    await sheet.getByRole('textbox', { name: '粘贴混排介绍' }).fill(MIXED)
    await sheet.getByRole('radio', { name: /^介绍/ }).check()
    const segs = sheet.getByTestId('split-segment')
    await expect(segs).toHaveCount(3)
    await expect(segs.nth(0)).toHaveAttribute('data-lang', 'zh-Hans')
    await expect(segs.nth(1)).toHaveAttribute('data-lang', 'en')
    await expect(segs.nth(2)).toHaveAttribute('data-lang', 'ko')
    await sheet.getByRole('button', { name: '写入 3 种语言' }).click()
    await expect(sheet).toBeHidden({ timeout: 15_000 })
    await expect(langRow(page, /^韩文/).getByRole('textbox', { name: '韩文介绍' })).toHaveValue(
      '테스트 문장: 한국어 소개입니다.',
    )
    await expect(langRow(page, /^英文/).getByRole('textbox', { name: '英文介绍' })).toHaveValue(
      'Test text: this is an English intro.',
    )

    // 多语对照：三种语言并排
    // 「多语对照」按钮在右下角，正上方是刚写入的通知：通知悬停即暂停自动关闭，
    // 而 Playwright 点击前的鼠标正停在通知上 → 通知永不消失、点击永远被拦。
    // 先把鼠标移开，等通知自己散去再点（真人操作同理）。
    await page.mouse.move(0, 0)
    await expect(page.locator('section[aria-label="通知"] [role="status"]')).toHaveCount(0, {
      timeout: 15_000,
    })
    await narration(page).getByRole('button', { name: '多语对照' }).click()
    const compare = page.getByRole('dialog', { name: /^多语对照/ })
    await expect(compare.getByTestId('compare-grid')).toBeVisible()
    await expect(compare.getByRole('textbox', { name: '韩文介绍' })).toHaveValue(
      '테스트 문장: 한국어 소개입니다.',
    )
    await compare.press('Escape')
  })

  test('图标：一次放进三张，按文件名对上两张，没对上的提示选择；换上后图标位标为已换', async ({
    page,
  }) => {
    const { projectId } = await setup(page)
    // 先恢复内置，免得上一轮留下的已换图标影响计数
    for (const k of ['ic_poi_toilet', 'ic_poi_parking'])
      await page.request.delete(`/v1/projects/${projectId}/poi-icons/${k}`, { headers: idem() })
    await page.goto(`/space?p=${projectId}`)
    const tools = page.getByRole('toolbar', { name: '点位批量工具' })
    await expect(tools).toBeVisible({ timeout: 20_000 })
    await tools.getByRole('button', { name: '图标', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: '点位图标' })
    await expect(sheet.getByTestId('icon-manager')).toBeVisible()
    await sheet.getByTestId('icon-files').setInputFiles([
      { name: '厕所.svg', mimeType: 'image/svg+xml', buffer: svg('M6 4h12v16H6z') },
      { name: 'parking.svg', mimeType: 'image/svg+xml', buffer: svg('M8 4h5a4 4 0 0 1 0 8H8z') },
      { name: '测试图标.svg', mimeType: 'image/svg+xml', buffer: svg('M4 12h16') },
    ])
    const pending = sheet.getByTestId('icon-pending')
    await expect(pending).toHaveCount(3)
    await expect(pending.filter({ hasText: '厕所.svg' })).toContainText('按文件名对上')
    await expect(pending.filter({ hasText: 'parking.svg' })).toContainText('按文件名对上')
    await expect(pending.filter({ hasText: '测试图标.svg' })).toContainText('没对上')
    await sheet.getByRole('button', { name: '换上 2 个图标' }).click()
    const slots = sheet.getByTestId('icon-slots')
    await expect(slots.locator('[data-icon-slot="ic_poi_toilet"]')).toHaveAttribute(
      'data-custom',
      'true',
      { timeout: 15_000 },
    )
    await expect(slots.locator('[data-icon-slot="ic_poi_parking"]')).toHaveAttribute(
      'data-custom',
      'true',
    )
    // 没对上的留在待导入里等人选
    await expect(pending).toHaveCount(1)
    const icons = await (await page.request.get(`/v1/projects/${projectId}/poi-icons`)).json()
    expect((icons.items as { iconKey: string }[]).map((i) => i.iconKey).sort()).toEqual(
      expect.arrayContaining(['ic_poi_parking', 'ic_poi_toilet']),
    )
  })

  test('分类筛选：按项目类型显示点位数，点「纪念馆」只剩该类型点位', async ({ page }) => {
    const { projectId, ids } = await setup(page)
    // R26 后分类筛选按项目类型渲染 chip（data-category=类型 id、data-count=该类型点位数），
    // 不再是旧的 venue/transport 图标大类。先把两个点位的类型摆正：
    // 韶山烈士陵园归「纪念馆」、车站路归「出入口」；chip 按类型名定位，不写死类型 id。
    const types = (await (await page.request.get(`/v1/poi-types?projectId=${projectId}`)).json())
      .items as { id: string; name: { zh: string } }[]
    const memorial = types.find((t) => t.name.zh === '纪念馆')
    const entrance = types.find((t) => t.name.zh === '出入口')
    expect(memorial, '项目里没有「纪念馆」类型').toBeTruthy()
    expect(entrance, '项目里没有「出入口」类型').toBeTruthy()
    for (const [poiId, typeId] of [
      [ids.韶山烈士陵园, memorial?.id],
      [ids.车站路, entrance?.id],
    ] as const) {
      const poi = await (await page.request.get(`/v1/pois/${poiId}`)).json()
      if (poi.typeId === typeId) continue
      const r = await page.request.patch(`/v1/pois/${poiId}`, {
        headers: idem(),
        data: { expectedVersion: poi.version, typeId },
      })
      expect(r.ok(), `改点位类型失败：${r.status()} ${await r.text()}`).toBe(true)
    }
    await page.goto(`/space?p=${projectId}`)
    const filter = page.getByTestId('category-filter')
    await expect(filter).toBeVisible({ timeout: 20_000 })
    const venue = filter.getByRole('button', { name: /^纪念馆/ })
    await expect(venue).toBeVisible()
    const n = Number(await venue.getAttribute('data-count'))
    expect(n).toBeGreaterThanOrEqual(1)
    await venue.click()
    await expect(venue).toHaveAttribute('aria-pressed', 'true')
    const list = page.getByRole('list', { name: '点位列表' })
    await expect(list.getByRole('listitem')).toHaveCount(n)
    await expect(list.getByText('韶山烈士陵园')).toBeVisible()
    await expect(list.getByText('车站路')).toHaveCount(0)
    // 再点一次取消
    await venue.click()
    await expect(filter.getByRole('button', { name: /^全部/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(list.getByText('车站路')).toBeVisible()
  })
})
