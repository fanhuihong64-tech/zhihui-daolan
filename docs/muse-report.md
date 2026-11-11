# Muse 回报 · B1 后台收尾打磨

分支：`muse/backend`（基线 bac95f5）。本地接口通道说明见「遗留问题」第 1 条。

## 一、做了什么

### B1-1a 页签焦点框（提交 8a3448fee2）

- 复现：1440 打开内容页，鼠标点第二个页签，`document.activeElement` 是页签按钮，computed outline = `2px solid rgb(23,23,21)`、外扩 2px——整圈粗黑框（截图 1a before）。根因：Radix 页签激活时编程式聚焦触发器，鼠标点击也命中 `:focus-visible`，共享的 focusRing 就画出来了；同时 ui 的全局样式没有任何焦点基线，没带 focusRing 的元素键盘聚焦时落到浏览器默认 auto 粗描边（实测 1px auto）。
- 改法：`web/packages/ui/src/tabs.tsx` 在 Tabs 根上加指针模态标记（指针按下置位、任意按键清除，data 属性）；`web/packages/ui/src/styles.css` 新增两段：① 全局基线放 `@layer base`，`:focus-visible` 统一用令牌环（`--zj-focus-ring`，2px / 外扩 2px），组件 utilities 优先级更高、照常覆盖；② 指针模态下 `[role=tab]`/`[role=tabpanel]` 不画环。键盘模态（Tab 进入、方向键切换）照常显示。
- 验证：鼠标点击 outline 为 none；方向键切换后焦点页签 outline = 2px solid 墨色（截图 1a after 两态）。

### B1-1b 空间树改名双层边框（提交 e51f4e4b8a）

- 复现：空间页「空间」页签里点改名，输入框 computed border = 1px solid（16% 墨）且 outline = 2px solid 墨、外扩 2px——两层框同现（截图 1b before）。
- 改法：`web/packages/ui/src/field.tsx` 的 Input 新增 `focusStyle` 属性：`ring`（默认，原行为一字不变）/ `border`（只留边框，聚焦时边框变焦点色；带图标的包裹形态走 focus-within 变色）；`web/apps/admin/src/pages/space-editor/panels.tsx` 的改名输入改用 `border`。
- 验证：聚焦时 outline 为 none，边框 = 1px solid 焦点色（截图 1b after）。

### B1-1c 设备列表名称列被抽屉挤压（提交 2325ad1877）

- 复现：1440 设备页（桌面默认选中第一行、详情抽屉常开）名称列只剩约 98px，名字折两行从中间断开（「一层大 / 厅东侧…」，截图 1cd before）。
- 改法：`web/packages/ui/src/table.tsx` 的 Column 新增可选 `minWidth`，列模板改 `minmax(minWidth, grow fr)`（缺省 0，原行为不变）；`web/apps/admin/src/pages/devices.tsx` 名称列保底 224px（含「未标位置」徽标的余量），名称改单行 truncate 省略（title 悬停全名）；有选中行（抽屉打开）时隐藏次要列「健康」「类型」，关闭抽屉恢复。
- 验证：抽屉打开时表头为 设备位 / 状态 / 求助能力 / 实际版本；名称单行省略不折行（截图 1cd after）。

### B1-1d 实际版本列截断（提交 b4808c6f6d）

- 复现：版本列是 `minmax(0, 1.3fr)` 无下限，两行排版在窄列被 truncate 截成「App 0.2.…」。
- 改法：`devices.tsx` 的 ActualVersion 改一行「App 0.8.0 · 内容 v3」（App 只留 versionName、内容用标号，完整串带构建号与内容哈希放 title）；版本列保底 176px。没上报仍显示「未上报」，单缺一项显示 —。
- 验证：单元格文本 `App 0.8.0 · 内容 v3`，scrollWidth = clientWidth，不截断（截图 1cd after）。

### B1-2a 同事务并行查询（提交 8cb8e05fb3）

- 复现：`device-fleet` 测试带 `--trace-deprecation` 稳定打出 `DeprecationWarning: Calling client.query() when the client is already executing a query … will be removed in pg@9.0`。
- 全仓排查同一连接 / 事务上的 Promise.all 共两处：`web/apps/api/src/modules/device/fleet.pg.ts` 的 `#decorateSlots`（一个 withTenant 事务里并行三条）、`web/apps/api/src/modules/platform/service.pg.ts` 的 `templates`（平台事务里并行两条）——都改顺序执行，口径不变。其余 Promise.all 逐一核过，都是各自独立事务 / 连接或 HTTP 探针（assist 两处、notifier roleName、project counts、voice job 逐行、health、pg-boss 队列统计），不动。
- 验证：fleet 17/17、platform-progress 4/4、customize 12/12，警告消失。

