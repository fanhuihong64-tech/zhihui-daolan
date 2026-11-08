/**
 * 发版后旧标签页的自愈。
 *
 * 每个页面单独成包，文件名带内容哈希。发新版后服务器上只有新文件名，还开着的旧标签页切到没加载过的页面时，
 * 按旧文件名去要页面包就会失败：浏览器报"动态导入失败"（服务器 404 时）或"不是合法的 JavaScript MIME 类型"
 * （服务器把缺的文件回退成 index.html 时）。这类错误重新载入页面就好，所以认出来后自动刷新一次；
 * 刚刷新过又出现就不再刷（避免服务器真缺文件时无限刷新），交给错误页让人手动刷新。
 */

const STALE_PATTERNS = [
  // Chrome / Edge
  /Failed to fetch dynamically imported module/i,
  // Firefox
  /error loading dynamically imported module/i,
  // Safari
  /Importing a module script failed/i,
  // 服务器把缺的 .js 回退成了 index.html
  /is not a valid JavaScript MIME type/i,
  // Vite 预加载页面包的样式失败
  /Unable to preload CSS/i,
]

/** 是否"页面包载入失败"（多半是发了新版本，旧标签页要的文件已不存在） */
export function isStaleBuildError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message: unknown }).message)
        : String(error ?? '')
  return STALE_PATTERNS.some((p) => p.test(message))
}

export const STALE_RELOAD_KEY = 'zj:stale-build-reload'
/** 这段时间内刷新过一次就不再自动刷新 */
export const STALE_RELOAD_COOLDOWN_MS = 30_000

type Store = Pick<Storage, 'getItem' | 'setItem'>

/**
 * 为载入新版本刷新页面。返回 true 表示已发起刷新；false 表示刚刷新过（或没有 sessionStorage），
 * 这次不刷，由界面提示手动刷新。
 */
export function reloadForNewBuild(
  store: Store | undefined = safeSessionStorage(),
  now: number = Date.now(),
  reload: () => void = () => window.location.reload(),
): boolean {
  if (!store) return false
  const last = Number(store.getItem(STALE_RELOAD_KEY) ?? 0)
  if (Number.isFinite(last) && now - last >= 0 && now - last < STALE_RELOAD_COOLDOWN_MS)
    return false
  try {
    store.setItem(STALE_RELOAD_KEY, String(now))
  } catch {
    return false
  }
  reload()
  return true
}

function safeSessionStorage(): Store | undefined {
  try {
    return typeof sessionStorage === 'undefined' ? undefined : sessionStorage
  } catch {
    return undefined
  }
}

/**
 * Vite 预加载页面包（及其样式、共享包）失败时会派发 vite:preloadError。在这里就刷新，
 * 不等页面渲染出错误页；不拦截事件，刷新被冷却挡住时错误照常抛给路由的错误页。
 */
export function installStaleBuildReload() {
  window.addEventListener('vite:preloadError', () => {
    reloadForNewBuild()
  })
}
