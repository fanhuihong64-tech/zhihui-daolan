-- 0031（第七件·第五轮 I1）：下发目标加「本次失败链已重发次数」retry_count。
-- 此前超限与退避误用 attempts（总派发数）：改位作废重下、刷新重下都算进重发，
-- 失败链没开始就先超限（实测 attempts=6 时提示已重发 4 次、实际 0 次）。
-- retry_count 只记失败回执触发的自动重发：生效、改位重下、刷新/重试重下时清零；
-- attempts 保留为总派发数，不再参与超限与退避判断。
ALTER TABLE "rollout_targets" ADD COLUMN "retry_count" integer DEFAULT 0 NOT NULL;
