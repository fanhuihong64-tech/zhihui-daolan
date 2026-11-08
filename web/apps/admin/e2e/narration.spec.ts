import { expect, type Page, test } from '@playwright/test'

/**
 * 介绍与讲解冒烟（@narration）：点位面板按语种编辑与生成讲解音频、内容表单元格跳到点位编辑、讲解语音批量页。
 *
 * 点位名是中性的示例名；各语种文字一律是中性的「测试文本」，不描述任何真实景点。
 * 音频：本地接了 Edge 朗读边车就是真实合成（中英日韩各一条，时长写进测试注记）；CI 没有边车时用测试音调（非生产）。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

const SPOT = { zh: '示例讲解点', pixel: { x: 320, y: 240 } }
const SPARSE = { zh: '示例缺译点', pixel: { x: 480, y: 300 } }
const TEXTS: Record<string, { title: string; summary: string; body: string }> = {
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
    summary: 'テスト用の文章です。みじかい文章です。',
    body: 'テスト用の文章です。これは地点の文章で、よみあげのテストにつかいます。',
  },
  ko: {
    title: '샘플 지점',
    summary: '테스트용 문장입니다. 짧은 소개입니다.',
    body: '테스트용 문장입니다. 한국어 낭독을 확인하기 위한 짧은 글이며 실제 내용은 없습니다.',
  },
}
const LANG_NAMES = { 'zh-Hans': '简体中文', en: '英文', ja: '日文', ko: '韩文' } as const

const idem = () => ({ 'idempotency-key': crypto.randomUUID() })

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
  const spaces = (await (await page.request.get(`/v1/spaces?projectId=${projectId}`)).json())
    .items as { id: string; basemap: unknown }[]
  const spaceId = (spaces.find((s) => s.basemap) ?? spaces[0])?.id as string
  const existing = (
    await (await page.request.get(`/v1/pois?projectId=${projectId}&limit=100`)).json()
  ).items as { id: string; spaceId: string; name: { zh?: string } }[]
  const ids: Record<string, string> = {}
  for (const p of [SPOT, SPARSE]) {
    const found = existing.find((e) => e.name.zh === p.zh)
    if (found) {
      ids[p.zh] = found.id
      continue
    }
    const c = await page.request.post('/v1/pois', {
      headers: idem(),
      data: { spaceId, name: { zh: p.zh }, pixel: p.pixel },
    })
    expect(c.ok(), `建点位失败：${c.status()} ${await c.text()}`).toBe(true)
    ids[p.zh] = (await c.json()).id
  }
  // 讲解点四种语言齐全；缺译点只有中文
  for (const [lang, t] of Object.entries(TEXTS)) {
    const w = await page.request.put(`/v1/pois/${ids[SPOT.zh]}/texts/${lang}`, {
      headers: idem(),
      data: t,
    })
    expect(w.ok(), `写 ${lang} 失败：${w.status()} ${await w.text()}`).toBe(true)
  }
  await page.request.put(`/v1/pois/${ids[SPARSE.zh]}/texts/zh-Hans`, {
    headers: idem(),
    data: { title: SPARSE.zh, body: '测试文本：只有中文的点位。' },
  })
  const spot = existing.find((e) => e.id === ids[SPOT.zh])
  return {
    projectId,
    spotId: ids[SPOT.zh] as string,
    sparseId: ids[SPARSE.zh] as string,
    spaceId: spot?.spaceId ?? spaceId,
  }
}

const row = (page: Page, lang: keyof typeof LANG_NAMES) =>
  page
    .getByRole('region', { name: '介绍与讲解' })
    .getByRole('listitem', { name: new RegExp(`^${LANG_NAMES[lang]}`) })

test.describe('介绍与讲解 @narration', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('点位面板：四种语言已审 → 一键生成中英日韩音频（有时长）→ 改讲解稿提示可更新 → 更新', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const { projectId, spotId } = await setup(page)
    await page.goto(`/space?p=${projectId}&poi=${spotId}&panel=narration`)
    const panel = page.getByRole('region', { name: '介绍与讲解' })
    await expect(panel).toBeVisible({ timeout: 20_000 })
    for (const lang of ['zh-Hans', 'en', 'ja', 'ko'] as const)
      await expect(row(page, lang).getByText('已审', { exact: true })).toBeVisible()

    const all = panel.getByRole('button', { name: '为本点位生成全部语种音频' })
    await expect(all).toBeEnabled({ timeout: 15_000 })
    // 缺的和过期的才生成；都已是最新时提示「音频都是最新的」
    await all.click()
    const durations: Record<string, string> = {}
    for (const lang of ['zh-Hans', 'en', 'ja', 'ko'] as const) {
      const r = row(page, lang)
      await expect(
        r.getByRole('button', { name: new RegExp(`试听${LANG_NAMES[lang]}讲解`) }),
      ).toBeEnabled({
        timeout: 120_000,
      })
      const d = r.getByText(/^(\d+ 秒|\d+ 分 \d+ 秒)$/)
      await expect(d).toBeVisible({ timeout: 120_000 })
      durations[lang] = (await d.textContent()) ?? ''
    }
    test.info().annotations.push({ type: '讲解音频时长', description: JSON.stringify(durations) })
    console.log('讲解音频时长', durations)

    // 英文改讲解稿：音频提示「文字已改，可更新」，点「更新」后恢复
    await row(page, 'en')
      .getByRole('button', { name: /正文与讲解稿/ })
      .click()
    const sheet = page.getByRole('dialog', { name: SPOT.zh })
    await expect(sheet).toBeVisible()
    await sheet
      .getByLabel('讲解稿')
      .fill(`Test text: a changed narration script, run ${Date.now() % 1000}.`)
    await sheet.getByRole('button', { name: '保存英文' }).click()
    await expect(page.getByText('已保存英文').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(row(page, 'en').getByText('文字已改，可更新')).toBeVisible({ timeout: 15_000 })
    await row(page, 'en').getByRole('button', { name: '更新' }).click()
    await expect(row(page, 'en').getByText('文字已改，可更新')).toHaveCount(0, { timeout: 120_000 })
    await expect(row(page, 'en').getByText(/^(\d+ 秒|\d+ 分 \d+ 秒)$/)).toBeVisible({
      timeout: 120_000,
    })
  })

  test('缺译：显示「缺 · 点击填写」，就地填写保存即已审', async ({ page }) => {
    const { projectId, sparseId } = await setup(page)
    const before = await (await page.request.get(`/v1/pois/${sparseId}/content`)).json()
    test.skip(Boolean(before.row.cells.ko?.text), '缺译点的韩文已在之前的运行里填过')
    await page.goto(`/space?p=${projectId}&poi=${sparseId}&panel=narration`)
    const ko = row(page, 'ko')
    await ko.getByRole('button', { name: /缺 · 点击填写韩文介绍/ }).click()
    await ko.getByLabel('韩文标题').fill('샘플 지점 둘')
    await ko.getByLabel('韩文简介').fill('테스트용 문장입니다.')
    await ko.getByLabel('韩文标题').focus()
    await expect(ko.getByText('已保存')).toBeVisible({ timeout: 15_000 })
    await expect(ko.getByText('已审', { exact: true })).toBeVisible()
  })

  test('多语言内容表：点单元格跳到该点位该语种的编辑', async ({ page }) => {
    const { projectId } = await setup(page)
    await page.goto(`/content?p=${projectId}`)
    await page.getByRole('button', { name: `${SPOT.zh} 日文` }).click()
    await expect(page).toHaveURL(/\/space\?.*panel=narration/)
    await expect(page).toHaveURL(/lang=ja/)
    const sheet = page.getByRole('dialog', { name: SPOT.zh })
    await expect(sheet).toBeVisible({ timeout: 20_000 })
    await expect(sheet.getByRole('tab', { name: '日文', selected: true })).toBeVisible()
    await expect(sheet.getByLabel('标题')).toHaveValue(TEXTS.ja?.title as string)
  })

  for (const width of [375, 1440]) {
    test(`讲解语音批量页 ${width}：流程、Edge 状态、范围与各语种进度，不出现其他提供方`, async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const { projectId } = await setup(page, width)
      await page.goto(`/content?p=${projectId}&tab=voice`)
      await expect(page.getByRole('list', { name: '讲解语音流程' })).toBeVisible()
      const edge = page.getByRole('complementary', { name: 'Edge 朗读' })
      await expect(edge.getByText('可用', { exact: true })).toBeVisible({ timeout: 15_000 })
      await page.getByRole('radio', { name: /全部重新生成/ }).click()
      const go = page.getByRole('button', { name: /^生成 \d+ 条讲解音频$/ })
      await expect(go).toBeEnabled({ timeout: 15_000 })
      if (width === 1440) {
        await go.click()
        const progress = page.getByRole('region', { name: '生成进度' })
        await expect(progress).toBeVisible()
        await expect(progress.getByText('日文')).toBeVisible()
        // 离开再回来：进度接着显示
        await page.goto(`/content?p=${projectId}`)
        await page.goto(`/content?p=${projectId}&tab=voice`)
        await expect(page.getByRole('region', { name: '生成进度' })).toBeVisible({
          timeout: 15_000,
        })
        await expect(page.getByText('上次生成')).toBeVisible({ timeout: 120_000 })
      }
      await expect(page.getByText(/Azure/)).toHaveCount(0)
    })
  }
})