### B1-2b 部署脚本签名种子（提交 33c52594af）

- 复现：空种子 .env 在沙箱目录跑现行 `ensure_package_signing_seed`，直接生成新种子并写回——部署机上 .env 一旦丢失重建、重跑 install/upgrade 就把发布签名换掉，全场已装终端下一次发布全部验签失败，且当时无任何提示。
- 改法：`web/infra/deploy/scripts/common.sh` 改为缺失即报错退出，提示「沿用平台已有的发布种子」；只有显式 `--new-seed`（全新平台）才生成。`install.sh` / `upgrade.sh` 新增 `--new-seed` 透传；`.env.example` 的旧说明同步更正。
- 自查：三脚本 `bash -n` 通过，shellcheck 0.9.0（含 backup/restore/rollback 共六脚本）零告警；行为实测三例：缺种子无 flag → 退出 1 且 .env 不变；`--new-seed` → 生成；已有种子 → 不动。**未在 docker 下实跑**（本机无 docker 守护进程，函数逻辑在原生 bash 沙箱目录实测），请 Hark 在 docker 环境验。

### B1-2c 多空间发布警告（提交 c0221ce6bd）

- 核实终端预览：后台设备预览模型 `web/apps/admin/src/pages/device-preview/model.ts:183` 写死取内容包第一个空间（按创建时间排序，与内容包组装同序，`packages/pack/src/build.ts:342`），模型只持一个空间、界面没有任何切换控件——**web 预览不能切换空间**；安卓终端与扫码带走路线同一口径（`apps/api/src/modules/takeaway/service.pg.ts` 也取 spaces[0]）。属产品现状，已记入 CHANGELOG [未发布]「已知问题」。
- 改法：发布前检查 `web/apps/api/src/modules/release/checks.ts` 新增 warning 级检查：空间数 > 1 时说明只认第一个空间（写明其名称）、其余空间点位在终端上看不到；不阻断发布。契约 `ReleaseCheckCode` 枚举同步新增 `terminal_first_space_only`（`web/packages/contract/src/release/index.ts`），openapi 已重新生成。发布弹窗本来就按检查结果渲染，该警告直接出现在发布页（截图 2c）。
- 测试：release.pg 新增用例先红后绿，全套 11/11；既有用例对检查结果有精确断言，证明单空间项目不误触发。本地双空间夹具项目实测弹窗已显示该警告。

### B1-2d 换机继承（提交 aaa0ffc075）

- 排查结论：按设备位走的状态（名称、坐标、期望配置、0018 起的槽位层定制、公告槽位层）本来就跟着设备位，换机天然继承；按设备 id 记的两样没人管：① 单台定制旧写法层（`scope_kind='device'`，0012）挂在退役旧设备上，新机解析不到；② 单台下发（`target_kind='device'`）的下发单仍指旧设备，自动入组只管「全部设备」下发，新机永远收不到那一版。
- 回归测试先红：device-lifecycle 新增用例，换机后定制层仍指旧 id（断言失败于旧 id ≠ 新 id）。
- 改法：`fleet.pg.ts` 的 `#bind` 在同一事务里过户：定制层改挂新设备；单台下发单改指新设备、补一条 pending 目标，已完成的下发单翻回 running 并发与发布服务同口径的 `release.rollout.updated` 事件——新机首次对账即派发。旧机已生效目标保留为历史。
- 测试：device-lifecycle 10/10（新增用例转绿）；device-fleet 17/17、customize 12/12 不回归。

### B1-2e z-index 令牌化（提交 f3efa8f6d8）

