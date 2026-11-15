-- 回退 0047：收回巡检用的 outbox 只读授权（回到 0001 只允许应用角色写事件）。
REVOKE SELECT ("tenant_id", "created_at", "published_at", "available_at") ON "outbox" FROM zhijing_app;
