-- 回退 0030：删掉项目内设备列表索引（与 up 同为 no-transaction，CONCURRENTLY 不堵写）。
DROP INDEX CONCURRENTLY IF EXISTS "devices_project_list_idx";
