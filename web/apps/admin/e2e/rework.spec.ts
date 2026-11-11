import { expect, type Page, test } from '@playwright/test'

/**
 * 阶段一返工冒烟（@rework）：待办跳转按行过滤（R02/R03）、编辑页大屏实时预览（R01）、
 * 类型管理三档不溢出（R21）、导入向导五步与模板下载（R31/R16）。
 * 需要真实 API + 已有点位的项目（CI 先导入数据集并跑过 @space 落点，或本地同理）。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

async function openProject(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.addInitScript(() => {
    localStorage.setItem('zj.theme', 'light')
    localStorage.setItem('zj.motion', 'reduce')
  })
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const projects = await page.request.get('/v1/projects?limit=1')
  const first = (await projects.json()).items[0]
  test.skip(!first, '库里没有项目：先导入数据集')
  return first.id as string
}

test.describe('阶段一返工 @rework', () => {
  test('R02 待办跳转：概览点「缺照片」→ 空间页带 todo=photo 且行数等于待办计数', async ({
    page,
  }) => {
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/?p=${projectId}`)
    const item = page.locator('[data-todo="photo"]')
    await expect(item).toBeVisible()
    const text = (await item.textContent()) ?? ''
    const count = Number(text.match(/\d+/)?.[0] ?? '0')
    expect(count).toBeGreaterThan(0)
    await item.click()
    await expect(page).toHaveURL(/todo=photo/)
    await expect(page.getByText('只看缺照片的点位')).toBeVisible()
    const rows = page.getByRole('list', { name: '点位列表' }).getByRole('button')
    await expect(rows).toHaveCount(count)
  })

  test('R03 同页点击待办即过滤：空间页内点待办，URL 与横幅当场变化', async ({ page }) => {
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    const item = page.locator('[data-todo="photo"]')
    await expect(item).toBeVisible()
    await item.click()
    await expect(page).toHaveURL(/todo=photo/)
    await expect(page.getByText('只看缺照片的点位')).toBeVisible()
  })

  test('R01 实时预览：改名称后 1 秒内预览出现新文字（不保存）', async ({ page }) => {
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    const firstPoi = page.getByRole('list', { name: '点位列表' }).getByRole('button').first()
    await expect(firstPoi).toBeVisible()
    await firstPoi.click()
    const preview = page.getByTestId('poi-live-preview')
    await expect(preview).toBeVisible()
    const form = page.getByRole('form', { name: '点位属性' })
    await expect(form).toBeVisible()
    // 名称以表单输入框为准（列表按钮文字还拼了编号，不能当原名）
    const original = await form.getByLabel('名称').inputValue()
    await form.getByLabel('名称').fill(`${original}·改`)
    await expect(page.getByTestId('poi-preview-title')).toHaveText(`${original}·改`, {
      timeout: 1000,
    })
    // 复原名称并保存，避免影响其他用例
    await form.getByLabel('名称').fill(original)
    await form.getByRole('button', { name: '保存' }).click()
  })

  test('R21 类型管理：打开弹窗逐行显示；390 无横向溢出', async ({ page }) => {
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    await page.getByRole('button', { name: '管理点位类型' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('input[value="景点"]')).toBeVisible()
    await expect(dialog.locator('input[value="卫生间"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBe(0)
  })

  test('R31/R16 导入向导：五步齐全，标准模板可下载', async ({ page }) => {
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/content?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    await page.getByRole('tab', { name: '导入介绍表' }).click()
    const steps = page.getByRole('list', { name: '导入步骤' }).getByRole('listitem')
    await expect(steps).toHaveCount(5)
    for (const label of ['上传', '认值', '核对', '落位', '完成'])
      await expect(page.getByRole('list', { name: '导入步骤' })).toContainText(label)
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '下载标准模板' }).click()
    const download = await downloadPromise
    // 无头 Chromium 对 blob 下载的 suggestedFilename 固定回退为 download，
    // 文件名本身由接口返回并在 api 测试里断言；这里验下载到的确实是 xlsx（PK 头）
    const path = await download.path()
    expect(path).toBeTruthy()
    const { readFile } = await import('node:fs/promises')
    const bytes = await readFile(path as string)
    expect(bytes.length).toBeGreaterThan(1000)
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK')
  })
})

// ───────────────────────── 第二轮返工（B02–B04/B07/B08/B10 + R09） ─────────────────────────

const idem = () => ({ 'idempotency-key': crypto.randomUUID() })
const tag = () => Date.now().toString().slice(-6)
const body = (s: string) => `这是${s}的测试介绍文字，内容中性，仅用于导入测试。`

function csvBuffer(rows: string[][]) {
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)
  return Buffer.from(`${rows.map((r) => r.map(cell).join(',')).join('\n')}\n`, 'utf8')
}

interface PoiItem {
  id: string
  name: { zh?: string }
  typeId: string | null
  typeUnconfirmed?: boolean
  version?: number
}

async function listPois(page: Page, projectId: string): Promise<PoiItem[]> {
  const r = await page.request.get(`/v1/pois?projectId=${projectId}&limit=100`)
  expect(r.ok(), `查点位失败：${r.status()}`).toBe(true)
  return (await r.json()).items as PoiItem[]
}

async function firstSpaceId(page: Page, projectId: string): Promise<string> {
  const spaces = (await (await page.request.get(`/v1/spaces?projectId=${projectId}`)).json())
    .items as { id: string; basemap: unknown }[]
  return (spaces.find((s) => s.basemap) ?? spaces[0])?.id as string
}

async function createPoiRaw(
  page: Page,
  spaceId: string,
  name: string,
  pixel: { x: number; y: number },
  extra: Record<string, unknown> = {},
) {
  const c = await page.request.post('/v1/pois', {
    headers: idem(),
    data: { spaceId, name: { zh: name }, pixel, ...extra },
  })
  expect(c.ok(), `建点位 ${name} 失败：${c.status()} ${await c.text()}`).toBe(true)
  return (await c.json()) as PoiItem
}

async function ensurePoi(
  page: Page,
  projectId: string,
  spaceId: string,
  name: string,
  pixel: { x: number; y: number },
): Promise<PoiItem> {
  const found = (await listPois(page, projectId)).find((p) => p.name.zh === name)
  return found ?? (await createPoiRaw(page, spaceId, name, pixel))
}

/** 同名两点位 = 导入同名行必歧义（样本三定版）：保证项目里至少有两个「同心亭」 */
async function ensureAmbiguousPair(page: Page, projectId: string, spaceId: string) {
  const existing = (await listPois(page, projectId)).filter((p) => p.name.zh === '同心亭')
  for (let i = existing.length; i < 2; i++)
    await createPoiRaw(page, spaceId, '同心亭', { x: 180 + i * 20, y: 180 })
}

