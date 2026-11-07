-- 回退 0002：删除空间、点位、路线、设备与资源表（策略、触发器、索引、授权随表一起删除），去掉项目的新增列。
DROP TABLE IF EXISTS "devices";
DROP TABLE IF EXISTS "routes";
DROP TABLE IF EXISTS "pois";
DROP TABLE IF EXISTS "poi_types";
DROP TABLE IF EXISTS "spaces";
DROP TABLE IF EXISTS "assets";
ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "projects_languages_check";
ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "projects_kind_check";
ALTER TABLE "projects" DROP COLUMN IF EXISTS "languages";
ALTER TABLE "projects" DROP COLUMN IF EXISTS "center";
ALTER TABLE "projects" DROP COLUMN IF EXISTS "address";
ALTER TABLE "projects" DROP COLUMN IF EXISTS "kind";
