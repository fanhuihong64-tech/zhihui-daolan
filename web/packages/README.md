# 共享包（web/packages）

被应用、工具与安卓生成物共用的代码。包之间只通过导出的接口协作，不跨包读内部文件。

| 包 | 是什么 |
|---|---|
| `config` | 共享 tsconfig 与 Vitest 配置 |
| `core` | 通用工具：ID、结果、分页、幂等、坐标、路网、内容选取 |
| `contract` | 单一契约源（Zod + oRPC） |
| `sdk` | 类型安全客户端与生成的 OpenAPI / JSON Schema |
| `db` | Drizzle schema、迁移、RLS、Outbox、队列 |
| `storage` | 对象存储抽象（文件系统 / S3） |
| `tokens` | 墨白设计 token 唯一源与生成器 |
| `fonts` | 字体与中文子集 |
| `motion` | 动效预设 |
| `ui` | 墨白组件库 |
| `icons` | 品牌标与图标资产生成 |
| `ai` | AI 能力骨架（默认关闭） |
| `guide` | 导览问答与知识检索 |
| `intent` | ⌘K 意图解析 |
| `pack` | 内容包生成与校验 |
