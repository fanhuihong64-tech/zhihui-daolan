# ADR-004 墨白设计系统与 token 三层

- 状态：已被取代（配色部分，2026-11-14）——品牌主色改为朱砂→赭金渐变，见 [ADR-009](ADR-009-朱砂赭金渐变设计规范.md)；token 三层结构与检查规则仍有效。原采纳于 2026-11-07（一期基座 D4）
- 相关：[终端体验设计](../终端体验设计.md) §10；代码 `web/packages/tokens`、`web/packages/fonts`、`web/packages/motion`

## 背景

知径的后台（PC / 平板 / 手机）和安卓终端要长成一个产品：同一套颜色、字号、间距、动效，浅色与深色两套主题，终端还要大字与 64px 触控。用户最在意整体质感与连贯动效，明确否决过松绿、紫色和"廉价 AI 模板感"。
如果每端、每个组件各写色值和时长，几个月后一定走样：深色模式漏改、对比度不够、某个弹窗用了弹跳弹簧、某处冒出 `bg-blue-500`。我们需要：一份源头；规则能被机器检查，而不是靠评审记忆；将来给客户换品牌色（只作用于终端与客户门户）时不动组件。

## 决定

### 1. 一份 JSON，三层

`web/packages/tokens/tokens.source.json` 是唯一源文件：

- **primitive 原始值**：暖灰阶（`gray.0`–`gray.1000`）、朱砂、绿、琥珀、绛红色阶；间距、圆角、字号、行高、字重、断点、触控目标、控件高度、层级、动效时长/曲线/位移/缩放/弹簧/编排。只放字面值。
- **semantic 语义**：`surface.sidebar/page/card/raised/inverse/overlay`、`text.primary/secondary/muted/inverse`、`line.hairline/strong`、`accent.primary/fill/onFill/subtle`、`status.success/warning/danger(+Subtle)/dangerFill/onDangerFill`、`focus.ring`，浅/深两套 key 完全一致；阴影（深色为空）；圆角角色（tag/control/card/panel/round）；字号角色（caption … hero，terminalBody … terminalCode）。只能引用 primitive。
- **component 组件**：`button.primary/publish/secondary/danger`、`input`、`card`、`nav`、`popover` 的少量示例。只能引用 semantic，不允许裸值。

换主题、换客户品牌只改语义层映射。

### 2. 一个生成器，五种产物（`pnpm gen`，提交生成物，CI 检查漂移）

| 产物 | 消费方 |
| --- | --- |
| `generated/tokens.css`：`:root` 浅色、`[data-theme="dark"]`、不写属性时跟随 `prefers-color-scheme`；`prefers-reduced-motion` 或 `data-motion="reduce"` 时位移/缩放归零、时长降为 160ms | 所有网页 |
| `generated/tailwind.css`：Tailwind 4 `@theme inline`，先 `--*: initial` 清空默认主题，只放 token | admin |
| `src/generated/tokens.ts`：常量、`cssVar` 引用、`SemanticColor` 等类型 | TS 代码（动效、画布、图表） |
| `generated/tokens.json`：三层完整解析结果 | 渲染层、设计工具、外部脚本 |
| `android/core/.../generated/ZjTokens.kt`：`ZjColorScheme` 浅/深两套、`Space`、`Typography`、`Motion`… | 安卓终端 |

另生成 `generated/CONTRAST.md` 对比度报告。组件层 CSS 变量写成对语义变量的引用，并在 `:root, [data-theme]` 上声明，任何局部 `data-theme` 子树都会按新主题重新解析。

### 3. 规则写成测试

`web/packages/tokens/test/` 强制：分层引用方向；浅深 key 一致；78 项 WCAG 对比度（主/次/弱文字、朱砂文字、状态色对四种面 ≥4.5，墨底白字、朱砂按钮白字、危险按钮白字 ≥4.5，状态徽标叠底后 ≥4.5，焦点环 ≥3）；灰阶蓝通道不高于红绿且极低饱和（暖灰）；禁用 230°–330° 色相（紫、蓝紫）；危险色与朱砂色相差 ≥18°；字重只有 400 / 500；时长 ≤350ms；浅色阴影透明度 ≤6%、深色无阴影；朱砂只出现在发布按钮与选中指示两处组件 token；Tailwind 只生成 token 类名（`bg-red-500`、`p-5`、`rounded-xl`、`font-bold`、`md:` 都不生成）。

### 4. 配色定稿（相对初稿的微调）

