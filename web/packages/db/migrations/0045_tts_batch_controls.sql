-- 0045（二期 2C）：讲解语音批量任务 —— 幂等键、取消、只重试失败项。
-- 都是可空列 / 新索引，旧行与旧客户端照常工作。
-- 幂等键：同一租户同键只建一个批次（提交方重试或连点两次拿到同一个任务），不重复排队。
ALTER TABLE "tts_jobs" ADD COLUMN "idempotency_key" text;
--> statement-breakpoint
ALTER TABLE "tts_jobs" ADD COLUMN "cancelled_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "tts_jobs" ADD COLUMN "last_retried_at" timestamptz;
--> statement-breakpoint
CREATE UNIQUE INDEX "tts_jobs_idempotency_key" ON "tts_jobs" ("tenant_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
