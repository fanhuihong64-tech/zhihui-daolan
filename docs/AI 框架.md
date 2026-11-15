# AI 底层框架

后台的 AI 能力骨架：**默认关闭、不接任何模型、不联网、不花钱**。以后接大脑（文本生成）、向量嵌入、讲解生成（语音合成）时，只需实现一个提供者并注册，不用改调用方。

代码在 `web/packages/ai`（`@zhijing/ai`）。能力分类、提供者摘要与状态 schema 在 `web/packages/contract/src/ai/`，契约单一源仍是 Zod + oRPC。

## 三类能力（都可选）

| 能力 | 接口方法 | 说明 |
|---|---|---|
| 文本生成 | `generateText` | 系统提示 + 用户输入，返回文本 |
| 向量嵌入 | `embed` | 批量文本 → 向量，维度由提供者决定 |
| 语音合成 | `synthesizeSpeech` | 文本 + 音色 → 音频字节 |

提供者至少声明一类能力；**声明了什么就必须实现什么，反过来也一样**，注册表会校验。

## 注册一个提供者

```ts
import { createAiRegistry } from '@zhijing/ai'

const registry = createAiRegistry()

registry.register({
  id: 'my-provider',            // 小写字母开头，2–40 位字母数字与连字符
  label: '我的提供者',           // 界面上的中文名
  capabilities: ['text'],
  async generateText(request, context) {
    // context.signal 会在超时时取消；未配置好就返回 not_enabled，失败返回 error
    return { status: 'ok', value: { text: '…' } }
  },
})
```

生产入口在 `web/apps/api/src/server.ts`：目前 `createAiRegistry()` 不注册任何提供者。接真实模型时只在这里注册，**密钥从环境变量或租户密钥表读，不写进代码**。

## 开关（都默认关）

| 层级 | 位置 | 默认 |
|---|---|---|
| 系统总开关 | 平台设定值 `platform_settings` 的 `ai.enabled`，值为 `{ "enabled": true }` | 关 |
| 租户开关 | 租户的功能包 `tenants.features` 是否含 `ai` | 关 |

两个都打开才启用。关闭时调用入口直接返回 `{ status: 'disabled', reason: 'system' | 'tenant' }`，**不抛错**，调用方照常走非 AI 路径。

## 调用

```ts
import { createAiGateway } from '@zhijing/ai'

const gateway = createAiGateway({
  registry,
  switches: async ({ tenantId }) => resolveAiSwitches({ system, tenantFeatures }),
  provider: 'my-provider',       // 可选；缺省用第一个具备该能力的
  fallbacks: ['backup'],         // 可选；失败或未配置时按顺序换下一个
  timeoutMs: 15_000,             // 单次尝试超时，换提供者后重新计时
  onUsage: (record) => {         // 每次真正调用记一条（含失败与超时）
    // record: { capability, provider, tenantId, status, elapsedMs, at }
  },
})

const result = await gateway.call('text', { prompt: '你好' }, { tenantId, userId })
// ok / disabled / unavailable / timeout / failed —— 全部是状态，不抛异常
```

失败降级顺序：本次指定 → 网关默认 → 本次降级 → 网关降级 → 其余具备该能力的提供者（注册顺序）。

## 空提供者

`createEmptyProvider()` 是内置的 `empty` 提供者，三类能力都只回答 `not_enabled`，不联网、不花钱。用于单测和「框架接上了但还没有真提供者」的占位。

## 状态接口与后台显示

- `GET /v1/ai/status`（只读，权限「查看组织信息」）：`enabled / systemEnabled / tenantEnabled / providerCount / providers`。
- 后台「设置 → 单位信息」底部有一条只读状态条：`未启用` 或 `已启用 · 提供者 N 个`；N 用朱砂，其余墨色。
- 状态接口不调模型、不返回密钥或厂商地址。

## 验证

```bash
cd web
pnpm --filter @zhijing/ai test   # 注册表、开关、超时与降级、空提供者
pnpm lint && pnpm typecheck
```

## 边界

- 不引入第三方 AI SDK，不加新的运行时依赖。
- 现有知识库的嵌入提供方（`apps/api/src/modules/knowledge/embedding.ts`，按环境变量配置）保持原样，未接入本框架；需要时按上面的方式注册一个 `embedding` 提供者即可。
- 正式接模型前，先把系统总开关与租户功能包打开；在此之前全部路径都返回「未启用」。
