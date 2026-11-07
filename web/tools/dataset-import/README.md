# @zhijing/dataset-import · 数据集导入

把一个现场项目（空间、底图、点位类型、点位、道路、设备）从**知径数据集目录**导入到指定租户。可重复执行：同一数据集再导一次不会新增任何行，内容没变的行也不会更新。

```bash
# 在 web/ 下；默认导入演示租户（DEMO_TENANT）
pnpm dataset:import /path/to/datasets/<项目>
pnpm dataset:import /path/to/datasets/<项目> --tenant <租户 UUID> --tenant-name <名称> --tenant-slug <slug>
```

数据集本身（底图、点位等真实数据）**不入 git**，放在仓库外；仓库里只有这个工具与格式定义。

## 数据集目录

```
<数据集目录>/
  dataset.json      格式见 packages/sdk/json-schema/dataset.Dataset.json（由 @zhijing/contract 的 datasetSchema 生成）
  basemap.jpg       底图等资源文件；dataset.json 里用相对路径引用，不能越出目录
  icons/…           点位类型图标
```

`dataset.json` 顶层：

| 字段                 | 说明                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `format` / `version` | 固定 `zhijing.dataset` / `1`                                                                                          |
| `crs`                | 本文件里所有经纬度的坐标系：`wgs84`、`gcj02` 或 `bd09`；导入时统一转成 WGS-84                                         |
| `project`            | 短码 `code`（租户内唯一，重复导入据此找到同一个项目）、名称、场所类型、地址、时区、语种、中心点                       |
| `spaces[]`           | `key`、名称、底图 `{ file, width, height }`、指南针、两角配准 `georef`、指北角、入口                                  |
| `poiTypes[]`         | `key`、名称、图标                                                                                                     |
| `pois[]`             | `key`、所在空间与类型的 key、名称 / 介绍 / 指路文字（`{ zh, en }`）、底图像素 `pixel`、楼层、实测经纬度 `geo`（可空） |
| `routes[]`           | `key`、所在空间、`kind`（`road` / `tour`）、像素折线 `points: [[x, y], …]`                                            |
| `devices[]`          | `key`、名称、型号、序列号、资产编号、所在空间与像素位置、经纬度、最后在线时间、软件 / 内容版本、IP、系统              |

## 导入时做什么

1. 校验结构（Zod）与引用（key 唯一、点位 / 道路 / 设备引用的空间与类型存在）；底图实际像素尺寸必须与声明一致。
2. 用管理账号确保租户存在（应用账号对 `tenants` 只有 SELECT）。
3. 资源按内容 SHA-256 写入对象存储（`t/<租户>/sha256/<前两位>/<哈希>.<扩展名>`，已存在则跳过），`assets` 表登记元数据。
4. 用应用账号（`zhijing_app`，RLS 生效）在**一个事务**里以租户身份 upsert 全部对象，按 `(租户, 项目, key)` 冲突更新：
   - 经纬度按 `crs` 转成 WGS-84；点位没有实测经纬度、空间有两角配准时，按像素推算（`geo_source = georef`）。
   - 设备的最后在线时间只前进不后退（设备接入网关后，旧数据集不会把它改回去）。
   - 内容没变的行不更新，`version` 不涨。
5. 报告新增 / 更新 / 未变的数量，库里有、数据集里已没有的对象只报告不删除；设备登记的经纬度落在底图范围外时提示。

连接与存储：`DATABASE_ADMIN_URL`、`DATABASE_URL`；`STORAGE_DRIVER`（`fs` 默认 / `s3`）、`STORAGE_DIR`、`S3_*`。
