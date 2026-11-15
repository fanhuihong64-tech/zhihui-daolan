import { expect, type Page, test } from '@playwright/test'

/**
 * 实时翻译冒烟（@voice-translate）：常用短语页加载 → 导入预置 → 编辑一条 → 试听入口可见；
 * 语音翻译设置在「实时翻译 → 常用短语」页内，没有提供方时翻译自动走常用短语库。
 *
 * 短语文字用平台预置（通用问答，不含任何景区的位置、时间、价格）；编辑只在预置文字后追加中性的「（测试）」再改回，
 * 可重复执行。项目由 CI 导入的端到端测试数据集提供。没有语音提供方时试听按钮存在但不可点（并说明原因），
 * 这里只检查入口可见，不依赖真实音频。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

const idem = () => ({ 'idempotency-key': crypto.randomUUID() })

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
  // 启用中英日韩（简体中文为默认语种），与 @content 冒烟一致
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
  return projectId
}

test.describe('实时翻译 @voice-translate', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('常用短语：加载 → 导入预置 → 编辑一条 → 试听入口', async ({ page }) => {
    test.setTimeout(90_000)
    const projectId = await setup(page)

    await page.goto(`/translate/phrases?p=${projectId}`)
    await expect(page.getByRole('heading', { level: 1, name: '常用短语' })).toBeVisible()
    // 导航里有「实时翻译」，且是当前模块
    await expect(
      page.getByRole('navigation', { name: '主导航' }).getByText('实时翻译'),
    ).toBeVisible()

    // 导入预置：空库时在空状态里，已有短语时在概况里；都导入过时按钮不出现。先等数据到
    await expect(
      page.getByRole('region', { name: '短语概况' }).or(page.getByText('还没有常用短语')),
    ).toBeVisible({ timeout: 15_000 })
    const importButton = page.getByRole('button', { name: /导入预置（\d+ 条）/ }).first()
    if (await importButton.isVisible().catch(() => false)) {
      await importButton.click()
      await expect(page.getByText(/已导入 \d+ 条预置短语|预置短语都已导入过/)).toBeVisible()
    }
    const toilet = page.locator('[data-testid="phrase-row"][data-intent="toilet"]')
    await expect(toilet).toBeVisible({ timeout: 15_000 })
    await expect(toilet.getByText('Where is the restroom?')).toBeVisible()
    await expect(page.getByRole('navigation', { name: '短语分类' }).getByText('设施')).toBeVisible()

    // 试听入口：每个语种一个按钮（有音频时可点，没有时不可点并说明）
    await expect(toilet.getByRole('button', { name: /英文/ })).toBeVisible()

    // 编辑一条：英文后追加「（测试）」→ 保存 → 列表更新 → 改回
    await toilet.getByRole('button', { name: /^编辑「/ }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet).toBeVisible()
    const en = sheet.getByRole('region', { name: '英文' }).getByRole('textbox')
    const original = await en.inputValue()
    await en.fill(`${original}（测试）`)
    await expect(sheet.getByText('保存后音频过期')).toBeVisible()
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await expect(sheet.getByText(/^已保存/)).toBeVisible()
    await expect(toilet.getByText(`${original}（测试）`)).toBeVisible()

    await en.fill(original)
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await expect(toilet.getByText(original, { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
  })

  test('语音翻译设置：在实时翻译模块里；没有提供方时翻译自动走常用短语库、不报错', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const projectId = await setup(page)

    // 设置在侧栏「实时翻译 → 常用短语」页内的「语音翻译设置」区块，不在讲解语音页
    await page.goto(`/translate/phrases?p=${projectId}`)
    const card = page.getByRole('region', { name: '语音翻译设置' })
    await expect(card).toBeVisible({ timeout: 15_000 })
    await expect(card.getByText('未配置 · 用常用短语库')).toBeVisible()
    await expect(card.getByText('兜底')).toBeVisible()
    await expect(
      card.getByText('当前部署没有可选的识别与翻译提供方', { exact: false }),
    ).toBeVisible()
    // 界面只写 Edge 朗读，不出现付费云端品牌名
    await expect(page.getByText(/Azure/)).toHaveCount(0)

    await page.goto(`/content?p=${projectId}&tab=voice`)
    await expect(page.getByRole('complementary', { name: 'Edge 朗读' })).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.getByRole('region', { name: /语音翻译/ })).toHaveCount(0)

    const status = await (await page.request.get('/v1/speech-translate/status')).json()
    expect(status).toMatchObject({ ready: false, tier: 'phrasebook', providers: [] })

    // 指定意图与相近说法都给出短语库的译文（上一条用例已导入预置）
    const byIntent = await page.request.post(`/v1/projects/${projectId}/speech-translate/turns`, {
      headers: idem(),
      data: { from: 'zh-Hans', to: 'en', intent: 'toilet', speak: false },
    })
    expect(byIntent.ok(), await byIntent.text()).toBe(true)
    expect(await byIntent.json()).toMatchObject({
      tier: 'phrasebook',
      outcome: 'matched',
      translation: { lang: 'en' },
      phrase: { intent: 'toilet' },
    })
    const near = await page.request.post(`/v1/projects/${projectId}/speech-translate/turns`, {
      headers: idem(),
      data: { from: 'zh-Hans', to: 'ja', text: '洗手间在哪' },
    })
    expect(near.ok(), await near.text()).toBe(true)
    expect(await near.json()).toMatchObject({
      tier: 'phrasebook',
      outcome: 'matched',
      reason: 'unconfigured',
      phrase: { intent: 'toilet' },
    })
  })
})