- 写死层级共 8 处：ui Dialog 叠层变体的内联 1250/1260；`content/matrix.tsx` 与 `space.tsx` 的 sticky z-10 ×4；设备预览皮肤顶栏 `z-index: 5`；地图标记选中 / 未选中 '3'/'1'。
- 改法：阶梯里没有叠层弹窗两级，先在 `web/packages/tokens/tokens.source.json` 新增 `overlayStacked` 1250 / `modalStacked` 1260 并重新生成（含 Kotlin 产物——是 tokens 生成器按仓库既有流水线自动产出，**非手工改安卓代码**，单列在此请总控知悉）；dialog 改用 `z-(--zj-z-overlay-stacked)` / `z-(--zj-z-modal-stacked)`；sticky 统一 `z-(--zj-z-raised)`；预览顶栏 `var(--zj-z-raised)`；标记 `var(--zj-z-raised)` / `var(--zj-z-base)`。
- 验证：admin+ui 全量 grep 无残留写死层级；lint:styles 通过；移动端实测叠层弹窗三层 computed z-index = 1100 / 1250 / 1260，与令牌一致、叠放正确（截图 2e）。

### B1-3 knip 清理与工具链（提交 f4648471e0，单独 chore）

- knip 全量报告：未用文件 10、未用导出 126、未用类型 26、依赖 3、二进制 7。逐项全仓核对（web + android + docs + CI + 脚本头注释）后**确认可清的只有两处**：
  - 删 `apps/admin/src/pages/space-map.tsx`（397 行）：全仓零引用，活实现早已迁到 `space-editor/editor-map.tsx`。
  - 删 `tools/package-build` 的 `pinyin-pro` 依赖声明：本包零使用，真正使用方 `@zhijing/pack` 自有声明；package-build 161 个测试不回归。
- 其余均为误报或不确定，按规矩不删，清单与证据见「遗留问题」第 2 条。
- `tools/device-sim` 补 `package.json` + `tsconfig.json`（`@zhijing/device-sim`，与 dataset-import 同款），turbo typecheck 从此覆盖它；顺带修首次类型检查暴露的 2 处下标未判空（main.ts uuidv7 字节改写）。
- `@vitest/coverage-v8` 进 catalog 并加到 `@zhijing/ui` 的 devDependencies（ui 的 vitest 配置已声明 coverage 范围，此前缺提供方包）；实测 `vitest run --coverage` 正常出报告。
- 另有格式补提交 84317a365b：B1-1a 的 styles.css 补跑 biome format（仅格式，规则不变），否则全仓 lint 报错。

### 登记与文档（随本回报提交）

- `docs/协作约定.md` 在途表：删已删分支的两行（feat/v06-easy、feat/v07-field），加 muse/backend 一行（无新迁移，下一号 0032 未占）。
- `CHANGELOG.md` [未发布] 写入 B1 全部条目，并把「终端只认第一个空间」记入已知问题。
- `docs/App适配清单.md` 新建，B1 的终端影响逐条登记（内容见本文第四节）。

## 二、测试结果

验收全套（2026-11-11 晚，本地原生环境）：

- `pnpm lint` 通过（biome + 样式检查 228 文件；仅有未触碰文件的 5 条既有 warning）。
- `pnpm typecheck` 全仓通过（turbo 33 个包，含新纳入的 device-sim）。
- `pnpm gen` 重新生成后零差异（tokens/openapi 校验和与远端逐一比对一致）。
- api 全量测试（`REQUIRE_DB_TESTS=1`）：377 通过 / 3 跳过；另有 1 个文件（idempotency）在并行收尾时 hook 超时判失败、其 15 个用例本身全过，单独复跑 15/15 通过——本机并行内存压力下的既有现象，与本次改动无关。
- admin 单测 524/524；ui 单测带覆盖率 62/62（覆盖率报告正常生成）；package-build 161/161（删 pinyin-pro 后）。
- 迁移可回滚检查通过：29 条迁移 升级 → 回退 → 再升级。
- 逐项回归：fleet 17/17、platform-progress 4/4、customize 12/12（B1-2a）；release 11/11 含新增多空间警告用例先红后绿（B1-2c）；device-lifecycle 10/10 含新增换机过户用例先红后绿（B1-2d）；部署脚本 bash -n + shellcheck 六脚本零告警、行为三例实测（B1-2b）；admin 生产构建通过（删 space-map 后，B1-3）。
- 禁用词全仓扫描（web 源码 + docs + CHANGELOG）：0。
- 本地原生环境（代 docker）：PostgreSQL 18.6 :5432（PostGIS 3.7、pgvector 0.8.7）、Redis 8.10.3 :6379、Silo 对象存储 :9000、Mailpit :1025/:8025，端口与 compose 一致。

