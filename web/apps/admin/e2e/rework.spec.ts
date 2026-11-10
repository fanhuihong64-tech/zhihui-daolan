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
    const dupRow = page.locator('li', { hasText: '与第 2 行重名' })
    await expect(dupRow.getByText(/与第 2 行重名：同一点位、同一语种在表里出现多次/)).toBeVisible()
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
    await expect(page.getByText(new RegExp(`已删除「${typeName}」`))).toBeVisible({
      timeout: 10_000,
    })
    await expect(dialog.locator(`input[value="${typeName}"]`)).toHaveCount(0)
    // B08：toast 上的撤销必须真生效（旧实现读到旧快照，点了没反应）。
    // 注意：类型弹窗开着时通知区被标 aria-hidden，getByRole 找不到里面的按钮，按文本定位。
    await page.locator('section[aria-label="通知"] button', { hasText: '撤销' }).click()
    await expect(page.getByText(new RegExp(`已撤销，点位已转回「${typeName}」`))).toBeVisible({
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
