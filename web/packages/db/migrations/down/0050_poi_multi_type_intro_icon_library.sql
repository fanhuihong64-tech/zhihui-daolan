-- 回退 0050：去掉图标库显示名、删点位多分类链接表（pois.type_id 仍是第一个分类，旧接口照常）。
ALTER TABLE project_poi_icons DROP COLUMN IF EXISTS name;
DROP TABLE IF EXISTS poi_type_links;