async function setLanguagesZhEn(page: Page, projectId: string) {
  const r = await page.request.put(`/v1/projects/${projectId}/languages`, {
    headers: idem(),
    data: {
      items: [
        { lang: 'zh-Hans', enabled: true, isDefault: true },
        { lang: 'en', enabled: true, isDefault: false },
      ],
    },
  })
  expect(r.ok(), `设置语种失败：${r.status()} ${await r.text()}`).toBe(true)
}

async function putZhText(page: Page, poiId: string, title: string) {
  const r = await page.request.put(`/v1/pois/${poiId}/texts/zh-Hans`, {
    headers: idem(),
    data: { title, body: body(title) },
  })
  expect(r.ok(), `写中文正文失败：${r.status()} ${await r.text()}`).toBe(true)
}

async function uploadCsv(page: Page, projectId: string, rows: string[][], fileName: string) {
  await page.goto(`/content?p=${projectId}&tab=import`)
  await expect(page.getByTestId('zj-shell')).toBeVisible()
  await page.locator('input[type="file"]').setInputFiles({
    name: fileName,
    mimeType: 'text/csv',
    buffer: csvBuffer(rows),
  })
  await expect(page.getByRole('table', { name: '列映射' })).toBeVisible({ timeout: 15_000 })
}

/** 认值步 → 核对步；没有要核对的行会直接落到预览步，返回 false */
async function toCheckStep(page: Page): Promise<boolean> {
  const next = page.getByRole('button', { name: /^(核对 \d+ 处|看差异)$/ })
  await expect(next).toBeVisible()
  const label = (await next.textContent()) ?? ''
  await next.click()
  if (!label.includes('核对')) return false
  await expect(page.getByText('只列出需要你决定的；其余已自动处理')).toBeVisible()
  return true
}

const importButton = (page: Page) =>
  page.getByRole('button', { name: /^(导入：|还有 \d+ 行必须处理)/ })

async function toPreviewStep(page: Page) {
  await page.getByRole('button', { name: '看差异', exact: true }).click()
  await expect(importButton(page)).toBeVisible({ timeout: 15_000 })
}

/** 概览待办项 → 点进对应页 → 过滤行数与待办计数一致（audio/en 看内容表，type 看空间列表） */
async function todoCountCase(page: Page, key: 'audio' | 'en' | 'type', banner: string) {
  const projectId = await openProject(page, 1440, 900)
  await page.goto(`/?p=${projectId}`)
  const item = page.locator(`[data-todo="${key}"]`)
  await expect(item).toBeVisible()
  const count = Number(((await item.textContent()) ?? '').match(/\d+/)?.[0] ?? '0')
  expect(count, `待办 ${key} 计数应大于 0`).toBeGreaterThan(0)
  await item.click()
  await expect(page).toHaveURL(new RegExp(`todo=${key}`))
  await expect(page.getByText(banner)).toBeVisible()
  const rows =
    key === 'type'
      ? page.getByRole('list', { name: '点位列表' }).getByRole('button')
      : page.locator('table[aria-label="多语言内容表"] tbody tr')
  await expect(rows).toHaveCount(count, { timeout: 15_000 })
  return projectId
}

