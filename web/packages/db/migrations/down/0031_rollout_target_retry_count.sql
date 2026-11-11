-- 回退 0031：删掉下发目标的失败链重发计数列。
ALTER TABLE "rollout_targets" DROP COLUMN "retry_count";
