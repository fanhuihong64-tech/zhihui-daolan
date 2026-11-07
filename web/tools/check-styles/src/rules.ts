/**
 * 样式守门规则。Tailwind 的 `--*: initial` 只能清空默认主题，拦不住任意值（`p-[13px]`、`bg-[#fff]`），
 * 也拦不住 CSS / 内联样式里的裸色值；这些规则把它们变成 CI 失败。
 *
 * 允许：token 类名（`bg-surface-card`、`p-4`）、变量写法（`h-(--zj-control-md)`）、
 * 变体里的方括号（`data-[state=open]:`、`[&_svg]:`，它们是选择器不是值）。
 * 例外：行尾写 `check-styles-ignore` 注释并说明原因。
 */
export interface Violation {
  file: string
  line: number
  column: number
  rule: string
  text: string
  message: string
}

interface Rule {
  id: string
  message: string
  /** 返回本行命中的片段与列号 */
  find(line: string): { index: number; text: string }[]
}

const all = (re: RegExp) => (line: string) =>
  [...line.matchAll(re)].map((m) => ({ index: m.index ?? 0, text: m[0] }))

/** 方括号任意值：`]` 后面紧跟 `:` 的是变体（选择器），其余都是值 */
function arbitraryValues(line: string): { index: number; text: string }[] {
  const out: { index: number; text: string }[] = []
  // 只看可能是类名的片段：前面是空白、引号、反引号或冒号，形如 xxx-[...] 或 [prop:value]
  const re =
    /(?<=^|[\s"'`:{(])(!?-?[a-z][\w-]*-\[(?:[^[\]\s]|\[[^\]\s]*\])+\]|\[[a-z-]+:(?:[^[\]\s]|\[[^\]\s]*\])+\])(?!:)/g
  for (const m of line.matchAll(re)) {
    const text = m[1] ?? m[0]
    const end = (m.index ?? 0) + m[0].length
    if (line[end] === ':') continue
    out.push({ index: m.index ?? 0, text })
  }
  return out
}

/** token 间距阶梯（primitive.space 的 key）：清空默认主题后只有这些数字类会生成 */
const SPACE_KEYS = new Set(['0', '1', '2', '3', '4', '6', '8', '12', '16', '24'])
const SPACING_UTIL =
  /(?<![\w-])-?(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y|w|h|size|min-w|min-h|max-w|max-h|top|right|bottom|left|inset|inset-x|inset-y|translate-x|translate-y|scroll-mt|basis)-(\d+(?:\.\d+)?)(?![\w./-])/g

function offScaleSpacing(line: string): { index: number; text: string }[] {
  return [...line.matchAll(SPACING_UTIL)]
    .filter((m) => !SPACE_KEYS.has(m[1] ?? ''))
    .map((m) => ({ index: m.index ?? 0, text: m[0] }))
}

const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'

export const RULES: Rule[] = [
  {
    id: 'arbitrary-value',
    message: '禁止 Tailwind 任意值：改用 token 类名，或 w-(--zj-layout-*) 这样的变量写法',
    find: arbitraryValues,
  },
  {
    id: 'off-scale-spacing',
    message:
      '间距/尺寸数字不在 token 阶梯（0 1 2 3 4 6 8 12 16 24）上：Tailwind 不会生成这个类，样式静默失效',
    find: offScaleSpacing,
  },
  {
    id: 'raw-color',
    message: '禁止裸色值：颜色只能来自语义 token（bg-surface-card、var(--zj-text-primary)）',
    find: all(
      /(?<![\w&-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color-mix)\(/g,
    ),
  },
  {
    id: 'default-palette',
    message: '禁止 Tailwind 默认调色板与 white/black：用语义 token',
    find: all(
      new RegExp(
        `\\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to|shadow|divide|decoration|accent|caret)-(?:(?:${PALETTE})-\\d{2,3}|white|black)\\b`,
        'g',
      ),
    ),
  },
  {
    id: 'transition-all',
    message:
      '禁止 transition-all：写明属性（transition-colors、transition-transform、transition-opacity）',
    find: all(/\btransition-all\b|transition:\s*all\b|transition-property:\s*all\b/g),
  },
  {
    id: 'hover-scale',
    message: '悬停不缩放：悬停用面明度或颜色变化，按压才缩放 0.97–0.98',
    find: all(/\bhover:-?scale-[\w-]+/g),
  },
  {
    id: 'heavy-weight',
    message: '字重只有 400 / 500（font-regular、font-medium）',
    find: all(/\bfont-(?:semibold|bold|extrabold|black)\b|font-weight:\s*[6-9]00\b/g),
  },
  {
    id: 'shouty-label',
    message: '不用大写宽字距标签：句子大小写、正常字距',
    find: all(/\b(?:uppercase|tracking-(?:wide|wider|widest))\b|text-transform:\s*uppercase/g),
  },
  {
    id: 'looping-motion',
    message: '不用循环动画装饰（pulse、ping、bounce）；加载用 Skeleton 静态底或进度',
    find: all(/\banimate-(?:pulse|ping|bounce)\b/g),
  },
  {
    id: 'gradient',
    message: '不用渐变与发光：靠面的明度差与细线',
    find: all(
      /\bbg-(?:linear|radial|conic|gradient)-[\w-]+|\b(?:linear|radial|conic)-gradient\(|\bdrop-shadow-[\w-]+|\btext-shadow\b|\bbg-clip-text\b/g,
    ),
  },
  {
    id: 'numeric-mono',
    message:
      '时间、计数、版本这类数字用 font-mono tabular-nums（Geist Mono）；只写 tabular-nums 会落在 Geist 上',
    find: (line: string) =>
      /\btabular-nums\b/.test(line) && !/\bfont-mono\b/.test(line)
        ? all(/\btabular-nums\b/g)(line)
        : [],
  },
  {
    id: 'emoji',
    message: '界面不用 emoji 与 ✨：图标用 lucide（16/18px，stroke 1.5）',
    find: all(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2728}]/gu),
  },
]

const IGNORE = 'check-styles-ignore'

export function checkSource(file: string, source: string): Violation[] {
  const out: Violation[] = []
  const lines = source.split('\n')
  lines.forEach((line, i) => {
    if (line.includes(IGNORE)) return
    for (const rule of RULES) {
      for (const hit of rule.find(line)) {
        out.push({
          file,
          line: i + 1,
          column: hit.index + 1,
          rule: rule.id,
          text: hit.text,
          message: rule.message,
        })
      }
    }
  })
  return out
}
