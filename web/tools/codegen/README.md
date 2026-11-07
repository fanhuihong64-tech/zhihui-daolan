# @zhijing/codegen

从 `@zhijing/contract` 生成：

| 产物                            | 位置                                          | 状态                                                                        |
| ------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------- |
| OpenAPI 3.1                     | `packages/sdk/openapi.json`                   | ✅ 含权限点扩展字段 `x-zhijing-permission`、写接口的 `Idempotency-Key` 参数 |
| JSON Schema（draft 2020-12）    | `packages/sdk/json-schema/<分组>.<名称>.json` | ✅ 实体、事件；设备协议 M1 加入                                             |
| Go 结构体                       | `apps/gateway/internal/contract/generated/`   | ⏳ M1（`src/targets/go.ts`）                                                |
| Kotlin（kotlinx.serialization） | `android/core/.../generated/`                 | ⏳ M1（`src/targets/kotlin.ts`）                                            |

在 `web/` 下运行 `pnpm gen`（turbo 会先构建 contract）。生成物要提交入库；CI 跑完 `pnpm gen` 后执行 `git diff --exit-code`，契约改了却没重新生成会直接失败。

脚本用 Node 26 原生 TypeScript 执行（类型擦除），不需要编译。
