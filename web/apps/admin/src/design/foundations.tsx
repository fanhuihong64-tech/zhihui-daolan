import { ease, transition } from '@zhijing/motion'
import { color, motion as motionTokens, radius, space, typography } from '@zhijing/tokens'
import { Button, cx, useReduceMotion } from '@zhijing/ui'
import { Play, RotateCcw } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import { useResolvedTheme } from '../settings.ts'
import { Meta, Section, Specimen } from './section.tsx'

/* ---------- 色板 ---------- */

const COLOR_GROUPS: { title: string; keys: readonly string[] }[] = [
  {
    title: '面',
    keys: [
      'surface.sidebar',
      'surface.page',
      'surface.card',
      'surface.raised',
      'surface.hover',
      'surface.inverse',
    ],
  },
  {
    title: '文字与线',
    keys: [
      'text.primary',
      'text.secondary',
      'text.muted',
      'line.hairline',
      'line.strong',
      'focus.ring',
    ],
  },
  { title: '朱砂', keys: ['accent.primary', 'accent.fill', 'accent.subtle'] },
  {
    title: '状态',
    keys: ['status.success', 'status.warning', 'status.danger', 'status.info', 'status.dangerFill'],
  },
]

const NOTES: Record<string, string> = {
  'surface.sidebar': '侧栏',
  'surface.page': '页面',
  'surface.card': '卡片',
  'surface.raised': '抬起、输入框',
  'surface.hover': '悬停叠加',
  'surface.inverse': '主按钮',
  'text.primary': '主文字',
  'text.secondary': '次文字',
  'text.muted': '说明、元信息',
  'line.hairline': '细线',
  'line.strong': '控件描边',
  'focus.ring': '焦点环',
  'accent.primary': '选中指示、关键数字',
  'accent.fill': '发布按钮',
  'accent.subtle': '选中底',
  'status.success': '在线、成功（石绿）',
  'status.warning': '告警、待发布（藤黄）',
  'status.danger': '故障、错误（胭脂）',
  'status.info': '信息提示（石青）',
  'status.dangerFill': '危险按钮',
}

const cssVarOf = (key: string) =>
  `var(--zj-${key.replace('.', '-').replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)})`

function tokenValue(theme: 'light' | 'dark' | 'sepia', key: string): string {
  const [group, name] = key.split('.') as [string, string]
  // 色板页只展示共享 token 包的浅/深色值；护眼的色值在本机 token 层，取浅色那组做参照
  const set = theme === 'sepia' ? color.light : color[theme]
  const g = (set as unknown as Record<string, Record<string, string>>)[group]
  return g?.[name] ?? ''
}

function Palette() {
  const theme = useResolvedTheme()
  return (
    <div className="grid gap-4 tablet:grid-cols-2">
      {COLOR_GROUPS.map((group) => (
        <Specimen key={group.title} label={group.title}>
          <ul className="flex flex-col gap-3">
            {group.keys.map((key) => (
              <li key={key} className="flex items-center gap-3">
                <span
                  aria-hidden
                  className="size-8 shrink-0 rounded-control border border-line-hairline"
                  style={{ background: cssVarOf(key) }}
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body text-text-primary">{NOTES[key]}</span>
                  <Meta>{key}</Meta>
                </span>
                <Meta className="shrink-0">{tokenValue(theme, key)}</Meta>
              </li>
            ))}
          </ul>
        </Specimen>
      ))}
    </div>
  )
}

/* ---------- 字号 ---------- */

const TYPE_ROLES = [
  ['hero', '知径导览', '大数字、空状态标题'],
  ['display', '示例景区', '页面标题'],
  ['headline', '设备在线率 96.4%', '区块标题'],
  ['title', '点位属性', '面板、对话框标题'],
  ['bodyLarge', '游客在屏幕上看到的点位名称', '强调正文'],
  ['body', '终端会在下次同步时取到新内容，通常在一分钟内', '正文（默认）'],
  ['small', '最后在线 3 分钟前 · 内容版本 v12', '次要信息'],
  ['caption', '设备码 7KQM-4HXP', '标注、计数'],
] as const

