-- 0000 基础：扩展、RLS 辅助函数、角色授权、pg-boss 专用 schema（手写，drizzle-kit --custom）
-- 前提：角色 zhijing_app、zhijing_relay 已存在（迁移命令会先确保角色，见 src/roles.ts）；
--       执行迁移的账号能建扩展（开发/CI 为超级用户）。需要 PostgreSQL 18（uuidv7() 为 18 起内置）。

-- 一库三用：PostGIS 管空间，pgvector 管向量（M2 起使用，M0 先装好并在 CI 中验证）
CREATE EXTENSION IF NOT EXISTS postgis;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint

-- 当前事务所属租户：由应用在事务内 SET LOCAL app.tenant_id 设置。
-- 未设置（或事务结束后残留空串）时返回 NULL，任何 tenant_id = NULL 的比较都为假 → 一行也看不到、写不进。
CREATE FUNCTION app_current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint

-- updated_at 由触发器统一维护，应用不必（也不能忘记）手动赋值
CREATE FUNCTION set_updated_at() RETURNS trigger
  LANGUAGE plpgsql
  AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
--> statement-breakpoint

-- 应用角色只能用、不能建：只给 public 的 USAGE（PG 15+ 默认已不给 PUBLIC 建表权限）
GRANT USAGE ON SCHEMA public TO zhijing_app, zhijing_relay;
--> statement-breakpoint

-- pg-boss 与业务共用同一个库，放在独立 schema，归投递角色所有（pg-boss 启动时在里面自建/升级表）
CREATE SCHEMA pgboss AUTHORIZATION zhijing_relay;
