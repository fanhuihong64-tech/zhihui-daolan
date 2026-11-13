// Q1 换人登录缓存串扰复现/验证（返工三）：
// 甲管理员登录进概览 → 服务端会话失效（直接 fetch 登出模拟）→ 点侧栏「概览」
// 被路由门在页面内带到登录页（window.__noReload 仍为 1 证明没整页刷新）→
// 同一标签页改用乙管理员登录，同时用 page.route 把 /v1/projects、/v1/devices
// 等数据接口延迟 4 秒；断言延迟期间页面上找不到甲的项目名（乙的请求还没回来，
// 若找得到，只可能来自上一个账号残留的查询缓存）。
// 用法：npx tsx tools/perf/cross-account-cache.ts
// 环境：PROBE_ORIGIN（默认 https://127.0.0.1:8443，h2-server 服务 dist 并反代 /v1）、
// DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD（甲，读 web/.env）、
// Q1_USER_B_IDENTIFIER（默认 admin-b@zhijing.local）/ Q1_USER_B_PASSWORD（默认同甲）、
// Q1_PROJECT_A（甲的项目名，默认 端到端测试项目）、Q1_PROJECT_B（乙的项目名，默认 乙客户导览项目）。
import { chromium } from '@playwright/test'

const ORIGIN = process.env.PROBE_ORIGIN ?? 'https://127.0.0.1:8443'
const idA = process.env.DEV_ADMIN_IDENTIFIER ?? ''
const pwA = process.env.DEV_ADMIN_PASSWORD ?? ''
const idB = process.env.Q1_USER_B_IDENTIFIER ?? 'admin-b@zhijing.local'
const pwB = process.env.Q1_USER_B_PASSWORD ?? pwA
const projectA = process.env.Q1_PROJECT_A ?? '端到端测试项目'
const projectB = process.env.Q1_PROJECT_B ?? '乙客户导览项目'
if (!idA || !pwA) throw new Error('缺 DEV_ADMIN_*（从 web/.env 读）')

const browser = await chromium.launch()
const ctx = await browser.newContext({ ignoreHTTPSErrors: true })
const page = await ctx.newPage()

/** 页面当前可见文本（断言的是「用户能看见什么」，必须用 innerText 而非 textContent） */
async function visibleText(): Promise<string> {
  // biome-ignore lint/performance/useDomNodeTextContent: 断言可见文本，隐藏节点不算数
  return page.locator('body').innerText()
}

// 1) 甲登录，进概览
await page.goto(`${ORIGIN}/login?next=/`)
await page.getByLabel(/手机号或邮箱/).fill(idA)
await page.locator('input[type="password"]').fill(pwA)
await page.locator('button[type="submit"]').click()
await page.getByRole('link', { name: '设备' }).first().waitFor({ timeout: 30_000 })
await page
  .waitForFunction((name) => (document.body.textContent ?? '').includes(name), projectA, {
    timeout: 15_000,
  })
  .catch(() => {})
const overviewText = await visibleText()
console.log(`[1] 甲概览可见项目名「${projectA}」: ${overviewText.includes(projectA)}`)

// 停留满 30 秒：让路由门的会话结论（30 秒缓存）过期，下一步导航才会真去问服务端
await page.waitForTimeout(31_000)

// 2) 服务端会话失效（绕开前端自己的登出处理，模拟过期/被踢）+ 埋点验整页刷新
await page.evaluate(async () => {
  ;(window as unknown as { __noReload?: number }).__noReload = 1
  await fetch('/v1/auth/logout', { method: 'POST', credentials: 'include' })
})

// 3) 点侧栏「概览」：路由门发现会话没了，页面内跳登录页
await page.getByRole('link', { name: '概览' }).first().click()
await page.waitForURL(/\/login\?next=/, { timeout: 15_000 })
const noReload = await page.evaluate(
  () => (window as unknown as { __noReload?: number }).__noReload,
)
console.log(`[3] 已到登录页；__noReload=${noReload}（1 = 页面内跳转、缓存仍在内存里）`)

// 4) 乙登录；数据接口延迟 4 秒，延迟窗口里查甲的项目名在不在页面上
let delayMs = 4000
await page.route('**/v1/**', async (route) => {
  try {
    const url = route.request().url()
    if (url.includes('/v1/auth/')) return await route.continue()
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
    return await route.continue()
  } catch {
    // 页面已导航/关闭导致路由失效时静默（断言已经在正文里完成）
  }
})
await page.getByLabel(/手机号或邮箱/).fill(idB)
await page.locator('input[type="password"]').fill(pwB)
await page.locator('button[type="submit"]').click()
await page.waitForTimeout(2000) // 仍在 4 秒延迟窗口内
const duringText = await visibleText()
const leaked = duringText.includes(projectA)
console.log(`[4] 延迟窗口内页面出现甲项目名「${projectA}」: ${leaked}`)
if (leaked) {
  const idx = duringText.indexOf(projectA)
  console.log(
    `    泄漏上下文: …${duringText.slice(Math.max(0, idx - 40), idx + 30).replace(/\n/g, ' ')}…`,
  )
}
delayMs = 0 // 延迟窗口采样完毕，后续请求放行
await page
  .waitForFunction((name) => (document.body.textContent ?? '').includes(name), projectB, {
    timeout: 20_000,
  })
  .catch(() => {})
await page.unroute('**/v1/**')
const afterText = await visibleText()
console.log(
  `[5] 落定后：乙项目名「${projectB}」可见=${afterText.includes(projectB)}，甲项目名可见=${afterText.includes(projectA)}`,
)
await browser.close()
if (leaked) {
  console.log('RESULT: FAIL（换人后看到上一个账号的缓存数据）')
  process.exit(1)
}
console.log('RESULT: PASS（延迟窗口内无上一个账号的数据）')