test.describe('阶段一返工二轮 @rework', () => {
  test.describe.configure({ mode: 'serial' })

  test('待办计数对齐：概览「讲解未生成」→ 内容页行数 = 计数', async ({ page }) => {
    const projectId = await openProject(page, 1440, 900)
    const spaceId = await firstSpaceId(page, projectId)
    // 造数：有中文正文、没讲解音频的点位，必进「讲解未生成」
    const poi = await ensurePoi(page, projectId, spaceId, '计数凉亭甲', { x: 120, y: 120 })
    await putZhText(page, poi.id, '计数凉亭甲')
    await todoCountCase(page, 'audio', '只看讲解未生成的点位')
  })

  test('待办计数对齐（B10）：概览「没英文」→ 内容页行数 = 计数', async ({ page }) => {
    const projectId = await openProject(page, 1440, 900)
    const spaceId = await firstSpaceId(page, projectId)
    await setLanguagesZhEn(page, projectId)
    // 造数：默认语种正文非空、没有任何英文的点位（B10 口径）
    const poi = await ensurePoi(page, projectId, spaceId, '计数凉亭乙', { x: 140, y: 140 })
    await putZhText(page, poi.id, '计数凉亭乙')
    await todoCountCase(page, 'en', '只看没英文的点位')
  })

  test('待办计数对齐：概览「类型待确认」→ 空间页行数 = 计数', async ({ page }) => {
    const projectId = await openProject(page, 1440, 900)
    const spaceId = await firstSpaceId(page, projectId)
    // 造数：名字猜不出类型的点位会落到景点类并标「类型待确认」；挨个试到命中为止
    let made = false
    for (const name of ['计数石桥', '计数竹林', '计数读书台', '计数月亮门']) {
      const poi = await ensurePoi(page, projectId, spaceId, name, { x: 160, y: 160 })
      const detail = (await (await page.request.get(`/v1/pois/${poi.id}`)).json()) as PoiItem
      if (detail.typeUnconfirmed) {
        made = true
        break
      }
    }
    expect(made, '没造出类型待确认的点位').toBe(true)
    await todoCountCase(page, 'type', '只看类型待确认的点位')
  })

  test('B02 红行拦截：有未处理红行时导入按钮禁用并写明行数', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    const spaceId = await firstSpaceId(page, projectId)
    await ensureAmbiguousPair(page, projectId, spaceId)
    await uploadCsv(
      page,
      projectId,
      [
        ['名称', '简介'],
        ['同心亭', body('同心亭')],
      ],
      'rework-b02.csv',
    )
    expect(await toCheckStep(page)).toBe(true)
    const row = page.locator('li', { hasText: '同心亭' })
    await expect(row.getByText(/必须处理/)).toBeVisible()
    await toPreviewStep(page)
    // 不处理红行：按钮禁用，文案直接写还有几行
    await expect(importButton(page)).toBeDisabled()
    await expect(importButton(page)).toHaveText(/还有 1 行必须处理/)
    await expect(page.getByText('标红的行还没处理完，回到核对步处理后才能导入')).toBeVisible()
  })

  test('B03 全部新建后即时刷新：行决定即时生效，预览步点位数跟随', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    const t = tag()
    const names = [`新行亭${t}`, `新行桥${t}`]
    await uploadCsv(
      page,
      projectId,
      [
        ['名称', '简介'],
        [names[0] as string, body(names[0] as string)],
        [names[1] as string, body(names[1] as string)],
      ],
      'rework-b03.csv',
    )
    expect(await toCheckStep(page)).toBe(true)
    const firstRow = page.locator('li', { hasText: names[0] })
    // B01：名称齐全的中文新行是黄带「建议看一眼」，不再是红
    await expect(firstRow.getByText(/建议看一眼/)).toBeVisible()
    const newBtn = firstRow.getByRole('button', { name: '新建', exact: true })
    expect((await newBtn.getAttribute('class')) ?? '').not.toContain('zj-button-primary-bg')
    await page.getByRole('button', { name: '全部新建' }).click()
    // B03：resolve 成功即刷新——「新建」按钮即时变主按钮样式，不用手动刷新页面
    await expect
      .poll(async () => (await newBtn.getAttribute('class')) ?? '', { timeout: 10_000 })
      .toContain('zj-button-primary-bg')
    await toPreviewStep(page)
    await expect(importButton(page)).toHaveText(/新建 2 个点位/)
    await expect(importButton(page)).toBeEnabled()
  })

  test('B04 未匹配重复：第二行合并到第一行，只建一个点位', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    const t = tag()
    const name = `花房${t}`
    await uploadCsv(
      page,
      projectId,
      [
        ['名称', '简介'],
        [name, body(`${name}甲`)],
        [name, body(`${name}乙`)],
      ],
      'rework-b04a.csv',
    )
    expect(await toCheckStep(page)).toBe(true)
    const dupRow = page.locator('li', { hasText: '表里重名：与第 2 行同名' })
    await expect(dupRow.getByText(/表里重名：与第 2 行同名/)).toBeVisible()
    const primaryRow = page
      .locator('li', { hasText: name })
      .filter({ has: page.getByRole('button', { name: '新建', exact: true }) })
    await primaryRow.getByRole('button', { name: '新建', exact: true }).click()
    await dupRow.getByRole('button', { name: /合并到第 2 行/ }).click()
    await toPreviewStep(page)
    await expect(importButton(page)).toHaveText(/新建 1 个点位/)
    await importButton(page).click()
    await expect(page.getByText(/已导入 \d+ 条/)).toBeVisible({ timeout: 15_000 })
    const pois = (await listPois(page, projectId)).filter((p) => p.name.zh === name)
    expect(pois).toHaveLength(1)
  })

  test('B04 已匹配重复：先选一行才能导入，按所选行入库', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    const spaceId = await firstSpaceId(page, projectId)
    const poi = await ensurePoi(page, projectId, spaceId, '望湖亭', { x: 220, y: 220 })
    const t = tag()
    await uploadCsv(
      page,
      projectId,
      [
        ['名称', '简介'],
        ['望湖亭', `望湖亭甲版${t}的介绍文字，内容中性。`],
        ['望湖亭', `望湖亭乙版${t}的介绍文字，内容中性。`],
      ],
      'rework-b04b.csv',
    )
    expect(await toCheckStep(page)).toBe(true)
    // 选行控件在（每行都带整组按钮，取第一组即可）
    await expect(page.getByRole('button', { name: '用第 2 行', exact: true }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: '用第 3 行', exact: true }).first()).toBeVisible()
    await toPreviewStep(page)
    // 没选行：整组算未处理，按钮禁用
    await expect(importButton(page)).toBeDisabled()
    await expect(importButton(page)).toHaveText(/还有 2 行必须处理/)
    await page.getByRole('button', { name: '上一步' }).click()
    await expect(page.getByText('只列出需要你决定的；其余已自动处理')).toBeVisible()
    await page.getByRole('button', { name: '用第 3 行', exact: true }).first().click()
    await toPreviewStep(page)
    await expect(importButton(page)).toBeEnabled()
    await importButton(page).click()
    await expect(page.getByText(/已导入 \d+ 条/)).toBeVisible({ timeout: 15_000 })
    const content = await (await page.request.get(`/v1/pois/${poi.id}/content`)).json()
    const zh = content.row.cells['zh-Hans'] as
      | { text?: { title?: string; summary?: string; body?: string } }
      | undefined
    // CSV 的「简介」列落在 summary 上：整格文字里必须只有乙版、没有甲版
    const applied = [zh?.text?.summary ?? '', zh?.text?.body ?? ''].join('\n')
    expect(applied).toContain(`乙版${t}`)
    expect(applied).not.toContain(`甲版${t}`)
  })

  test('R09 行内改类型：核对步改类型，入库后点位就是新类型', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    const t = tag()
    const name = `改类亭${t}`
    await uploadCsv(
      page,
      projectId,
      [
        ['名称', '简介'],
        [name, body(name)],
      ],
      'rework-r09.csv',
    )
    expect(await toCheckStep(page)).toBe(true)
    const row = page.locator('li', { hasText: name })
    const typeInput = row.getByLabel('第 2 行类型')
    await typeInput.fill('休息区')
    await typeInput.blur()
    // 改完即存：行头类型跟着变（resolve 回刷后的行数据）
    await expect(row.getByText('类型：休息区')).toBeVisible({ timeout: 10_000 })
    await row.getByRole('button', { name: '新建', exact: true }).click()
    await toPreviewStep(page)
    await importButton(page).click()
    await expect(page.getByText(/已导入 \d+ 条/)).toBeVisible({ timeout: 15_000 })
    const poi = (await listPois(page, projectId)).find((p) => p.name.zh === name)
    expect(poi, '没找到导入的点位').toBeTruthy()
    const types = (await (await page.request.get(`/v1/poi-types?projectId=${projectId}`)).json())
      .items as { id: string; name: { zh: string } }[]
    expect(types.find((x) => x.id === poi?.typeId)?.name.zh).toBe('休息区')
  })

  test('歧义行：点「跳过」后不再计入未处理，可以继续导入', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    const spaceId = await firstSpaceId(page, projectId)
    await ensureAmbiguousPair(page, projectId, spaceId)
    await uploadCsv(
      page,
      projectId,
      [
        ['名称', '简介'],
        ['同心亭', body('同心亭')],
      ],
      'rework-ambiguous.csv',
    )
    expect(await toCheckStep(page)).toBe(true)
    const row = page.locator('li', { hasText: '同心亭' })
    await expect(row.getByText(/必须处理/)).toBeVisible()
    await row.getByRole('button', { name: '跳过', exact: true }).click()
    await toPreviewStep(page)
    await expect(importButton(page)).toBeEnabled()
    await expect(importButton(page)).toHaveText(/^导入：/)
  })

  test('B08 类型删除后点撤销：类型与点位都恢复', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    const spaceId = await firstSpaceId(page, projectId)
    const t = tag()
    const typeName = `撤销类${t}`
    const tc = await page.request.post('/v1/poi-types', {
      headers: idem(),
      data: { projectId, name: { zh: typeName } },
    })
    expect(tc.ok(), `建类型失败：${tc.status()} ${await tc.text()}`).toBe(true)
    const typeId = ((await tc.json()) as { id: string }).id
    const poi = await createPoiRaw(page, spaceId, `撤销点位${t}`, { x: 240, y: 240 }, { typeId })

    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    await page.getByRole('button', { name: '管理点位类型' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const row = dialog.locator(`li:has(input[value="${typeName}"])`)
    await expect(row).toHaveCount(1)
    await row.getByRole('button', { name: `「${typeName}」更多操作` }).click()
    await page.getByRole('menuitem', { name: '删除并转到' }).hover()
    await page.getByRole('menuitem', { name: '景点', exact: true }).click()
    await expect(page.getByText(/个点位会转到「景点」/)).toBeVisible()
    await page.getByRole('button', { name: '删除', exact: true }).click()
    // C09 后弹窗内也有一行「已删除「X」」，toast 断言要圈在通知区里，免得二义
    await expect(
      page.locator('section[aria-label="通知"]').getByText(new RegExp(`已删除「${typeName}」`)),
    ).toBeVisible({
      timeout: 10_000,
    })
    await expect(dialog.locator(`input[value="${typeName}"]`)).toHaveCount(0)
    // B08：toast 上的撤销必须真生效（旧实现读到旧快照，点了没反应）。
    // 注意：类型弹窗开着时通知区被标 aria-hidden，getByRole 找不到里面的按钮，按文本定位。
    await page.locator('section[aria-label="通知"] button', { hasText: '撤销' }).click()
    await expect(
      page
        .locator('section[aria-label="通知"]')
        .getByText(new RegExp(`已撤销，点位已转回「${typeName}」`)),
    ).toBeVisible({
      timeout: 10_000,
    })
    // 点 toast 按钮会被类型弹窗当作「点击外部」顺带关掉弹窗：关了就重开，
    // 类型应在列表里（撤销重建的是同名新类型）
    if (!(await dialog.isVisible().catch(() => false))) {
      await page.getByRole('button', { name: '管理点位类型' }).click()
      await expect(dialog).toBeVisible()
    }
    await expect(dialog.locator(`input[value="${typeName}"]`)).toBeVisible({ timeout: 10_000 })
    const types = (await (await page.request.get(`/v1/poi-types?projectId=${projectId}`)).json())
      .items as { id: string; name: { zh: string } }[]
    const recreated = types.find((x) => x.name.zh === typeName)
    expect(recreated, '撤销后类型没回来').toBeTruthy()
    const poiNow = (await (await page.request.get(`/v1/pois/${poi.id}`)).json()) as PoiItem
    expect(poiNow.typeId).toBe(recreated?.id)
  })

  test('类型拖动排序：拖动第一行到第三行，顺序变化并保存', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    await page.getByRole('button', { name: '管理点位类型' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const nameInputs = dialog.locator('li input[aria-label="类型名称"]')
    await expect(nameInputs.first()).toBeVisible()
    const readOrder = async () =>
      nameInputs.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))
    const before = await readOrder()
    expect(before.length).toBeGreaterThanOrEqual(3)
    const [first, , third] = before as [string, string, string]
    const handle = dialog.getByRole('button', { name: `拖动排序「${first}」` })
    await expect(handle).toBeVisible()
    const target = dialog.locator(`li:has(input[value="${third}"])`)
    // HTML5 拖放（手柄 draggable、li 接 dragover/drop）：走 Playwright 原生拖放管线
    await handle.dragTo(target)
    await expect
      .poll(async () => (await readOrder()).indexOf(first as string), { timeout: 10_000 })
      .toBe(2)
    // 关掉重开，顺序仍是保存后的（不是本地假象）
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '管理点位类型' }).click()
    await expect(dialog.locator(`li input[value="${first}"]`)).toBeVisible()
    expect((await readOrder()).indexOf(first as string)).toBe(2)
  })

  test('导入落位与完成页：落位步放下点位，完成页写明已落位与翻译结果（B07）', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    await setLanguagesZhEn(page, projectId)
    const t = tag()
    const name = `落位亭${t}`
    await uploadCsv(
      page,
      projectId,
      [
        ['名称', '简介'],
        [name, body(name)],
      ],
      'rework-place.csv',
    )
    expect(await toCheckStep(page)).toBe(true)
    const row = page.locator('li', { hasText: name })
    await row.getByRole('button', { name: '新建', exact: true }).click()
    await toPreviewStep(page)
    // 落位：先点点位条，再在底图上点位置
    const chip = page.getByRole('button', { name: new RegExp(name) })
    await expect(chip).toContainText('未落位')
    await chip.click()
    const mapBox = page.locator('[style*="aspect-ratio"]').first()
    await expect(mapBox).toBeVisible()
    const box = await mapBox.boundingBox()
    expect(box, '底图区域没量到尺寸').toBeTruthy()
    await page.mouse.click(
      (box?.x ?? 0) + (box?.width ?? 0) / 2,
      (box?.y ?? 0) + (box?.height ?? 0) / 2,
    )
    await expect(chip).toContainText('已落位')
    await page.getByRole('button', { name: '保存落位' }).click()
    await expect(page.getByText(/已落位 1 个/)).toBeVisible({ timeout: 10_000 })
    await importButton(page).click()
    // 完成页：已落位与待落位分开写；翻译一行必有其一（译稿数或未翻译原因）
    await expect(page.getByText(/新建 1 个点位，已落位 1 个/)).toBeVisible({
      timeout: 15_000,
    })
    const translation = page
      .getByText(/已生成 \d+ 条译稿（机器翻译，待审）/)
      .or(page.getByText(/未翻译：/))
    await expect(translation.first()).toBeVisible()
    const poi = (await listPois(page, projectId)).find((p) => p.name.zh === name)
    expect(poi, '导入后没找到点位').toBeTruthy()
  })
})

