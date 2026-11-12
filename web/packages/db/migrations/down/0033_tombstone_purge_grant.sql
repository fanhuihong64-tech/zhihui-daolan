-- 回退 0033：撤掉给 relay 的墓碑清理策略与列级 SELECT。
DROP POLICY IF EXISTS relay_purge_expired ON "device_credential_tombstones";
--> statement-breakpoint
REVOKE SELECT ("deleted_at") ON "device_credential_tombstones" FROM zhijing_relay;
