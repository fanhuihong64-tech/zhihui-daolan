-- 回退 0014：删除常用短语库三张表（策略、索引、外键、触发器随表删除）。依赖顺序：文字 → 短语 → 分类。
-- 短语音频文件本体在对象存储、元数据在 assets（按哈希去重、可能被别处引用），回退不删它们。
DROP TABLE IF EXISTS "phrase_texts";
--> statement-breakpoint
DROP TABLE IF EXISTS "phrases";
--> statement-breakpoint
DROP TABLE IF EXISTS "phrase_categories";
