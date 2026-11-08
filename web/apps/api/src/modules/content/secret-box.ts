/**
 * 租户密钥的加解密（AES-256-GCM，密文格式 v1.<iv>.<tag>.<data>，均为 base64url）。
 * 语音提供方（Azure 密钥）与语音翻译提供方共用这一套：同一个部署密钥派生、同一种密文格式，存 tenant_secrets；
 * 接口永不返回明文，只显示末 4 位。
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

export class SecretBox {
  readonly #key: Buffer

  constructor(secret: string) {
    this.#key = createHash('sha256').update(`zhijing:tenant-secrets:${secret}`).digest()
  }

  seal(plain: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv)
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${data.toString('base64url')}`
  }

  open(text: string) {
    const [v, iv, tag, data] = text.split('.')
    if (v !== 'v1' || !iv || !tag || !data) throw new Error('密钥格式不对')
    const decipher = createDecipheriv('aes-256-gcm', this.#key, Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8')
  }
}

/** 界面上显示的末 4 位 */
export const last4 = (plain: string) => plain.slice(-4)
