import { fileURLToPath } from 'node:url'

const pkg = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url))

/** 唯一源文件 */
export const SOURCE_FILE = pkg('tokens.source.json')
/** web 端生成物（随代码提交，CI 用 git status 检查漂移） */
export const GENERATED_DIR = pkg('generated/')
export const CSS_FILE = pkg('generated/tokens.css')
export const TAILWIND_FILE = pkg('generated/tailwind.css')
export const JSON_FILE = pkg('generated/tokens.json')
export const CONTRAST_FILE = pkg('generated/CONTRAST.md')
export const TS_FILE = pkg('src/generated/tokens.ts')
/** 安卓端生成物：两端唯一的连接是生成物，安卓不依赖 web 的任何其他代码 */
export const KOTLIN_PACKAGE = 'com.zhijing.core.generated'
export const KOTLIN_FILE = pkg(
  `../../../android/core/src/main/kotlin/${KOTLIN_PACKAGE.replaceAll('.', '/')}/ZjTokens.kt`,
)