// ───────────────────────── 第三轮返工（C01/C03/C05/C07/C09） ─────────────────────────

/** 截图落盘目录：默认相对工作目录（CI 可写），可用环境变量 SHOTS3 指到别处 */
// biome-ignore lint/suspicious/noUndeclaredEnvVars: 截图目录是 e2e 专用可选覆盖，不进 turbo 任务环境声明
const SHOTS3 = process.env.SHOTS3 ?? 'test-results/shots3-round4'

async function ensureShots3() {
  const { mkdir } = await import('node:fs/promises')
  await mkdir(SHOTS3, { recursive: true })
}

const SPOT_TEXTS: Record<string, { title: string; summary?: string; body: string }> = {
  'zh-Hans': {
    title: '示例讲解点',
    summary: '测试文本：这是一段中文简介。',
    body: '测试文本：这是一段用来检查中文朗读的短文，没有实际内容。',
  },
  en: {
    title: 'Sample Stop',
    summary: 'Test text: a short English summary.',
    body: 'Test text: a short passage used to check English narration. It has no real content.',
  },
  ja: {
    title: 'サンプル地点',
    body: 'テスト用の文章です。これは地点の文章で、よみあげのテストにつかいます。',
  },
  ko: {
    title: '샘플 지점',
    body: '테스트용 문장입니다. 한국어 낭독을 확인하기 위한 짧은 글입니다.',
  },
}

