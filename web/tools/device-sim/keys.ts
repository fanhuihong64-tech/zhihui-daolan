/** 生成一对设备令牌密钥：api 用私钥签发，网关用公钥验签。输出可直接 source 的环境变量。 */
import { generateKeyPairSync } from 'node:crypto'

const kid = process.argv[2] ?? 'k1'
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
const raw = (publicKey.export({ format: 'jwk' }) as { x: string }).x
console.log(`DEVICE_TOKEN_KID=${kid}`)
console.log(`DEVICE_TOKEN_PRIVATE_KEY=${Buffer.from(pem).toString('base64')}`)
console.log(`GATEWAY_TOKEN_PUBLIC_KEYS=${kid}:${raw}`)