| 角色 | 初稿 | 定稿 | 原因 |
| --- | --- | --- | --- |
| 深色侧栏 / 页面 / 卡片 / 抬起 | #0E0E0F / #141415 / #1A1A1C / #232325 | #0F0F0E / #151514 / #1B1B1A / #242422 | 初稿蓝通道偏高，是冷灰；改为一丝暖调（宣纸与墨） |
| 浅色主文字（墨） | #161616 | #171715 | 纯中性灰改暖 |
| 浅色弱文字 | #75756F | #6D6D68 | 在抬起面上只有 4.06:1，压暗到 ≥4.5 |
| 深色弱文字 | #85857F | #8B8B85 | 在抬起面上 4.23:1，提亮 |
| 浅色成功 / 警告 | #16834A / #B26B00 | #157D47 / #9D5E00 | 4.20 / 3.68:1，压暗到 ≥4.5 |
| 深色朱砂（文字、指示） | #D9603F | #DB6848 | 在抬起面上 4.25:1，提亮 |
| 深色朱砂按钮底 | （同上） | #C0462C | 白字在 #D9603F 上只有 3.69:1；按钮底单独取更深的一档 |
| 危险 浅 / 深 | #C62F2F / #E5484D | #C62F48 / #E85A6D | 初稿与朱砂色相只差 10° / 15°，向绛红移到 20° / 21° |
| 深色 subtle 底 | 12% | 8% | 12% 时朱砂、危险徽标叠底后 4.32 / 4.33:1 |

结果：78 项全部达标，最紧的是深色选中态（浅朱砂底上的朱砂字）4.56:1、深色危险徽标 4.59:1，详见 `generated/CONTRAST.md`。朱砂只用于发布按钮、当前选中、"您在这里"、关键数字；主操作按钮是墨底白字（深色主题下为宣纸底墨字）；焦点环用墨色，不占用朱砂；危险状态在组件里永远配图标与文字。

### 5. 字体：Geist + 思源黑体子集（不是 HarmonyOS Sans SC）

最初计划中文用 HarmonyOS Sans SC。核对其许可协议后：可免费商用、可嵌入，但只授权分发**未修改**的副本，第 2 条明确"不得对字体或其任何组件做任何修改"。子集化与转 woff2 都是修改；不做子集则每个字重都是数 MB 的完整中文字体，网页不可接受。
因此中文改用思源黑体 Noto Sans SC（SIL OFL 1.1，允许子集化）：实例化为 400 / 500 两个静态字重，子集为 GB2312 一级 3755 字 + 标点、序号、全角、拼音字母 + 产品用字（共 4205 字），每个约 560 KB，`unicode-range` 限定。西文与数字用 Geist，等宽用 Geist Mono（OFL，原样分发）。字体栈 Geist 在前，子集外的字回退系统字体（HarmonyOS Sans SC → PingFang SC → 微软雅黑）。`font-display: swap`，全局 `tabular-nums`，禁止伪粗体。

### 6. 动效：一条曲线，弹簧只给"手感"

`web/packages/motion` 以 Motion 14 的 transition / variants 导出（motion 为 peerDependency，只引类型）：简单 UI 全部是 `cubic-bezier(0.22, 1, 0.36, 1)` 的 tween（按压 120、悬停 160、菜单 200、进场与布局 320ms，上限 350ms）；弹簧只给拖拽（380/34，阻尼比 0.87）、面板（380/38）、共享元素（380/36），阻尼比 ≥0.85、过冲 <1%；列表编排间隔 40ms、第 6 项起不再递增；进场位移 6–12px，按压缩放 0.97–0.98；减弱动效下去掉全部变换与编排延迟，只剩 160ms 淡入淡出。

## 取舍

- **得到**：两端同源，色值改一处、五处同步，CI 防止忘了生成；审美约束（暖灰、不准紫、不准 800 字重、不准过冲）变成会失败的测试，不依赖评审记忆；Tailwind 在 admin 里只剩 token，乱写的类名根本不生效；对比度每次改色都有报告。
- **代价**：
  - 自研生成器（约 1000 行 TS）要自己维护，不像 Style Dictionary 有现成生态；但我们的需求（Tailwind 4 `@theme`、Compose 风格 Kotlin、分层校验、对比度清单）本来就要写定制格式化器，自研更直接，也没有额外依赖。
  - 源文件是 JSON，没有类型提示；靠 `buildModel` 的引用校验和测试兜底，写错引用 `pnpm gen` 会直接报错。
  - Tailwind 类名与语义 token 一一对应，会出现 `text-text-primary` 这样不够优雅的写法；换来的是检索与审查简单，不起别名。
  - 任意值（`p-[13px]`）Tailwind 总能生成，`--*: initial` 拦不住，需要 D5 起加检查脚本。
  - 中文字体不是最初计划的鸿蒙黑体，字形略有差异；子集外的生僻字会以系统字体显示（字形不统一，可往 `extra-chars.txt` 补）。仓库多了约 1.3 MB 字体文件。
  - 深色模式下朱砂文字、按钮底是两档不同的颜色（#DB6848 / #C0462C），组件要用对语义 key（`accent.primary` 写字和指示，`accent.fill` 做底）。
  - Kotlin 产物已随安卓 `:core` 一起编译，包名固定为 `com.zhijing.core.generated`。
- **没选**：
  - Style Dictionary / Tokens Studio 等现成工具链：见上，需要的格式都得定制，引入依赖不划算。
  - 直接用 Tailwind 默认调色板加约定：约定挡不住 `bg-blue-500`，深色模式也要每处写 `dark:`。
  - CSS-in-JS 运行时主题：多一层运行时开销，安卓端也用不上。
  - HarmonyOS Sans SC 子集：许可不允许（见第 5 条）；原样内置完整字体只在终端可以考虑，届时须按协议在软件中显著声明并保留协议文本。