/** 与 @narration 同一个讲解点：四语种文字齐全，内容页签里控件多，适合验焦点不被盖 */
async function ensureSpot(page: Page, projectId: string, spaceId: string) {
  const langs = await page.request.put(`/v1/projects/${projectId}/languages`, {
    headers: idem(),
    data: {
      items: [
        { lang: 'zh-Hans', enabled: true, isDefault: true },
        { lang: 'en', enabled: true, isDefault: false },
        { lang: 'ja', enabled: true, isDefault: false, fallbackLang: 'en' },
        { lang: 'ko', enabled: true, isDefault: false, fallbackLang: 'en' },
      ],
    },
  })
  expect(langs.ok(), `启用语种失败：${langs.status()}`).toBe(true)
  const poi = await ensurePoi(page, projectId, spaceId, '示例讲解点', { x: 320, y: 240 })
  for (const [lang, t] of Object.entries(SPOT_TEXTS)) {
    const w = await page.request.put(`/v1/pois/${poi.id}/texts/${lang}`, {
      headers: idem(),
      data: t,
    })
    expect(w.ok(), `写 ${lang} 文本失败：${w.status()} ${await w.text()}`).toBe(true)
  }
  return poi
}

async function openPoiPanel(page: Page, projectId: string, poiId: string, name: string) {
  // ?poi= 会直接打开该点位的编辑面板（数据异步加载，必须等，不能用瞬时 isVisible 判断）
  await page.goto(`/space?p=${projectId}&poi=${poiId}`)
  const form = page.getByRole('form', { name: '点位属性' })
  await expect(form).toBeVisible({ timeout: 15_000 })
  await expect(form.getByLabel('名称')).toHaveValue(name)
  await expect(page.getByTestId('poi-live-preview')).toBeVisible()
}