const typeClass: Record<string, string> = {
  hero: 'text-hero',
  display: 'text-display',
  headline: 'text-headline',
  title: 'text-title',
  bodyLarge: 'text-body-large',
  body: 'text-body',
  small: 'text-small',
  caption: 'text-caption',
}

function Typography() {
  return (
    <Specimen>
      <ul className="flex flex-col divide-y divide-line-hairline">
        {TYPE_ROLES.map(([role, sample, note]) => {
          const t = typography[role]
          return (
            <li
              key={role}
              className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 desktop:flex-row desktop:items-baseline desktop:gap-6"
            >
              <span className="flex w-full shrink-0 items-baseline gap-2 desktop:w-(--zj-layout-menu)">
                <span className="text-small text-text-secondary">{note}</span>
                <Meta>
                  {t.fontSize}/{t.lineHeight}
                </Meta>
              </span>
              <span className={cx('min-w-0 text-text-primary', typeClass[role])}>{sample}</span>
            </li>
          )
        })}
      </ul>
      <p className="text-small text-text-muted">
        字重只有 400 与 500；层级靠字号与颜色，不靠加粗。数字一律等宽对齐。
      </p>
    </Specimen>
  )
}

/* ---------- 间距、圆角、阴影 ---------- */

const spaceClass: Record<string, string> = {
  '1': 'w-1',
  '2': 'w-2',
  '3': 'w-3',
  '4': 'w-4',
  '6': 'w-6',
  '8': 'w-8',
  '12': 'w-12',
  '16': 'w-16',
  '24': 'w-24',
}

function Spacing() {
  return (
    <Specimen label="8pt 栅格">
      <ul className="flex flex-col gap-2">
        {Object.entries(spaceClass).map(([k, cls]) => (
          <li key={k} className="flex items-center gap-3">
            <Meta className="w-12 shrink-0 text-right">{space[k as keyof typeof space]}px</Meta>
            <span aria-hidden className={cx('h-3 rounded-tag bg-text-muted', cls)} />
            <Meta>space-{k}</Meta>
          </li>
        ))}
      </ul>
    </Specimen>
  )
}

const RADII = [
  ['tag', 'rounded-tag', '标签、键帽'],
  ['control', 'rounded-control', '按钮、输入框'],
  ['card', 'rounded-card', '卡片、菜单'],
  ['panel', 'rounded-panel', '弹窗、抽屉'],
] as const

function RadiusAndShadow() {
  return (
    <div className="grid gap-4 tablet:grid-cols-2">
      <Specimen label="圆角：嵌套圆角 = 外圆角 − 内边距">
        <ul className="grid grid-cols-2 gap-4">
          {RADII.map(([k, cls, note]) => (
            <li key={k} className="flex flex-col gap-2">
              <span
                aria-hidden
                className={cx('h-16 border border-line-strong bg-surface-raised', cls)}
              />
              <span className="text-small text-text-primary">{note}</span>
              <Meta>
                radius.{k} · {radius[k]}px
              </Meta>
            </li>
          ))}
        </ul>
      </Specimen>
      <Specimen label="阴影：浅色两档，深色不用阴影，靠面的明度差与细线">
        <div className="grid grid-cols-2 gap-4">
          <div className="flex h-24 flex-col justify-end rounded-card border border-line-hairline bg-surface-card p-3 shadow-sm">
            <span className="text-small text-text-primary">卡片</span>
            <Meta>shadow.sm</Meta>
          </div>
          <div className="flex h-24 flex-col justify-end rounded-panel border border-line-hairline bg-surface-card p-3 shadow-lg">
            <span className="text-small text-text-primary">浮层</span>
            <Meta>shadow.lg</Meta>
          </div>
        </div>
      </Specimen>
    </div>
  )
}

/* ---------- 动效 ---------- */

/** 把 cubic-bezier 画成曲线：x 为时间、y 为进度 */
function curvePath(w: number, h: number): string {
  const [x1, y1, x2, y2] = ease
  const px = (x: number) => (x * w).toFixed(1)
  const py = (y: number) => (h - y * h).toFixed(1)
  return `M0 ${h} C${px(x1)} ${py(y1)} ${px(x2)} ${py(y2)} ${w} 0`
}

