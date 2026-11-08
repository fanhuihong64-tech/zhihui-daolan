import { type APIRequestContext, expect, type Page, test } from '@playwright/test'

/**
 * 内容冒烟（@content）：启用中英日韩四种语言 → 上传一张中英日韩宽表（csv）→ 对列页认出四种语言 → 看差异 →
 * 导入 → 内容表里有日语、韩语 → 撤销这次导入 → 内容回到导入前；语音面板未配置时说明开通步骤、生成按钮不可用。
 *
 * 点位名用韶山旅游区底图上印着的地名（只当名字，不带坐标含义）；各语种的介绍一律是中性的「测试文本」，
 * 不是景点的真实介绍。点位由本测试经接口建在 CI 导入的测试项目里，可重复执行。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

// 韶山旅游区底图上印着的地名（中文名 / 英文名），只作点位名
const PLACES = [
  { zh: '毛泽东广场', en: 'Mao Zedong Square', pixel: { x: 200, y: 200 } },
  { zh: '南岸私塾', en: "Nan'an Private School", pixel: { x: 400, y: 260 } },
  { zh: '韶峰寺', en: 'Shaofeng Temple', pixel: { x: 600, y: 320 } },
] as const

// 测试文本：中性句子，四种语言各一句，不描述任何真实景点
const TEXTS = {
  zh: (i: number) => `测试文本：这是第 ${i} 个点位的简介，用于检查导入流程。`,
  en: (i: number) =>
    `Test text: this is the summary of stop number ${i}, used to check the import.`,
  ja: (i: number) => `テスト用の文章です。${i} 番目の地点の紹介で、取り込みの確認に使います。`,
  ko: (i: number) => `테스트용 문장입니다. ${i}번째 지점의 소개이며 가져오기 확인에 사용합니다.`,
}

function csvCell(v: string) {
  return /[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v
}

function introCsv() {
  const rows = [
    ['名称', '简介', '英文名称', '介绍(EN)', '日文简介', '简介-韩'],
    ...PLACES.map((p, i) => [
      p.zh,
      TEXTS.zh(i + 1),
      p.en,
      TEXTS.en(i + 1),
      TEXTS.ja(i + 1),
      TEXTS.ko(i + 1),
    ]),
  ]
  return Buffer.from(`${rows.map((r) => r.map(csvCell).join(',')).join('\n')}\n`, 'utf8')
}

const idem = () => ({ 'idempotency-key': crypto.randomUUID() })

type Matrix = {
  rows: {
    poiId: string
    name: string
    cells: Record<string, { text: { summary?: string | null } | null } | undefined>
  }[]
}

async function matrix(request: APIRequestContext, projectId: string): Promise<Matrix> {
  const r = await request.get(`/v1/projects/${projectId}/content`)
  expect(r.ok(), `读内容表失败：${r.status()}`).toBe(true)
  return r.json()
}

/** 只看本测试三个点位的日语 / 韩语格子 */
async function importedCells(request: APIRequestContext, projectId: string) {
  const m = await matrix(request, projectId)
  const names = PLACES.map((p) => p.zh) as readonly string[]
  return m.rows
    .filter((r) => names.includes(r.name))
    .flatMap((r) => [r.cells.ja, r.cells.ko])
    .filter((c) => c?.text?.summary).length
}

async function setup(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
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

  // 启用中英日韩（简体中文为默认语种）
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
  expect(langs.ok(), `启用语种失败：${langs.status()} ${await langs.text()}`).toBe(true)

  // 点位：已有同名的就复用（可重复执行）
  const spaces = (await (await page.request.get(`/v1/spaces?projectId=${projectId}`)).json())
    .items as { id: string }[]
  const spaceId = spaces[0]?.id as string
  const existing = (
    await (await page.request.get(`/v1/pois?projectId=${projectId}&limit=100`)).json()
  ).items as { name: { zh?: string } }[]
  for (const p of PLACES) {
    if (existing.some((e) => e.name.zh === p.zh)) continue
    const c = await page.request.post('/v1/pois', {
      headers: idem(),
      data: { spaceId, name: { zh: p.zh }, pixel: p.pixel },
    })
    expect(c.ok(), `建点位失败：${c.status()} ${await c.text()}`).toBe(true)
  }
  return projectId
}

test.describe('内容 @content', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('导入中英日韩介绍表 → 对列 → 差异 → 导入 → 撤销', async ({ page }) => {
    test.setTimeout(120_000)
    const projectId = await setup(page)
    const before = await importedCells(page.request, projectId)

    await page.goto(`/content?p=${projectId}&tab=import`)
    await expect(page.getByRole('heading', { level: 1, name: '内容' })).toBeVisible()
    await page.locator('input[type="file"]').setInputFiles({
      name: '介绍表-测试文本.csv',
      mimeType: 'text/csv',
      buffer: introCsv(),
    })

    // 对列：宽表，认出四种语言；日文、韩文列按内容判成日文、韩文
    const mapping = page.getByRole('table', { name: '列映射' })
    await expect(mapping).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/识别到 4 种语言/)).toBeVisible()
    await expect(mapping.getByRole('row', { name: /日文简介/ })).toContainText('日文')
    await expect(mapping.getByRole('row', { name: /简介-韩/ })).toContainText('韩文')

    // 有要人决定的先过核对页，再看差异
    const next = page.getByRole('button', { name: /^(核对 \d+ 处|看差异)$/ })
    if (/核对/.test((await next.textContent()) ?? '')) {
      await next.click()
      await expect(page.getByText('只列出需要你决定的；其余已自动处理')).toBeVisible()
    }
    await page.getByRole('button', { name: '看差异', exact: true }).click()

    const diff = page.getByRole('list', { name: '差异' })
    await expect(diff).toBeVisible()
    await expect(diff).toContainText(TEXTS.ja(1))
    await expect(diff).toContainText(TEXTS.ko(3))

    await page.getByRole('button', { name: /^导入：新增 \d+ 条/ }).click()
    await expect(page.getByText(/^已导入 \d+ 条/)).toBeVisible({ timeout: 15_000 })
    expect(await importedCells(page.request, projectId)).toBe(before + PLACES.length * 2)

    await page.getByRole('button', { name: '撤销这次导入' }).click()
    await expect(page.getByText(/^已撤销：/).first()).toBeVisible({ timeout: 15_000 })
    // 撤销后回到内容表，导入的日语、韩语都不在了
    await expect(page.getByRole('table', { name: '多语言内容表' })).toBeVisible()
    expect(await importedCells(page.request, projectId)).toBe(before)
  })

  test('语音面板未配置：给出开通步骤，生成按钮不可用', async ({ page }) => {
    const projectId = await setup(page)
    const status = await (await page.request.get('/v1/voice/status')).json()
    test.skip(
      JSON.stringify(status).includes('"configured":true'),
      '这个库已配置语音提供方，未配置态无从检查',
    )
    await page.goto(`/content?p=${projectId}`)
    // 演示租户开通了语音功能包：分区里有「讲解语音」
    await page.getByRole('tab', { name: '讲解语音' }).click()
    const provider = page.getByRole('complementary', { name: '语音提供方' })
    await expect(provider).toBeVisible()
    await expect(provider.getByText('未配置', { exact: true })).toBeVisible()
    await expect(provider.getByText(/定价层选免费 F0/)).toBeVisible()
    await expect(page.getByText('配置语音提供方后可用')).toBeVisible()
    await expect(page.getByRole('button', { name: /生成.*讲解音频/ })).toBeDisabled()
  })
})