/**
 * C01：从当前焦点起连按 Tab，逐个验焦点元素与吸顶预览框的关系——
 * 完全不相交、或焦点就在预览内部（预览自己的控件）都算可见；
 * 部分重叠 = 被预览盖住一段，判失败。
 */
async function expectFocusNeverCovered(page: Page, tabs: number) {
  const violations: string[] = []
  for (let i = 0; i < tabs; i++) {
    await page.keyboard.press('Tab')
    const v = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      const pv = document.querySelector('[data-testid="poi-live-preview"]')
      if (!el || !pv || el === document.body) return null
      const a = el.getBoundingClientRect()
      const b = pv.getBoundingClientRect()
      if (a.width === 0 || a.height === 0) return null
      const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (ix <= 0 || iy <= 0) return null
      const contained =
        a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom
      if (contained) return null
      const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)
      return `${el.tagName}[${label}] 与预览部分重叠 ${Math.round(ix)}x${Math.round(iy)}`
    })
    if (v) violations.push(`第 ${i + 1} 次 Tab：${v}`)
  }
  expect(violations, `焦点被吸顶预览盖住：\n${violations.join('\n')}`).toEqual([])
}

test.describe('第三轮返工 @rework', () => {
  test.describe.configure({ mode: 'serial' })

  for (const vp of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
  ]) {
    test(`C01 焦点不被吸顶预览遮挡（${vp.width}×${vp.height}）`, async ({ page }) => {
      test.setTimeout(180_000)
      const projectId = await openProject(page, vp.width, vp.height)
      const spaceId = await firstSpaceId(page, projectId)
      const spot = await ensureSpot(page, projectId, spaceId)
      await openPoiPanel(page, projectId, spot.id, '示例讲解点')
      // 内容页签：控件最密，从页签起连 Tab 30 次，焦点不许被预览盖住
      await page.getByRole('tab', { name: '内容', exact: true }).click()
      await expectFocusNeverCovered(page, 30)
      // 显示页签：开始时间框 scrollIntoView 后必须露全（点命中自身）
      await page.getByRole('tab', { name: '显示', exact: true }).click()
      let start = page.getByLabel('开始时间')
      if ((await start.count()) === 0) {
        await page.getByRole('button', { name: '加一条开放时间' }).click()
        start = page.getByLabel('开始时间')
      }
      await expect(start).toBeVisible()
      const hit = await start.evaluate(async (el) => {
        el.scrollIntoView()
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)))
        const r = el.getBoundingClientRect()
        const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return topEl === el || (topEl !== null && el.contains(topEl))
      })
      expect(hit, '开始时间输入框被吸顶预览盖住').toBe(true)
    })
  }

  test('C03 已匹配重复：选行后整组留在列表，状态文案与选中态跟随选行', async ({ page }) => {
    test.setTimeout(120_000)
    await ensureShots3()
    const projectId = await openProject(page, 1440, 900)
    const spaceId = await firstSpaceId(page, projectId)
    await ensurePoi(page, projectId, spaceId, '望湖亭', { x: 220, y: 220 })
    const t = tag()
    await uploadCsv(
      page,
      projectId,
      [
        ['名称', '简介'],
        ['望湖亭', `望湖亭甲版${t}的介绍文字，内容中性。`],
        ['望湖亭', `望湖亭乙版${t}的介绍文字，内容中性。`],
        ['望湖亭', `望湖亭丙版${t}的介绍文字，内容中性。`],
      ],
      'rework-c03a.csv',
    )
    expect(await toCheckStep(page)).toBe(true)
    // 未选时：整组三行都在，每行写「先选一行用」
    await expect(page.getByText(/先选一行用/)).toHaveCount(3)
    // 选最后一行（第 4 行）：三行不许消失（旧实现选完行就从列表蒸发）
    await page.getByRole('button', { name: '用第 4 行', exact: true }).first().click()
    await expect(page.getByText('已选这一行', { exact: true })).toHaveCount(1, {
      timeout: 10_000,
    })
    await expect(page.getByText('已选第 4 行，这一行不导入', { exact: true })).toHaveCount(2)
    // 三个选行按钮恒在（三行各一份），选中者 aria-pressed=true
    for (const n of [2, 3, 4]) {
      await expect(page.getByRole('button', { name: `用第 ${n} 行`, exact: true })).toHaveCount(3)
    }
    await expect(
      page.getByRole('button', { name: '用第 4 行', exact: true }).first(),
    ).toHaveAttribute('aria-pressed', 'true')
    await expect(
      page.getByRole('button', { name: '用第 2 行', exact: true }).first(),
    ).toHaveAttribute('aria-pressed', 'false')
    await page.screenshot({ path: `${SHOTS3}/c03-check-selected.png` })
    // 改选第 2 行：状态整组跟着变
    await page.getByRole('button', { name: '用第 2 行', exact: true }).first().click()
    await expect(page.getByText('已选第 2 行，这一行不导入', { exact: true })).toHaveCount(2, {
      timeout: 10_000,
    })
    await expect(page.getByText('已选这一行', { exact: true })).toHaveCount(1)
    await expect(
      page.getByRole('button', { name: '用第 2 行', exact: true }).first(),
    ).toHaveAttribute('aria-pressed', 'true')
    await expect(
      page.getByRole('button', { name: '用第 4 行', exact: true }).first(),
    ).toHaveAttribute('aria-pressed', 'false')
  })

  test('C03 未匹配重复：文案改「表里重名」，合并后有选中态并写明介绍以哪行为准', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    const t = tag()
    const name = `并房${t}`
    await uploadCsv(
      page,
      projectId,
      [
        ['名称', '简介'],
        [name, body(`${name}甲`)],
        [name, body(`${name}乙`)],
      ],
      'rework-c03b.csv',
    )
    expect(await toCheckStep(page)).toBe(true)
    const dupRow = page.locator('li', {
      has: page.getByRole('button', { name: '合并到第 2 行' }),
    })
    await expect(dupRow).toHaveCount(1)
    // 新文案：对新点位只说表里重名，不提「同一点位、同一语种」
    await expect(dupRow.getByText('表里重名：与第 2 行同名', { exact: true })).toBeVisible()
    const mergeBtn = dupRow.getByRole('button', { name: '合并到第 2 行' })
    await expect(mergeBtn).toHaveAttribute('aria-pressed', 'false')
    await mergeBtn.click()
    // 合并后：按钮选中态 + 文案写明并入哪一行、介绍以本行为准
    await expect(mergeBtn).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 })
    await expect(
      dupRow.getByText('并入第 2 行的新点位，介绍以第 3 行为准', { exact: true }),
    ).toBeVisible()
    // 主行同步写明有内容并进来
    const primaryRow = page
      .locator('li', { hasText: name })
      .filter({ has: page.getByRole('button', { name: '新建', exact: true }) })
    await expect(primaryRow.getByText(/内容并入这一行/)).toBeVisible({ timeout: 10_000 })
  })

  test('C05 390 五步走完：每一步当前步名都完整在视口内', async ({ page }) => {
    test.setTimeout(180_000)
    await ensureShots3()
    const projectId = await openProject(page, 390, 844)
    const name = `步进亭${tag()}`
    const stepShot = async (n: number, label: string) => {
      const cur = page.locator('[aria-current="step"]')
      await expect(cur).toBeVisible()
      await expect(cur).toContainText(label)
      // 当前步自动滚入可视区需要一点时间，轮询等它停稳
      await expect
        .poll(
          async () => {
            const box = await cur.boundingBox()
            return box ? Math.round(box.x) : -999
          },
          { timeout: 10_000 },
        )
        .toBeGreaterThanOrEqual(0)
      const box = await cur.boundingBox()
      expect(box, `第 ${n} 步当前步没量到尺寸`).toBeTruthy()
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
      expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(391)
      await page.screenshot({ path: `${SHOTS3}/step-${n}.png` })
    }
    await page.goto(`/content?p=${projectId}&tab=import`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    await stepShot(1, '上传')
    await page.locator('input[type="file"]').setInputFiles({
      name: 'rework-c05.csv',
      mimeType: 'text/csv',
      buffer: csvBuffer([
        ['名称', '简介'],
        [name, body(name)],
      ]),
    })
    await expect(page.getByRole('table', { name: '列映射' })).toBeVisible({ timeout: 15_000 })
    await stepShot(2, '认值')
    expect(await toCheckStep(page)).toBe(true)
    await stepShot(3, '核对')
    const row = page.locator('li', { hasText: name })
    await row.getByRole('button', { name: '新建', exact: true }).click()
    await toPreviewStep(page)
    await stepShot(4, '落位')
    await importButton(page).click()
    await expect(page.getByText(/新建 1 个点位/)).toBeVisible({ timeout: 15_000 })
    await stepShot(5, '完成')
  })

  test('C07 类型撤销归位：删中间类型后撤销，顺序与删除前逐项一致', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    await page.getByRole('button', { name: '管理点位类型' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const nameInputs = dialog.locator('li input[aria-label="类型名称"]')
    await expect(nameInputs.first()).toBeVisible()
    const readOrder = () =>
      nameInputs.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))
    const before = await readOrder()
    expect(before.length).toBeGreaterThanOrEqual(4)
    const victim = before[Math.floor(before.length / 2)] as string
    const target =
      before.find((n) => n !== victim && n === '景点') ??
      (before.find((n) => n !== victim) as string)
    const row = dialog.locator(`li:has(input[value="${victim}"])`)
    await row.getByRole('button', { name: `「${victim}」更多操作` }).click()
    await page.getByRole('menuitem', { name: '删除并转到' }).hover()
    await page.getByRole('menuitem', { name: target, exact: true }).click()
    await expect(page.getByText(new RegExp(`个点位会转到「${target}」`))).toBeVisible()
    await page.getByRole('button', { name: '删除', exact: true }).click()
    // 弹窗内撤销行出现，删后顺序 = 删除前去掉 victim
    await expect(dialog.getByText(`已删除「${victim}」`, { exact: true })).toBeVisible({
      timeout: 10_000,
    })
    await expect.poll(readOrder, { timeout: 10_000 }).toEqual(before.filter((n) => n !== victim))
    await dialog.getByRole('button', { name: '撤销', exact: true }).click()
    // C07：撤销后回到原位置，不是追加到末尾
    await expect.poll(readOrder, { timeout: 15_000 }).toEqual(before)
  })

  test('C09 焦点直达撤销：删后焦点自动落到撤销按钮，Enter 撤销且弹窗保持打开', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await openProject(page, 1440, 900)
    const spaceId = await firstSpaceId(page, projectId)
    const t = tag()
    const typeName = `键盘类${t}`
    const tc = await page.request.post('/v1/poi-types', {
      headers: idem(),
      data: { projectId, name: { zh: typeName } },
    })
    expect(tc.ok(), `建类型失败：${tc.status()} ${await tc.text()}`).toBe(true)
    const typeId = ((await tc.json()) as { id: string }).id
    await createPoiRaw(page, spaceId, `键盘点位${t}`, { x: 260, y: 260 }, { typeId })

    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    await page.getByRole('button', { name: '管理点位类型' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const row = dialog.locator(`li:has(input[value="${typeName}"])`)
    await expect(row).toHaveCount(1)
    await row.getByRole('button', { name: `「${typeName}」更多操作` }).click()
    await page.getByRole('menuitem', { name: '删除并转到' }).hover()
    await page.getByRole('menuitem', { name: '景点', exact: true }).click()
    await expect(page.getByText(/个点位会转到「景点」/)).toBeVisible()
    await page.getByRole('button', { name: '删除', exact: true }).click()
    await expect(dialog.getByText(`已删除「${typeName}」`, { exact: true })).toBeVisible({
      timeout: 10_000,
    })
    // 第四轮：撤销行出现时焦点自动直达弹窗内的「撤销」按钮（零次 Tab）
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const el = document.activeElement as HTMLElement | null
            if (el?.tagName !== 'BUTTON') return false
            if (!el.closest('[role="dialog"]')) return false
            return (el.textContent ?? '').trim() === '撤销'
          }),
        { timeout: 10_000 },
      )
      .toBe(true)
    await page.keyboard.press('Enter')
    await expect(dialog.locator(`input[value="${typeName}"]`)).toBeVisible({ timeout: 15_000 })
    await expect(dialog).toBeVisible()
    // 撤销后焦点留在弹窗内（触发按钮或弹窗标题），不丢到 body
    const focusInside = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      return !!el && el !== document.body && !!el.closest('[role="dialog"]')
    })
    expect(focusInside, '撤销后焦点丢出弹窗').toBe(true)
  })
})

