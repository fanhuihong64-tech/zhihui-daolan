/**
 * AI 底层框架接口（只读）。框架默认关闭，这里只报告开关与已注册提供者数量；
 * 不调用任何模型、不返回密钥或厂商地址。以后接入模型时在同一契约下加调用接口。
 */
import { aiStatusSchema } from '../ai/index.js'
import { API_PREFIX } from '../conventions/index.js'
import { base } from './base.js'

const tags = ['ai']

export const ai = {
  status: base
    .meta({ permission: 'identity.organization.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/ai/status`,
      summary: 'AI 框架状态',
      description:
        '只读：系统总开关、本单位开关与已注册提供者数量。默认关闭；关闭时不报错，状态为未启用。' +
        '不调用任何模型，也不返回密钥或厂商地址。',
      tags,
    })
    .output(aiStatusSchema),
}
