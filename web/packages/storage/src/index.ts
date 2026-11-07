import { fileURLToPath } from 'node:url'
import { FsObjectStorage } from './fs.ts'
import { S3ObjectStorage } from './s3.ts'
import type { ObjectStorage } from './types.ts'

export * from './fs.ts'
export * from './memory.ts'
export * from './s3.ts'
export * from './sigv4.ts'
export * from './types.ts'

/** 文件系统驱动的默认目录：web/.data/objects（已被 .gitignore 忽略） */
export const DEFAULT_STORAGE_DIR = fileURLToPath(
  new URL('../../../.data/objects/', import.meta.url),
)

/**
 * 按环境变量建存储：
 * - STORAGE_DRIVER=fs（默认）：STORAGE_DIR 指定目录，默认 web/.data/objects
 * - STORAGE_DRIVER=s3：S3_ENDPOINT、S3_BUCKET、S3_REGION、S3_ACCESS_KEY、S3_SECRET_KEY
 */
export function createObjectStorage(env: NodeJS.ProcessEnv = process.env): ObjectStorage {
  const driver = env.STORAGE_DRIVER || 'fs'
  if (driver === 'fs') return new FsObjectStorage(env.STORAGE_DIR || DEFAULT_STORAGE_DIR)
  if (driver === 's3') {
    const missing = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY'].filter(
      (name) => !env[name],
    )
    if (missing.length) throw new Error(`STORAGE_DRIVER=s3 需要配置 ${missing.join('、')}`)
    return new S3ObjectStorage({
      endpoint: env.S3_ENDPOINT as string,
      bucket: env.S3_BUCKET as string,
      region: env.S3_REGION || 'us-east-1',
      accessKeyId: env.S3_ACCESS_KEY as string,
      secretAccessKey: env.S3_SECRET_KEY as string,
    })
  }
  throw new Error(`未知的 STORAGE_DRIVER：${driver}（可用 fs、s3）`)
}
