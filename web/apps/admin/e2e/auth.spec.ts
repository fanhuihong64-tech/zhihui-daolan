import { expect, test } from '@playwright/test'

/**
 * 登录流程冒烟（@auth）：需要 API 与数据库（CI 的 e2e 任务会起 PostgreSQL、执行 db:setup 建种子账号、启动 API）。
 * 账号密码来自环境变量 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD，不写在代码里。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

test.describe('登录流程 @auth', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test('未登录被带到登录页；错误密码有提示；登录后回到原页面；登出后回到登录页', async ({
    page,
  }) => {
    await page.goto('/_preview/settings/members')
    await expect(page).toHaveURL(/\/login\?next=/)
    await expect(page.getByRole('heading', { level: 1, name: '登录知径后台' })).toBeVisible()

    await page.getByLabel('手机号或邮箱').fill(identifier as string)
    await page.getByLabel('密码').fill('Wrong-password-1')
    await page.getByRole('button', { name: '登录' }).click()
    await expect(page.getByRole('alert')).toContainText('账号或密码不正确')

    await page.getByLabel('密码').fill(password as string)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(page).toHaveURL(/\/_preview\/settings\/members$/)
    await expect(page.getByRole('heading', { level: 1, name: '成员' })).toBeVisible()
    await expect(page.getByText(identifier as string)).toBeVisible()

    await page.getByRole('button', { name: /^账户菜单/ }).click()
    await page.getByRole('menuitem', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login/)
    await page.goto('/_preview/settings/audit')
    await expect(page).toHaveURL(/\/login\?next=/)
  })
})