const DURATIONS = [
  ['press', '按压'],
  ['hover', '悬停'],
  ['menu', '菜单、浮层'],
  ['enter', '进场、布局变化'],
] as const

function MotionCurve() {
  const reduce = useReduceMotion()
  const [played, setPlayed] = useState(false)
  const W = 240
  const H = 120
  return (
    <div className="grid gap-4 desktop:grid-cols-3">
      <Specimen label="全局一条曲线" className="desktop:col-span-2">
        <div className="flex flex-col gap-6 tablet:flex-row tablet:items-end">
          <svg
            viewBox={`-8 -8 ${W + 16} ${H + 16}`}
            role="img"
            aria-label="缓动曲线 cubic-bezier(0.22, 1, 0.36, 1)"
            className="h-24 w-full max-w-(--zj-layout-tooltip) shrink-0 overflow-visible"
          >
            <path d={`M0 ${H} H${W} M0 ${H} V0`} className="stroke-line-strong" fill="none" />
            <path
              d={`M0 ${H} L${W} 0`}
              className="stroke-line-hairline"
              fill="none"
              strokeDasharray="4 4"
            />
            <path
              d={curvePath(W, H)}
              fill="none"
              strokeWidth={2}
              className="stroke-accent-primary"
              strokeLinecap="round"
            />
          </svg>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <Meta>cubic-bezier({ease.join(', ')})</Meta>
            <p className="text-balance text-small text-text-secondary">
              快速起步、平稳落定，没有回弹。减弱动效时位移与缩放归零，只剩淡入淡出。
            </p>
            <div className="relative h-8 rounded-control bg-surface-raised">
              {/* 内轨宽 = 轨道 − 两侧留白 − 圆点；圆点所在层平移自身宽度的 100% 正好到头 */}
              <span aria-hidden className="absolute inset-y-0 left-2 right-6">
                <motion.span
                  className="absolute inset-0 flex items-center"
                  animate={{ x: played ? '100%' : '0%' }}
                  transition={reduce ? { duration: 0 } : transition.enter}
                >
                  <span className="size-4 rounded-round bg-surface-inverse" />
                </motion.span>
              </span>
            </div>
            <div>
              <Button
                size="sm"
                variant="secondary"
                leading={
                  played ? (
                    <RotateCcw size={16} strokeWidth={1.5} aria-hidden />
                  ) : (
                    <Play size={16} strokeWidth={1.5} aria-hidden />
                  )
                }
                onClick={() => setPlayed((v) => !v)}
              >
                {played ? '复位' : '播放 320ms'}
              </Button>
            </div>
          </div>
        </div>
      </Specimen>
      <Specimen label="时长">
        <ul className="flex flex-col gap-3">
          {DURATIONS.map(([k, note]) => (
            <li key={k} className="flex items-baseline justify-between gap-3">
              <span className="text-body text-text-primary">{note}</span>
              <Meta>{motionTokens.duration[k]}ms</Meta>
            </li>
          ))}
          <li className="flex items-baseline justify-between gap-3 border-t border-line-hairline pt-3">
            <span className="text-body text-text-primary">弹簧（拖拽、面板）</span>
            <Meta>
              {motionTokens.spring.stiffness}/{motionTokens.spring.damping}
            </Meta>
          </li>
        </ul>
      </Specimen>
    </div>
  )
}

export function Foundations() {
  return (
    <>
      <Section
        id="color"
        title="色板"
        description="暖灰阶像宣纸与墨；朱砂只用于发布、当前选中与关键数字。"
      >
        <Palette />
      </Section>
      <Section
        id="type"
        title="字号"
        description="Geist 写西文，思源黑体子集写中文；时间、计数、版本、设备码用 Geist Mono 等宽。"
      >
        <Typography />
      </Section>
      <Section id="space" title="间距、圆角与阴影">
        <div className="grid gap-4 desktop:grid-cols-3">
          <Spacing />
          <div className="desktop:col-span-2">
            <RadiusAndShadow />
          </div>
        </div>
      </Section>
      <Section
        id="motion"
        title="动效"
        description="一条曲线贯穿全局，弹簧只给需要手感的拖拽与面板。"
      >
        <MotionCurve />
      </Section>
    </>
  )
}
