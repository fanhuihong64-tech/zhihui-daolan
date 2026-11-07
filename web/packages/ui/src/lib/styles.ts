/**
 * 跨组件复用的类名片段。只引用 token 类名与 --zj-* 变量，样式守门脚本（pnpm lint:styles）会拦下任意值。
 */

/**
 * 键盘焦点环：墨色 2px，外扩 2px；鼠标点击不显示。
 * 注意 outline-hidden 会把 --tw-outline-style 置为 none，所以焦点态要显式写 outline-solid。
 */
export const focusRing =
  'outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus-ring'

/** 容器内的焦点环（表格行、列表项）：内收，免得被滚动容器裁掉 */
export const focusRingInset =
  'outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-focus-ring'

/** 浮层面：卡片底 + 细线 + 浮层阴影（深色无阴影）。zj-pop 是 styles.css 里的进出场 */
export const floatingSurface =
  'zj-pop bg-(--zj-popover-bg) border border-(--zj-popover-border) shadow-(--zj-popover-shadow) text-text-primary'

/** 菜单类面板（Menu、ContextMenu、Select、Combobox）：圆角 12，内边距 4，项圆角 8（嵌套圆角 12 − 4） */
export const menuPanel = `${floatingSurface} rounded-card p-1 min-w-(--zj-layout-menu) z-(--zj-z-dropdown)`

/** 菜单项：32 高，悬停/键盘高亮用悬停面，禁用降透明度 */
export const menuItem =
  'relative flex h-(--zj-control-sm) w-full cursor-default select-none items-center gap-2 rounded-control px-2 text-body text-text-primary outline-hidden transition-colors data-[highlighted]:bg-surface-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:shrink-0 [&_svg]:text-text-muted data-[danger]:text-status-danger data-[danger]:[&_svg]:text-status-danger'

/** 表单控件外观（Input、Textarea、Select 触发器、Combobox） */
export const controlSurface =
  'bg-(--zj-input-bg) text-(--zj-input-fg) border border-(--zj-input-border) rounded-(--zj-input-radius) transition-colors hover:border-line-strong aria-[invalid=true]:border-status-danger disabled:cursor-not-allowed disabled:opacity-50 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50'

/**
 * 文字链接：石青（--zj-link-*），悬停加深并出下划线，按压不缩放；焦点环同 focusRing。
 * 只用于正文里的跳转，按钮式操作仍用 Button。
 */
export const textLink =
  'rounded-tag text-(--zj-link-fg) underline-offset-4 transition-colors hover:text-(--zj-link-hover-fg) hover:underline outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus-ring'

/** 图标统一 16px、描边 1.5（lucide） */
export const icon = { size: 16, strokeWidth: 1.5 } as const
/** 稍大的图标 18px（空状态、手机导航） */
export const iconLg = { size: 18, strokeWidth: 1.5 } as const
