/**
 * 路由分包预热（返工二 P2-2 起，返工三 Q2-1 扩）：在等会话结论/登录返回的
 * 往返里，先把外壳与目标页的分包并行下起来，只发起不等待，下没下完不影响
 * 任何结论；失败静默——正式导航时会再加载，发版后旧分包 404 有
 * stale-build 的整页刷新兜底。
 * 本模块只持有加载函数登记表，不静态引入任何页面/外壳代码，登录页也能
 * 安全地 import 它而不把外壳拖进登录分包（Q2-2 在登录页调用）。
 */

/** 各页面的分包加载函数（router.tsx 的 page() 登记），键是路由模板。 */
export const pageLoaders = new Map<string, () => Promise<unknown>>()

const warm = (load: (() => Promise<unknown>) | undefined) => {
  if (load) void load().catch(() => {})
}

/**
 * 按路由模板匹配实际路径：模板 '/devices/$deviceId' 命中 '/devices/<id>'。
 * 旧实现拿 location.pathname 直接查表，带参数的地址永远查不到、等于没预热。
 */
function matchLoader(pathname: string): (() => Promise<unknown>) | undefined {
  const direct = pageLoaders.get(pathname)
  if (direct) return direct
  const parts = pathname.split('/')
  for (const [template, load] of pageLoaders) {
    if (!template.includes('$')) continue
    const segs = template.split('/')
    if (segs.length !== parts.length) continue
    if (segs.every((seg, i) => seg.startsWith('$') || seg === parts[i])) return load
  }
  return undefined
}

/**
 * 预热根布局分包（R2 返工四）：providers 是根路由的懒组件，它的静态依赖
 * （provider-base、tokens 等几个小包）是任何页面渲染的前提。旧时序里这一
 * 批要等 appRoute.beforeLoad 的会话检查回来才开始下载（实测约 1.44s 才
 * 发起），成了登录页新的关键路径——字体与登录分包提前之后，瓶颈挪到了
 * 这里。现在随两个预热入口一起、与会话检查并行发起。
 */
export function warmProvidersChunk(): void {
  warm(() => import('../providers.tsx'))
}

/**
 * 预热一次导航需要的分包：会话门外壳（session-gate）、应用外壳
 * （app-shell）与目标页。Q2-1 起 app-shell 与 session-gate 同波发起：
 * 旧实现只热 session-gate，它执行时才 import app-shell，第二波分包要
 * 等第一波下完才开始请求（实测 app-shell 一批晚到约 1.4s 才发起），
 * 业务接口跟着晚发。
 */
export function warmRouteChunks(pathname: string): void {
  warmProvidersChunk()
  warm(() => import('../shell/session-gate.tsx'))
  warm(() => import('../shell/app-shell.tsx'))
  warm(matchLoader(pathname))
}

/**
 * 预热登录页分包（Q2-3）：没有登录痕迹时大概率要去登录页，让它与会话
 * 检查并行下载，不要等未登录结论回来（实测约 1s）才开始下登录分包。
 * 登录分包本就不大，且已登录只是痕迹丢失时白下一次，不影响正确性。
 * R2 返工四起同时预热根布局（providers）：登录页同样挂在根路由下渲染，
 * 它那一批不回来，登录分包下完也画不出来。
 */
export function warmLoginChunk(): void {
  warmProvidersChunk()
  warm(() => import('./login-route.tsx'))
}