## 三、截图

存 `docs/muse-shots/b1/`（均为本地夹具环境：接口导入的端到端测试项目 + 3 台长名设备位 + 双空间底图夹具）：

- `1a-tabs-click-1440.png` / `1a-tabs-keyboard-1440.png`：鼠标点击无环、键盘方向键有 2px 墨环。
- `1b-rename-1440.png` / `1b-rename-390.png`：改名输入框聚焦态，只剩一层边框。
- `devices-1440.png` / `devices-1024.png` / `devices-390.png`：名称单行省略、版本一行完整。
- `publish-dialog-1440.png` / `publish-dialog-1024.png` / `publish-dialog-390.png`：多空间警告出现在发布弹窗。
- `2e-stacked-dialog-390.png`：移动端叠层弹窗（调整位置）压在详情抽屉之上。

## 四、App 适配说明

已同步追加到仓库 `docs/App适配清单.md`，要点：

1. **发布检查新警告码 `terminal_first_space_only`**：契约枚举新增取值，仅出现在后台发布检查报告里；终端不消费该接口，内容包格式与路由未动。旧 App 无影响；新 App 无需改动（未来若展示检查结果，未知警告码按 `message` 通用展示即可）。
2. **换机过户是纯服务端行为**：新机首次对账会收到此前单台下发的那一版（此前收不到），协议与内容包无变化，旧 App 不崩、无需改动。
3. **tokens 新增两个层级常量**：Kotlin 生成产物纯新增（`overlayStacked` / `modalStacked`），旧 App 不引用即不存在；新 App 出现叠层弹窗场景时可采用，与后台一致。
4. 其余各项（界面四修、并发查询、签名种子脚本、z-index 后台侧、工具链）不改变任何终端接口、命令、内容包与心跳字段，**无 App 影响**。

## 五、遗留问题

1. **本地无 git 传输通道**（沿用既定做法）：本机沙箱没有可用的 git 凭据通道（HTTPS 无凭据、SSH 被代理挡），本轮全部提交经 GitHub Git 数据接口完成——每个提交都以远端当前头为唯一 parent 的快进提交，作者与提交者固定为仓库所有者身份；推完逐文件与远端比对（blob 校验和）零差异。Hark 拉取验收不受影响；若后续能给本机配 git 凭据，可切回原生 git。
2. **knip 不确定项（按「不确定不删」留总控裁定）**：
   - 152 个「未用导出 / 类型」：脚本化全仓引用核对显示**没有一个是零引用**——抽查 10 个全是同文件自用（导出但只在本模块内用）、类型签名互引、测试夹具、文档或生成代码引用。knip 的口径是「包外未用」，与仓库实际不符；是否逐包收紧导出面请总控定，需要时我按包分批处理并逐包跑测试。
   - 误报备查（已核实，勿删）：`observability/instrument.ts` 是镜像启动入口（Dockerfile `--import`，CI 还断言它存在）；`packages/pack/src/runtime.ts` 是子路径导出、后台设备预览在用；`tools/package-build/src/fixture-v11.ts` 与 `test/vectors/gen-poi-playback-v14.ts` 是夹具生成脚本（安卓截图测试与变更日志引用）；`packages/core/scripts/gen-hanzi-variants.mjs` 与其 devDep `opencc-js` 是生成器一对；h5 的 `@zhijing/tokens` 依赖经 CSS `@import` 使用；knip 报的 7 个 `ffmpeg` 是系统二进制被代码与测试调用，不是 npm 依赖。
3. **换机时设备组名单未过户（B1-2d 范围外，请总控裁定）**：`device_groups.device_ids` 里若显式包含旧设备 id，换机后名单仍指旧 id，设备组页的成员数与按组下发可能与实际不符。本次未动它——组名单的语义（成员身份跟设备走还是跟位走）属产品口径，定了我再补一轮。
4. **终端只认第一个空间**：已记入 CHANGELOG 已知问题与 App 适配清单；属产品现状（安卓、后台预览、扫码带走三处同口径），不在 B1 修复范围。
5. **部署脚本未在 docker 下实跑**：B1-2b 的脚本逻辑在原生 bash 沙箱实测 + shellcheck 全过，但本机无 docker 守护进程，install/upgrade 的完整容器路径请 Hark 在 docker 环境补验一次（尤其是 `--new-seed` 透传与报错退出码）。
