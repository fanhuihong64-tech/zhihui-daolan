# @zhijing/admin

知径后台（React 19 + Vite + TanStack Router/Query，组件来自 `@zhijing/ui`，从其 dist 导入）。

## 开发期预览 `/_preview`

`/_preview`、`/_preview/space`、`/_preview/devices` 是工作台、空间与点位、设备三页的开发期预览，只在 `design` 模式下注册，不进生产构建。数据全部来自本地 API 的只读接口，不内置样例数据：

1. 在 `web/` 下 `pnpm db:setup`，再 `pnpm dataset:import <数据集目录>` 导入一个项目；
2. 启动 API（`pnpm --filter @zhijing/api start`，默认 `:3000`）；
3. `vite build --mode design --outDir dist-design` 后 `vite preview --mode design --outDir dist-design`。

目前用作研发样本的项目只有一张区域底图（含两角地理配准与指北图），没有点位、道路和设备，所以三页都会走空状态：

- 空间与点位：底图按自身宽高比铺满画布，可拖动、滚轮或双指缩放；下方给出"在底图上添加第一个点位"（空间编辑器上线前禁用）。
- 有点位时：点位 8px、白描边 1.5px、墨色 80%，按屏幕密度避让——同一区域只完整画一个，其余缩成浅色小点，放大后展开；选中用朱砂。
- 设备：没有设备时不显示筛选与说明，只给激活引导（M1）。有设备时列表不再单列"位置"，名称列加宽；详情副标题在项目名与空间名相同时只写一次。等宽字段（编号、版本、IP、坐标）用 Geist Mono。
- 工作台：指标为 0 时说明原因；"需要处理"在新项目里列出下一步（添加第一个点位、接入第一台终端）。

## 命令

`pnpm dev` · `pnpm build` · `pnpm test` · `pnpm typecheck`；e2e 用 Playwright，视觉基线只在 CI 生成。