// ───────────────────────── 第四轮返工（C06 三处同源） ─────────────────────────

test.describe('第四轮返工 @rework', () => {
  /** 歧义行（同名近名多候选）选「新建」：预览五格、按钮、落位列表、完成页四处同数 */
  async function ambiguousCreateFlow(page: Page, width: number, height: number, shotTag: string) {
    test.setTimeout(180_000)
    await ensureShots3()
    const projectId = await openProject(page, width, height)
    const spaceId = await firstSpaceId(page, projectId)
    await ensureAmbiguousPair(page, projectId, spaceId)
    const before = (await listPois(page, projectId)).filter((p) => p.name.zh === '同心亭').length
    await uploadCsv(
      page,
      projectId,
      [
        ['名称', '简介'],
        ['同心亭', body('同心亭')],
      ],
      'rework-r4-c06.csv',
    )
    expect(await toCheckStep(page)).toBe(true)
    const row = page.locator('li', { hasText: '同心亭' }).first()
    await row.getByRole('button', { name: '新建', exact: true }).click()
    await toPreviewStep(page)
    // 预览五格：新增 1 条、冲突待选 0、未匹配待定 0（不再是旧口径的新增 0）
    // Figure 是「标签+数值」的小块，按整块文本锚定
    await expect(
      page
        .locator('div')
        .filter({ hasText: /^新增\s*1$/ })
        .first(),
    ).toBeVisible()
    await expect(
      page
        .locator('div')
        .filter({ hasText: /^冲突待选\s*0$/ })
        .first(),
    ).toBeVisible()
    await expect(
      page
        .locator('div')
        .filter({ hasText: /^未匹配待定\s*0$/ })
        .first(),
    ).toBeVisible()
    // 按钮：新建 1 个点位、新增 1 条（与五格、完成页同源）
    await expect(importButton(page)).toHaveText(/新建 1 个点位，新增 1 条/)
    // R15：预览步底部按钮行在 390 下不许横向溢出（修复前实测溢出 37px）
    if (width <= 400) {
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(scrollWidth, `390 下预览步横向溢出：scrollWidth=${scrollWidth}`).toBeLessThanOrEqual(
        390,
      )
    }
    // 落位列表同口径：歧义新建行在待落位列表里
    await expect(page.getByText('同心亭', { exact: false }).first()).toBeVisible()
    await page.screenshot({ path: `${SHOTS3}/r4-c06-preview-${shotTag}.png`, fullPage: true })
    await importButton(page).click()
    await expect(page.getByText(/导入完成|已导入/)).toBeVisible({ timeout: 20_000 })
    const doneText = (await page.textContent('body')) ?? ''
    expect(doneText, '完成页新建数与按钮不一致').toContain('新建 1 个点位')
    expect(doneText).toContain('已导入 1 条')
    await page.screenshot({ path: `${SHOTS3}/r4-c06-done-${shotTag}.png`, fullPage: true })
    const after = (await listPois(page, projectId)).filter((p) => p.name.zh === '同心亭').length
    expect(after).toBe(before + 1)
  }

  test('C06 近名冲突行选新建：预览/按钮/落位/完成页同数（1440）', async ({ page }) => {
    await ambiguousCreateFlow(page, 1440, 900, '1440')
  })

  test('C06 近名冲突行选新建：预览/按钮/落位/完成页同数（390）', async ({ page }) => {
    await ambiguousCreateFlow(page, 390, 844, '390')
  })
})
