-- 回退 0001：删除四张基础表（策略、触发器、索引、授权随表一起删除）。
DROP TABLE IF EXISTS "idempotency_keys";
DROP TABLE IF EXISTS "outbox";
DROP TABLE IF EXISTS "projects";
DROP TABLE IF EXISTS "tenants";
