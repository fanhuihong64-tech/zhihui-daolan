import { Logo, LogoMark } from '@zhijing/icons'
import { Button, cx, EmptyState, focusRing, Tooltip, useBreakpoint } from '@zhijing/ui'
import {
  ChartLine,
  Cpu,
  Ellipsis,
  FileText,
  FolderKanban,
  LayoutDashboard,
  Map as MapIcon,
  MonitorPlay,
  Plus,
  Send,
  Wrench,
} from 'lucide-react'
import { useState } from 'react'
import { Section } from './section.tsx'

/** 总纲第 3 节：左侧 9 个一级模块 */
const MODULES = [
  { id: 'home', label: '工作台', icon: LayoutDashboard },
  { id: 'project', label: '项目', icon: FolderKanban },
  { id: 'space', label: '空间', icon: MapIcon },
  { id: 'content', label: '内容', icon: FileText },
  { id: 'experience', label: '体验', icon: MonitorPlay },
  { id: 'device', label: '设备', icon: Cpu },
  { id: 'release', label: '发布', icon: Send },
  { id: 'ops', label: '运维', icon: Wrench },
  { id: 'insight', label: '洞察', icon: ChartLine },
] as const

/** 手机底部：5 个常用入口 + 更多 */
const MOBILE = ['home', 'project', 'content', 'device', 'ops'] as const

type ModuleId = (typeof MODULES)[number]['id']

function NavItem({
  m,
  selected,
  onSelect,
  compact,
}: {
  m: (typeof MODULES)[number]
  selected: boolean
  onSelect: () => void
  compact: boolean
}) {
  const Icon = m.icon
  const button = (
    <button
      type="button"
      aria-current={selected ? 'page' : undefined}
      aria-label={compact ? m.label : undefined}
      onClick={onSelect}
      className={cx(
        focusRing,
        'relative flex items-center gap-3 rounded-control text-body transition-colors',
        compact ? 'size-(--zj-control-md) justify-center' : 'h-(--zj-control-sm) w-full px-3',
        selected
          ? 'bg-(--zj-nav-item-selected-bg) text-(--zj-nav-item-selected-fg)'
          : 'text-(--zj-nav-item-fg) hover:bg-surface-hover hover:text-text-primary',
      )}
    >
      {selected && (
        <span
          aria-hidden
          className="absolute inset-y-2 left-0 border-l-2 border-(--zj-nav-item-selected-indicator)"
        />
      )}
      <Icon size={compact ? 18 : 16} strokeWidth={1.5} aria-hidden />
      {!compact && m.label}
    </button>
  )
  return compact ? (
    <Tooltip content={m.label} side="right">
      {button}
    </Tooltip>
  ) : (
    button
  )
}

/**
 * 响应式布局示意（真实外壳在 D8）：PC 侧栏 240 · 平板图标栏 64 · 手机底部导航。
 * 跟随真实视口断点切换，所以在三种宽度的截图里各是一种形态。
 */
export function ShellDemo() {
  const bp = useBreakpoint()
  const [current, setCurrent] = useState<ModuleId>('device')
  const currentLabel = MODULES.find((m) => m.id === current)?.label ?? ''
  return (
    <Section
      id="layout"
      title="响应式布局"
      description="同一套后台：PC 完整侧栏，平板收成图标栏，手机换成底部导航。真实外壳在下一阶段接入。"
    >
      <div
        data-breakpoint={bp}
        className="flex h-(--zj-layout-sheet) overflow-hidden rounded-card border border-line-hairline bg-surface-page shadow-sm"
      >
        {bp !== 'mobile' && (
          <nav
            aria-label="主导航（示意）"
            className={cx(
              'flex shrink-0 flex-col gap-1 border-r border-line-hairline bg-(--zj-nav-bg) p-2',
              bp === 'desktop' ? 'w-(--zj-layout-sidebar)' : 'w-(--zj-layout-rail) items-center',
            )}
          >
            <p
              className={cx(
                'flex h-(--zj-control-md) items-center',
                bp === 'desktop' ? 'px-3' : 'justify-center',
              )}
            >
              {bp === 'desktop' ? (
                <Logo variant="inline" title="知径" className="h-6 w-auto" />
              ) : (
                <LogoMark title="知径" className="size-6" />
              )}
            </p>
            <div className="mt-2 flex flex-col gap-1">
              {MODULES.map((m) => (
                <NavItem
                  key={m.id}
                  m={m}
                  selected={m.id === current}
                  compact={bp === 'tablet'}
                  onSelect={() => setCurrent(m.id)}
                />
              ))}
            </div>
          </nav>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-(--zj-layout-topbar) shrink-0 items-center justify-between gap-3 border-b border-line-hairline px-4">
            <p className="truncate text-body font-medium text-text-primary">
              示例交通枢纽 <span className="text-text-muted">/ {currentLabel}</span>
            </p>
            <Button
              size="sm"
              variant="accent"
              leading={<Send size={16} strokeWidth={1.5} aria-hidden />}
            >
              发布（3）
            </Button>
          </header>
          <div className="min-h-0 flex-1 overflow-auto p-4">
            <EmptyState
              title={`${currentLabel}模块在后续里程碑接入`}
              description="这里只演示导航切换、主题与发布入口。"
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  leading={<Plus size={16} strokeWidth={1.5} aria-hidden />}
                >
                  新建
                </Button>
              }
            />
          </div>
          {bp === 'mobile' && (
            <nav
              aria-label="主导航（示意）"
              className="grid h-(--zj-layout-bottom-nav) shrink-0 grid-cols-6 border-t border-line-hairline bg-(--zj-nav-bg)"
            >
              {MOBILE.map((id) => {
                const m = MODULES.find((x) => x.id === id)
                if (!m) return null
                const Icon = m.icon
                const selected = id === current
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={selected ? 'page' : undefined}
                    onClick={() => setCurrent(id)}
                    className={cx(
                      focusRing,
                      'flex flex-col items-center justify-center gap-1 text-caption transition-colors',
                      selected ? 'text-accent-primary' : 'text-text-muted hover:text-text-primary',
                    )}
                  >
                    <Icon size={18} strokeWidth={1.5} aria-hidden />
                    {m.label}
                  </button>
                )
              })}
              <button
                type="button"
                className={cx(
                  focusRing,
                  'flex flex-col items-center justify-center gap-1 text-caption text-text-muted transition-colors hover:text-text-primary',
                )}
              >
                <Ellipsis size={18} strokeWidth={1.5} aria-hidden />
                更多
              </button>
            </nav>
          )}
        </div>
      </div>
    </Section>
  )
}
