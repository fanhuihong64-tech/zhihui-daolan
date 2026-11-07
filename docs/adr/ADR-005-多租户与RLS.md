# ADR-005 多租户数据模型与行级安全（RLS）

- 状态：已采纳（2026-11-07，M0 D3）
- 相关：《M0 实施计划》§6.1、§7；代码 `web/packages/db`

## 背景

知径是 SaaS 优先、兼顾私有化的多租户系统（平台 → 代理商 → 客户（租户）→ 项目）。用户要求"客户只能操作被允许的功能，必须从底层做好"：
A 客户无论如何都不能读到、改到 B 客户的数据——包括开发者在某条查询里忘了写 `where tenant_id = …` 的情况。
只靠应用层过滤，一处疏漏就是一次数据泄露；每库一租户或每 schema 一租户又会让 SaaS 的迁移、连接数与运维成本随客户数线性增长。

## 决定

1. **共享库、共享表，每张业务表带 `tenant_id`**（`uuid not null`，外键到 `tenants`）。私有化部署就是只有一个（或几个）租户的同一套库结构。
2. **数据库强制隔离：PostgreSQL RLS。** 每张带 `tenant_id` 的表 `ENABLE` + `FORCE ROW LEVEL SECURITY`，策略统一为
   `tenant_id = app_current_tenant_id()`（USING 与 WITH CHECK 同式），`app_current_tenant_id()` 读 `current_setting('app.tenant_id', true)`，未设置时为 NULL → 一行也看不到、写不进。`tenants` 表按 `id` 同样约束。
3. **租户上下文只在事务内生效。** 应用通过 `withTenant(db, tenantId, fn)` 开事务并 `SET LOCAL app.tenant_id`（`set_config(…, true)`），事务结束即失效，连接归还池子后不会串到下一个请求。租户 ID 只取自已认证的调用者身份，不信任入参；进事务前校验 UUID 格式。
4. **三种数据库账号，权限最小化：**
   - `zhijing_app`（API）：非超级用户、`NOBYPASSRLS`、非表属主；只有必要的增删改查，**没有 TRUNCATE**（TRUNCATE 不走 RLS）、没有 DDL；不能 `SET ROLE`、关不掉 `row_security`。
   - `zhijing_relay`（Outbox 投递器、pg-boss）：通过 `TO zhijing_relay` 的专用策略跨租户读写 `outbox`、只能删除已过期的幂等键；看不到业务表；拥有 `pgboss` schema。
   - 管理账号（迁移、种子）：开发/CI 为超级用户，生产由部署脚本持有，不给应用进程。
5. **表约定**：UUIDv7 主键（PG 18 内置 `uuidv7()`，应用也可自带）、`created_at` / `updated_at`（timestamptz，会话固定 UTC，`updated_at` 由触发器维护）、`version`（乐观并发）、`deleted_at`（软删除）。`outbox`、`idempotency_keys` 为基础设施表，带 `tenant_id` 与 RLS，不带 `version` / `deleted_at`。
6. **查询仍显式带 `tenant_id` 条件**（命中 `(tenant_id, …)` 复合索引），RLS 是兜底而不是唯一手段。
7. **验证进 CI**：RLS 隔离测试覆盖"没设租户看不到任何行""忘写 where 只得本租户""跨租户读改删全部落空""以 A 身份写 B 的行被 WITH CHECK 拒绝""SET LOCAL 不泄漏到下一次借用""应用账号关不掉行安全、不能 TRUNCATE"。

## 补充（2026-11-07，M0 D7）：身份表与唯一的跨租户读

- 账号（`users`）、会话（`sessions`）、找回密码令牌（`password_reset_tokens`）不属于任何租户：同一个人可以是多个租户的成员。
  它们不带 `tenant_id`、不启用 RLS，只由认证服务读写；会话的当前租户列命名为 `active_tenant_id`，避免被当成归属租户。
- 成员资格（`memberships`）、自定义角色（`roles`）按本 ADR 的统一策略隔离。
- 审计（`audit_events`）：读只看本租户（`audit_read`），写允许本租户或账号级事件（`tenant_id` 为空，如未识别账号的登录失败）；
  应用账号只有 SELECT + INSERT，`BEFORE UPDATE OR DELETE` 触发器连表属主也拦住。
- 登录与切换租户要知道"这个账号属于哪些租户"，这是唯一的跨租户读，收口到 `SECURITY DEFINER` 函数 `app_user_tenants(用户 ID)`：
  只返回该账号自己的有效成员资格，`search_path` 固定，只授权给 `zhijing_app`。新增任何跨租户函数都要单独评审。

## 取舍

- **得到**：隔离由数据库保证，代码疏漏不再等于数据泄露；一套 schema、一次迁移服务所有租户；私有化与 SaaS 同构。
- **代价**：
  - 每个请求的数据库访问都要包在事务里（多一次 `set_config` 往返，可忽略）；不能在事务外以租户身份查询。
  - 策略函数让规划器多一层判断；`app_current_tenant_id()` 是 `STABLE` 的 SQL 函数，可内联，配合 `tenant_id` 前导索引预计开销很小（尚未压测），大表上线前需对关键查询看执行计划。
  - 连接池必须是会话级或事务级都安全的用法：只用 `SET LOCAL`，绝不用会话级 `SET`；将来接 PgBouncer 只能用 transaction 模式且同样只用 `SET LOCAL`。
  - 跨租户的后台任务（投递、清理、平台级报表）必须走专用角色和专用策略，每加一个都要评审。
  - 外键检查不受 RLS 约束（PostgreSQL 的设计）：引用别家的 ID 会以"外键不存在/存在"泄露 1 bit 信息；凡是引用都必须在同租户内校验（D7 起在仓储层统一处理）。
  - 迁移需要能建扩展、建角色的管理账号；托管云库上要按云厂商规则调整（如预装扩展、由控制台建角色）。
- **没选**：
  - 每租户一个库 / 一个 schema：隔离最强，但迁移、连接与监控成本随客户数线性增长，不适合 SaaS 主线；大客户如需物理隔离，走私有化部署。
  - 只在应用层（ORM 全局过滤器）隔离：一处原生 SQL 或漏配就失效，不满足"从底层做好"。
