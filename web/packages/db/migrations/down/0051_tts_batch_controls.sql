-- 回退 0051：去掉语音批次的幂等键、取消与重试时间列。
DROP INDEX IF EXISTS "tts_jobs_idempotency_key";
--> statement-breakpoint
ALTER TABLE "tts_jobs" DROP COLUMN IF EXISTS "last_retried_at";
--> statement-breakpoint
ALTER TABLE "tts_jobs" DROP COLUMN IF EXISTS "cancelled_at";
--> statement-breakpoint
ALTER TABLE "tts_jobs" DROP COLUMN IF EXISTS "idempotency_key";
