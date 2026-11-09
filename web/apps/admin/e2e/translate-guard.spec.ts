import { expect, type Page, test } from '@playwright/test'

/**
 * 浏览器「翻译此页」不让后台崩溃（@translate-guard）。
 * 云后台出现过：用户的 Chrome 开着网页翻译，翻译把文字节点换成 <font>，React 更新页面时 removeChild 抛错，
 * 各页落到「这一页出错了」，侧栏「知识库」也被译成「库知识」。
 * 这里在页面载入前装上与 Chrome 翻译同样的改写（把每个文字节点换成 <font><font>原文</font></font>），
 * 再逐个打开项目工作区的侧栏页，任何一页出现错误兜底页或页面异常都算失败。
 * 需要真实 API 与数据库（同 @shell）；账号来自 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

const PAGES = [
  '/projects',
  '/',
  '/space',
  '/content',
  '/knowledge',
  '/translate/phrases',
  '/devices',
  '/assist',
  '/customize',
  '/release',
  '/insight',
  '/settings',
]

/** 模拟 Chrome 网页翻译：持续把新出现的文字节点换成两层 <font>。 */
function simulateTranslate() {
  const skip = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'FONT', 'TITLE'])
  const wrap = (t: Text) => {
    const parent = t.parentNode
    if (!parent || skip.has((parent as Element).nodeName) || !t.data.trim()) return
    const outer = document.createElement('font')
    const inner = document.createElement('font')
    inner.textContent = t.data
    outer.appendChild(inner)
    parent.replaceChild(outer, t)
  }
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) return wrap(n as Text)
    for (const c of Array.from(n.childNodes)) walk(c)
  }
  const start = () => {
    walk(document.body)
    new MutationObserver((ms) => {
      for (const m of ms) for (const n of Array.from(m.addedNodes)) walk(n)
    }).observe(document.body, { childList: true, subtree: true })
  }
  if (document.body) start()
  else document.addEventListener('DOMContentLoaded', start)
}

async function signIn(page: Page) {
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
}

test.describe('浏览器翻译 @translate-guard', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test('后台声明不翻译', async ({ page }) => {
    await page.goto('/login')
    await expect(page.locator('html')).toHaveAttribute('translate', 'no')
    await expect(page.locator('meta[name="google"]')).toHaveAttribute('content', 'notranslate')
  })

  test('页面被翻译改写后，侧栏各页仍不出错', async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    await page.addInitScript(simulateTranslate)
    await signIn(page)
    for (const path of PAGES) {
      await page.goto(path)
      await expect(page.getByTestId('zj-shell')).toBeVisible()
      // 等查询结果替换掉加载占位，React 会删掉旧文字节点（页面有实时长连接，不能等 networkidle）
      await page.waitForTimeout(1500)
      await expect(page.getByText('这一页出错了'), `${path} 落到错误兜底页`).toHaveCount(0)
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
      // 再走一次侧栏内跳转（不整页刷新），覆盖切页时卸载旧页面
      await page.getByTestId('zj-shell').locator('nav a').first().click()
      await page.waitForTimeout(300)
      await expect(page.getByText('这一页出错了'), `${path} 切页后落到错误兜底页`).toHaveCount(0)
    }
    expect(errors, errors.join('\n')).toEqual([])
  })
})
