import type { KeyObject } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { keyIdOf, privateKeyFromSeed, publicKeyBytes } from '@zhijing/pack'

interface SigningConfig {
  env: string
  packageSigningSeed: string | undefined
  packageSigningKeyFile: string | undefined
}

/**
 * 平台内容包签名私钥（docs/内容包格式.md §4、M3 计划 §3.3）：环境变量种子或密钥文件（私有化）。
 * 都没配置时返回 null（发布接口不可用）并告警；开发环境也不生成临时密钥——临时密钥签出的包终端不认，等于假发布。
 */
export async function loadSigningKey(
  config: SigningConfig,
  log: { warn(obj: object, msg?: string): void; info(obj: object, msg?: string): void },
): Promise<KeyObject | null> {
  const raw = config.packageSigningKeyFile
    ? (await readFile(config.packageSigningKeyFile, 'utf8')).trim()
    : config.packageSigningSeed?.trim()
  if (!raw) {
    log.warn(
      {},
      '未配置内容包签名密钥（ZJ_PACKAGE_SIGNING_SEED 或 ZJ_PACKAGE_SIGNING_KEY_FILE），发布接口不可用；开发用 pnpm --filter @zhijing/package-build start keygen 生成',
    )
    return null
  }
  const seed = Buffer.from(raw, 'base64')
  const key = privateKeyFromSeed(seed)
  log.info({ keyId: keyIdOf(publicKeyBytes(key)) }, '内容包签名密钥已加载')
  return key
}
