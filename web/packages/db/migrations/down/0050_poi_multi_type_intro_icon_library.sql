-- 回退 0050：去掉图标库显示名、恢复不了被合并的简介/讲解稿（合并是单向的），删多对多表。
ALTER TABLE project_poi_icons DROP COLUMN IF EXISTS name;
DROP TABLE IF EXISTS poi_type_links;
