-- zhijing:no-transaction
-- 0030（第七件·12 慢查询）：给 devices 补项目内列表索引，与 pois_project_idx /
-- device_slots_project_idx 同构：(tenant_id, project_id, id) + deleted_at IS NULL 部分索引。
-- 此前项目内设备列表（PgDeviceRepository.list 带 projectId）只有 (tenant_id, project_id)
-- 的 devices_project_idx 可用：不含 id 列、非部分索引，规划器在项目设备较多时放弃它、
-- 改走主键全序扫描逐行过滤（实测 8100 台规模下为凑 51 行滤掉 5400+ 行，代价随租户
-- 设备总量涨）；项目设备计数（countsForProject）也只能 bitmap 扫堆。补此索引后列表按
-- (项目, id) 直达翻页、计数可走 index-only scan。
-- 线上表建索引用 CONCURRENTLY 不堵写，故本迁移标记 no-transaction（迁移器支持）。
CREATE INDEX CONCURRENTLY IF NOT EXISTS "devices_project_list_idx" ON "devices" USING btree ("tenant_id","project_id","id") WHERE "devices"."deleted_at" is null;
