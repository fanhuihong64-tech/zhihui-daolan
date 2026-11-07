import { fileURLToPath } from 'node:url'

/** 生成物统一落在 packages/sdk 下，随代码一起提交，CI 用 git diff 检查漂移。 */
export const SDK_DIR = fileURLToPath(new URL('../../../packages/sdk/', import.meta.url))
export const OPENAPI_FILE = `${SDK_DIR}openapi.json`
export const JSON_SCHEMA_DIR = `${SDK_DIR}json-schema/`

/** 仓库根目录（Go、Kotlin 生成物分别落在 web/apps/gateway 与 android/ 下） */
export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
