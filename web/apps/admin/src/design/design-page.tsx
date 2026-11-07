import { Link } from '@tanstack/react-router'
import { LogoMark } from '@zhijing/icons'
import {
  buttonClass,
  type Command,
  CommandPalette,
  cx,
  icon,
  Select,
  useCommandPaletteHotkey,
  useToast,
} from '@zhijing/ui'
import { ArrowLeft, Cpu, FolderKanban, MapPin, Monitor, Moon, Plus, Send, Sun } from 'lucide-react'
import { useMemo, useState } from 'react'
import { updateSettings, useSettings } from '../settings.ts'
import { Brand } from './brand.tsx'
import { Components } from './components.tsx'
import { devices } from './data.ts'
import { Foundations } from './foundations.tsx'
import { Segmented } from './segmented.tsx'
import { ShellDemo } from './shell-demo.tsx'

const TOC = [
  ['brand', '品牌'],
  ['color', '色板'],
  ['type', '字号'],
  ['space', '间距与圆角'],
  ['motion', '动效'],
  ['button', '按钮'],
  ['form', '表单'],
  ['toggle', '选择与开关'],
  ['tabs', '标签页'],
  ['overlay', '浮层'],
  ['toast', '通知'],
  ['table', '表格'],
  ['feedback', '状态与反馈'],
  ['palette', '命令面板'],
  ['layout', '响应式布局'],
] as const

/** 组件预览页 /_design：token 与全部组件的各状态，一屏可见；视觉回归截的就是这一页 */
export function DesignPage() {
  const settings = useSettings()
  const { toast } = useToast()
  const [palette, setPalette] = useState(false)
  useCommandPaletteHotkey(() => setPalette((o) => !o))

  const commands = useMemo<Command[]>(
    () => [
      {
        id: 'p-hsr',
        group: '项目',
        label: '示例交通枢纽',
        icon: <FolderKanban {...icon} aria-hidden />,
        meta: '48 台设备',
        onSelect: () => {},
      },
      {
        id: 'p-scenic',
        group: '项目',
        label: '示例景区',
        icon: <FolderKanban {...icon} aria-hidden />,
        keywords: ['sljq'],
        meta: '36 台设备',
        onSelect: () => {},
      },
      {
        id: 'p-museum',
        group: '项目',
        label: '示例展馆',
        icon: <FolderKanban {...icon} aria-hidden />,
        meta: '22 台设备',
        onSelect: () => {},
      },
      ...devices.slice(0, 3).map((d) => ({
        id: d.id,
        group: '设备',
        label: d.spot,
        icon: <Cpu {...icon} aria-hidden />,
        keywords: [d.code],
        meta: d.code,
        onSelect: () => {},
      })),
      {
        id: 'a-new',
        group: '操作',
        label: '新建导览点位',
        icon: <MapPin {...icon} aria-hidden />,
        shortcut: ['N'],
        onSelect: () => toast({ title: '已打开新建点位' }),
      },
      {
        id: 'a-publish',
        group: '操作',
        label: '发布待发布的 3 项改动',
        icon: <Send {...icon} aria-hidden />,
        onSelect: () => toast({ title: '已提交发布', tone: 'success' }),
      },
      {
        id: 's-dark',
        group: '设置',
        label: '切换到深色主题',
        icon: <Moon {...icon} aria-hidden />,
        onSelect: () => updateSettings({ theme: 'dark' }),
      },
      {
        id: 's-light',
        group: '设置',
        label: '切换到浅色主题',
        icon: <Sun {...icon} aria-hidden />,
        onSelect: () => updateSettings({ theme: 'light' }),
      },
      {
        id: 's-plus',
        group: '设置',
        label: '邀请成员',
        icon: <Plus {...icon} aria-hidden />,
        onSelect: () => {},
      },
    ],
    [toast],
  )

  return (
    <div data-testid="zj-design-preview" className="min-h-dvh bg-surface-page">
      <header className="sticky top-0 z-(--zj-z-sticky) border-b border-line-hairline bg-surface-page">
        <div className="mx-auto flex h-(--zj-layout-topbar) max-w-(--zj-layout-content) items-center gap-3 px-4 tablet:px-6">
          <Link
            to="/"
            aria-label="返回首页"
            className={cx(buttonClass('ghost', 'sm'), 'w-(--zj-control-sm) px-0')}
          >
            <ArrowLeft {...icon} aria-hidden />
          </Link>
          <p className="flex min-w-0 items-center gap-2 truncate text-body-large font-medium text-text-primary">
            <LogoMark title={null} className="size-6 shrink-0" />
            知径<span className="text-text-muted"> · 设计系统</span>
          </p>
          <div className="ml-auto flex items-center gap-2">
            <Segmented
              aria-label="主题"
              value={settings.theme}
              onChange={(theme) => updateSettings({ theme })}
              options={[
                { value: 'light', label: '浅色', icon: <Sun {...icon} aria-hidden /> },
                { value: 'dark', label: '深色', icon: <Moon {...icon} aria-hidden /> },
                { value: 'system', label: '跟随系统', icon: <Monitor {...icon} aria-hidden /> },
              ]}
            />
            <div className="hidden w-(--zj-layout-menu) tablet:block">
              <Select
                aria-label="动效"
                size="md"
                value={settings.motion}
                onValueChange={(v) => updateSettings({ motion: v as typeof settings.motion })}
                options={[
                  { value: 'system', label: '动效：跟随系统' },
                  { value: 'reduce', label: '动效：减弱' },
                  { value: 'full', label: '动效：完整' },
                ]}
              />
            </div>
          </div>
        </div>
      </header>
      <div className="mx-auto flex max-w-(--zj-layout-content) gap-8 px-4 py-8 tablet:px-6 desktop:gap-12">
        <nav aria-label="本页目录" className="hidden w-(--zj-layout-menu) shrink-0 desktop:block">
          <ul className="sticky top-24 flex flex-col gap-1">
            {TOC.map(([id, label]) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="flex h-(--zj-control-sm) items-center rounded-control px-3 text-body text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <main className="flex min-w-0 flex-1 flex-col gap-16">
          <div className="flex flex-col gap-2">
            <h1 className="text-display font-regular text-text-primary">墨白设计系统</h1>
            <p className="max-w-(--zj-layout-dialog-wide) text-balance text-body-large text-text-secondary">
              后台、平板与手机共用的一套 token
              与组件。以字体与留白建立层级，框架是墨白灰阶，颜色留给内容。
            </p>
          </div>
          <Brand />
          <Foundations />
          <Components onOpenPalette={() => setPalette(true)} />
          <ShellDemo />
        </main>
      </div>
      <CommandPalette commands={commands} open={palette} onOpenChange={setPalette} />
    </div>
  )
}
