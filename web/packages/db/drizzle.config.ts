import { defineConfig } from 'drizzle-kit'

/**
 * drizzle-kit 只用来从 schema.ts 生成"建表"迁移；RLS、授权、触发器等手写追加在同一文件末尾，
 * 回退脚本手写在 migrations/down/<同名>.sql。生成后必须人工复核。
 */
export default defineConfig({
  dialect: 'postgresql',
  schema: [
    './src/schema.ts',
    './src/schema-release.ts',
    './src/schema-knowledge.ts',
    './src/schema-customize.ts',
    './src/schema-phrasebook.ts',
    './src/schema-platform.ts',
    './src/schema-poi-content.ts',
    './src/schema-poi-media.ts',
    './src/schema-assist.ts',
    './src/schema-insight.ts',
  ],
  out: './migrations',
  strict: true,
  verbose: true,
})
