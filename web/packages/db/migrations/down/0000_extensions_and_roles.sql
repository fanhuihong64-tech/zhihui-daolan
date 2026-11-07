-- 回退 0000：删除 pg-boss schema（含其中全部任务数据）、辅助函数、授权与扩展。
-- 角色是集群级对象，可能被同一实例上的其他库使用，这里不删。
DROP SCHEMA IF EXISTS pgboss CASCADE;
REVOKE USAGE ON SCHEMA public FROM zhijing_app, zhijing_relay;
DROP FUNCTION IF EXISTS set_updated_at();
DROP FUNCTION IF EXISTS app_current_tenant_id();
DROP EXTENSION IF EXISTS vector;
DROP EXTENSION IF EXISTS postgis;
