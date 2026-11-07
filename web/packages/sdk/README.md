# @zhijing/sdk

类型安全的知径 API 客户端（oRPC OpenAPILink），类型全部来自 `@zhijing/contract`。

```ts
import { createZhijingClient, toUserFacingError } from '@zhijing/sdk'
import { generateIdempotencyKey } from '@zhijing/core'

const api = createZhijingClient({
  baseUrl: 'http://localhost:3000',
  headers: () => ({ authorization: `Bearer ${token}` }),
})

const page = await api.project.list({ limit: 20 }) // { items: Project[]; nextCursor: string | null }
await api.project.list({ cursor: page.nextCursor ?? undefined })

// 写接口：同一操作重试时复用同一个幂等键
// await api.project.create(input, { context: { idempotencyKey: generateIdempotencyKey() } })

try {
  /* ... */
} catch (e) {
  const { reason, action } = toUserFacingError(e)
}
```

生成物（`pnpm gen` 产出，勿手改）：

- `openapi.json`：OpenAPI 3.1，可用 `@zhijing/sdk/openapi.json` 导入
- `json-schema/*.json`：实体与事件的 JSON Schema
