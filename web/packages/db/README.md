# @zhijing/db · 数据库基座

PostgreSQL 18（PostGIS + pgvector）上的 Drizzle schema、可回退迁移、RLS 多租户、Outbox、pg-boss 队列与种子数据。
设计取舍见 [ADR-005 多租户与 RLS](../../../docs/adr/ADR-005-多租户与RLS.md)。

## 三个数据库账号

| 环境变量             | 角色                           | 用途                                                                           |
| -------------------- | ------------------------------ | ------------------------------------------------------------------------------ |
| `DATABASE_ADMIN_URL` | 管理账号（开发/CI 为超级用户） | 建角色、迁移、种子数据、回滚检查                                               |
| `DATABASE_URL`       | `zhijing_app`                  | API 进程。非超级用户、`NOBYPASSRLS`，**RLS 只对它生效才有意义**                |
| `DATABASE_RELAY_URL` | `zhijing_relay`                | Outbox 投递器与 pg-boss。可跨租户读 outbox，拥有 `pgboss` schema，看不到业务表 |

角色名写死在迁移 SQL 里；密码取自连接串，`setup` / `up` 会自动创建或同步角色（幂等）。默认值见 `src/env.ts`，与 `infra/compose/dev.yml` 一致。

## 命令（在 web/ 下）

```bash
pnpm db:setup            # 确保角色 → 迁移到最新 → 演示租户（幂等，可反复执行；不写占位项目）
pnpm db:migrate          # 只迁移；--to <tag> 迁移到某条为止
pnpm db:rollback         # 回退最近一条；--steps N / --to <tag> / --all
pnpm db:status           # 各迁移状态（✗ 表示执行后被改动过）
pnpm db:seed             # 只确保演示租户存在；真实项目用 pnpm dataset:import 导入
pnpm db:check-rollback   # 在临时库上验证"升级 → 回退 → 再升级"，结构快照必须完全一致
```

## 表约定

UUIDv7 主键（库内默认 PG 18 内置 `uuidv7()`）、`tenant_id`、`created_at` / `updated_at`（timestamptz，会话固定 UTC，`updated_at` 由触发器维护）、`version`（乐观并发）、`deleted_at`（软删除）。
`outbox`、`idempotency_keys` 是基础设施表，有 `tenant_id` 与 RLS，不带 `version` / `deleted_at`。

| 表（0002）  | 内容                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------- |
| `assets`    | 资源文件元数据；本体在对象存储。同租户同 SHA-256 只存一份                                                  |
| `spaces`    | 空间：底图（资源 + 像素宽高）、指南针、两角配准（`geometry(Point,4326)`）、指北角、入口                    |
| `poi_types` | 点位类型（图例）                                                                                           |
| `pois`      | 点位：多语言名称 / 介绍 / 指路文字（jsonb）、底图像素 `x` `y`、楼层、WGS-84 `location` 与来源 `geo_source` |
| `routes`    | 道路 / 游线：像素折线 `points`（`[[x, y], …]`）与长度                                                      |
| `devices`   | 设备：名称、型号、序列号、资产编号、位置、`last_seen_at`（在线状态按它实时计算，不落库）、版本、IP         |

- 坐标一律 WGS-84（EPSG:4326），用自定义列类型 `geoPoint`（写 EWKT、读 EWKB）；BD-09 / GCJ-02 在导入时由 `@zhijing/core` 转换。
- 项目内对象带 `project_id` 与 `import_key`（数据集里的稳定 key），`(tenant_id, project_id, import_key)` 唯一，数据集重复导入据此 upsert。
- 测试夹具 `seedDemoData`（演示租户 + 25 个占位项目）只给自动化测试用（`createTestDatabase({ seed: true })`）。

## 新增一条迁移

1. 改 `src/schema.ts`，在 `packages/db` 下运行 `pnpm db:generate --name <说明>`，复核生成的 `migrations/<tag>.sql`。
   只有 SQL 的变更（函数、策略、授权）用 `pnpm db:generate --custom --name <说明>` 生成空文件再手写。
2. 新表带 `tenant_id` 的，在同一文件末尾手写：`ENABLE` + `FORCE ROW LEVEL SECURITY`、`tenant_isolation` 策略、给 `zhijing_app` 的授权（不给 TRUNCATE）。
3. **手写回退脚本** `migrations/down/<tag>.sql`（缺失或为空会直接报错）。
4. `pnpm db:check-rollback` 通过后再提交。已执行的迁移不能再改（校验和不符会拒绝执行），只能新写一条。

需要在事务外执行的迁移（如 `CREATE INDEX CONCURRENTLY`），文件第一行写 `-- zhijing:no-transaction`。

## 在事务里以租户身份执行

```ts
import { createDatabase, createPool, withTenant, projects } from '@zhijing/db'

const db = createDatabase(createPool({ url: process.env.DATABASE_URL! }))
const rows = await withTenant(db, tenantId, (tx) => tx.select().from(projects))
// 事务内 SET LOCAL app.tenant_id；就算漏写 where tenant_id，RLS 也只返回本租户的行
```

## 测试

集成测试为每个文件建一个临时库并迁移到最新，用完删除。需要 `TEST_DATABASE_ADMIN_URL`（或 `DATABASE_ADMIN_URL`）；
没配置时跳过，CI 设置 `REQUIRE_DB_TESTS=1`，没配置直接失败而不是静默跳过。
