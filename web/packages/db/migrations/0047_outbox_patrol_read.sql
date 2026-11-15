-- 0047（t2g）：巡检的「事件投递」检查以应用角色、带着租户上下文读 outbox 的待投递数量，
-- 但 0001 只给 zhijing_app 授了 INSERT，正式机每 5 分钟报一次 permission denied for table outbox。
-- 这里按最小权限补列级 SELECT：巡检只用到 created_at / published_at / available_at，
-- tenant_id 是 RLS 策略比较用的列；行级隔离仍由 tenant_isolation 策略保证，跨租户仍然看不到。
GRANT SELECT ("tenant_id", "created_at", "published_at", "available_at") ON "outbox" TO zhijing_app;
