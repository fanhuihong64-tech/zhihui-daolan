import { LogoMark } from '@zhijing/icons'

/**
 * 启动骨架（R3 返工四）：React 已挂载、但根布局/页面分包还在路上时，由路由
 * 的 pending 状态渲染，样子与 index.html 的静态骨架（.zj-boot）同一套——
 * 同一个标记、同样一条说明文字、同样两条灰条，尺寸与偏移也对齐（标记
 * 48px、偏移 24px / 桌面 32px）。旧时序里 React 挂载会把静态骨架整段
 * 换掉，而路由还在等会话检查，这段时间 #root 里什么都不渲染，出现约
 * 0.5s 整屏空白；有了 pending 组件，骨架能一直接到登录页/外壳出来。
 * 本组件只引图标包与全局样式类，不引任何懒分包，保证它自己不用等。
 */
export function BootSkeleton() {
  return (
    <div aria-busy className="flex h-dvh flex-col gap-3 p-6 desktop:p-8">
      <LogoMark aria-hidden className="h-12 w-12 shrink-0" />
      <span className="text-body text-text-secondary">知径 Zhijing · 导览系统后台</span>
      <span aria-hidden className="block h-4 w-1/3 rounded-tag bg-surface-raised" />
      <span aria-hidden className="block h-4 w-1/2 rounded-tag bg-surface-raised" />
    </div>
  )
}
