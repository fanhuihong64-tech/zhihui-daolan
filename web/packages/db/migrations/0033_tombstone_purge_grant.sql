-- 0033（返工二 P1）：墓碑清理走 relay 角色时被授权与 RLS 双重挡住，maintenance
-- 每次都以 permission denied 失败收场。0032 只给 relay 授了 DELETE：带 WHERE 的
-- DELETE 还需要条件列的 SELECT；且表开了 FORCE RLS、只有 tenant_isolation 策略，
-- relay（NOBYPASSRLS、清理时不设租户）即使有权限也删不到行。
-- 照 0001 idempotency_keys 的 relay_purge_expired 写法补齐：列级 SELECT + 只许
-- 碰已过 90 天的清理策略。已发布的 0032 不动（只加不改）。
GRANT SELECT ("deleted_at") ON "device_credential_tombstones" TO zhijing_relay;
--> statement-breakpoint
CREATE POLICY relay_purge_expired ON "device_credential_tombstones" TO zhijing_relay
  USING (deleted_at < now() - interval '90 days');
