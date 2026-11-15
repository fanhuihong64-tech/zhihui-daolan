-- 回退 0023（数据统计）：删汇总与原始表（原始事件与汇总一并丢弃，回退即清空统计）。
DROP TABLE IF EXISTS "insight_daily_poi";
DROP TABLE IF EXISTS "insight_daily_hour";
DROP TABLE IF EXISTS "insight_daily_slot";
DROP TABLE IF EXISTS "insight_daily_project";
DROP TABLE IF EXISTS "insight_recompute_days";
DROP TABLE IF EXISTS "insight_events";
