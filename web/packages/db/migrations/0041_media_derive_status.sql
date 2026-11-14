-- 0041（B4-1 上传提速）：缩略图异步派生状态。上传完成立即返回（derive_status = pending），
-- media-derive 队列在后台一次解码出 320/960/1920 三档 WebP；存量行与音频一律 ready（没有要派的）。
-- 同时删掉 AVIF 生成：后台与内容包都只用 WebP，AVIF 每档都要重新解码，白占 3 成上传耗时。
ALTER TABLE "media_assets" ADD COLUMN "derive_status" text DEFAULT 'ready' NOT NULL;
--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "derive_error" text;
--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_derive_check"
  CHECK ("derive_status" in ('none', 'pending', 'running', 'ready', 'failed'));
--> statement-breakpoint
-- 发布前检查要数「还有多少张缩略图在生成」，只扫未完成的行。
CREATE INDEX "media_assets_derive_pending_idx" ON "media_assets" ("project_id")
  WHERE "derive_status" in ('pending', 'running');
