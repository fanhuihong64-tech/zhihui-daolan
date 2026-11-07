import { type ContrastCheck, contrastChecks } from './contrast.ts'
import { cssVarName, HEADER } from './emit-css.ts'
import { nest } from './emit-ts.ts'
import { bezier, cssColor, cssShadow, type Model, THEMES } from './model.ts'

const mapValues = <T, U>(obj: Record<string, T>, fn: (v: T, k: string) => U) =>
  Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fn(v, k)]))

/** 给非 JS 消费方（渲染层、设计工具、外部脚本）的完整解析结果，三层都在。 */
export function emitJson(model: Model): string {
  const { $description: _, ...source } = model.source
  const doc = {
    $comment: HEADER,
    primitive: source.primitive,
    semantic: {
      color: Object.fromEntries(
        THEMES.map((t) => [
          t,
          nest(
            mapValues(model.color[t], (v, k) => ({
              value: cssColor(v),
              ref: model.colorRefs[t][k],
              cssVar: cssVarName.color(k),
            })),
          ),
        ]),
      ),
      shadow: Object.fromEntries(THEMES.map((t) => [t, mapValues(model.shadow[t], cssShadow)])),
      radius: model.radius,
      focus: model.focus,
      typography: model.typography,
    },
    component: nest(
      Object.fromEntries(
        model.component.map((c) => [
          c.key,
          {
            ref: `semantic.${c.ref}`,
            cssVar: cssVarName.component(c.key),
            value:
              c.kind === 'radius'
                ? c.value
                : Object.fromEntries(
                    THEMES.map((t) => [
                      t,
                      c.kind === 'color' ? cssColor(c.value[t]) : cssShadow(c.value[t]),
                    ]),
                  ),
          },
        ]),
      ),
    ),
    motion: { ...model.motion, easingCss: mapValues(model.motion.easing, bezier) },
  }
  return `${JSON.stringify(doc, null, 2)}\n`
}

const fmt = (c: ContrastCheck) => c.ratio.toFixed(2)

/** 对比度报告：每次 pnpm gen 重新生成，色值一改就能在 diff 里看到影响。 */
export function emitContrastReport(model: Model): string {
  const checks = contrastChecks(model)
  const failed = checks.filter((c) => c.ratio < c.min)
  const lines = [
    '# 对比度报告',
    '',
    `> ${HEADER}。门槛：文字 ≥4.5:1（WCAG AA 正文），焦点环 ≥3:1（WCAG 1.4.11）。`,
    '> 半透明底（如 accent.subtle）先叠在 surface.card 上再计算。',
    '',
    failed.length === 0
      ? `全部 ${checks.length} 项达标。`
      : `**${failed.length} / ${checks.length} 项未达标**：${failed.map((c) => `${c.theme} ${c.fg} on ${c.bg}`).join('；')}`,
    '',
  ]
  for (const theme of THEMES) {
    lines.push(
      `## ${theme === 'light' ? '浅色' : '深色'}`,
      '',
      '| 前景 | 背景 | 对比度 | 门槛 | 用途 |',
      '| --- | --- | --- | --- | --- |',
    )
    for (const c of checks.filter((x) => x.theme === theme)) {
      const bg = c.over ? `${c.bg}（叠在 ${c.over}）` : c.bg
      const ok = c.ratio >= c.min ? '' : ' ✗'
      lines.push(`| ${c.fg} | ${bg} | ${fmt(c)}${ok} | ${c.min} | ${c.note} |`)
    }
    lines.push('')
  }
  return lines.join('\n')
}
