# @zhijing/contract

单一契约源（Zod 4 + oRPC，契约优先）。**新增一个接口只在这里写一次**，后端校验、SDK 类型、OpenAPI 文档都从它推导。

| 目录           | 内容                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------ |
| `conventions/` | 全平台约定：UUIDv7 ID、UTC 时间、游标分页、`Idempotency-Key`、`version` 乐观并发、`/v1` 前缀                       |
| `entities/`    | 实体 schema（`Project`、`Space`、`Poi`、`PoiType`、`Route`、`Device` …），`entitySchemas` 清单会导出为 JSON Schema |
| `datasets/`    | 知径数据集格式 v1（`datasetSchema`）：导入工具的输入，导出为 `sdk/json-schema/dataset.Dataset.json`                |
| `api/`         | 接口契约，按模块分文件；`contract` 是总路由                                                                        |
| `errors/`      | 错误目录：key + 中文原因 + 建议操作 + HTTP 状态                                                                    |
| `events/`      | 领域事件（Outbox 与实时推送共用）                                                                                  |
| `permissions/` | 权限点 `模块.对象.操作`                                                                                            |
| `device/`      | 设备协议（M1）                                                                                                     |

## 新增接口的步骤

1. 在 `api/<模块>.ts` 用 `base` 写一个过程：`.meta({ permission })` → `.route({ method, path: \`${API_PREFIX}/...\` })`→`.errors(errorsFor(...))`→`.input()`/`.output()`。
2. 权限点不存在就先在 `permissions/` 登记；新错误先在 `errors/` 登记。
3. 写接口（非 GET）必须 `.meta({ idempotent: true })`；可编辑对象的修改入参带 `expectedVersion`。
4. 在 `web/` 下运行 `pnpm gen`，把 `packages/sdk/openapi.json` 等生成物一起提交（CI 会检查漂移）。
5. 在 `apps/api` 里实现该过程。

`test/contract.test.ts` 会遍历整个契约，强制检查：有方法与 `/v1` 路径、公开或声明已登记的权限点、写接口声明幂等、路由不重复。

## 坐标约定

- 经纬度一律 WGS-84（`GeoPoint` = `{ lng, lat }`）；底图位置用像素（`PixelPoint` = `{ x, y }`，原点左上、y 向下）。两者可同时存在。
- 来自国内地图的 GCJ-02 / BD-09 只出现在数据集里（`crs` 字段声明），导入时由 `@zhijing/core` 的 `toWgs84` 转换。
- 点位的 `geoSource`：`surveyed` 实测；`georef` 由像素按空间两角配准推算（示意底图上可能偏差几十米）。
