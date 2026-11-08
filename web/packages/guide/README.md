# @zhijing/guide · 导览问答与知识检索

后台「问答试验台」、服务端知识库检索与终端「空间 AI 向导」（Kotlin 移植）共用的一套规则。**不依赖任何模型**：
没有嵌入提供方时只用关键词，没有大模型时用规则回答；接上以后是融合，不是替换。选型见 [ADR-007](../../../docs/adr/ADR-007-知识库检索与中文切词.md)。

| 模块         | 内容                                                                                                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------- |
| `text.ts`    | 归一化、检索切词（汉字二元 + 拼音词、假名 / 韩文二元、拉丁按词）、问句语种粗判、匹配单位（汉字 → 拼音音节）       |
| `bm25.ts`    | BM25 分量公式、内存索引（终端离线检索与单测）、RRF 融合、命中片段高亮                                             |
| `chunk.ts`   | 文档切块：Markdown 按标题、纯文本按段落，超长段落按句子切，块不重叠                                               |
| `lexicon.ts` | 中英日韩关键词表：设施类别（对应 `ic_poi_*` 图标）、句式提示词、回答模板、「也可以这样问」                        |
| `engine.ts`  | `answerQuestion(question, ctx)`：理解 → 找点位 / 路线 / 检索 → 结构化回答（文本 + 点位 + 路线 + 来源 + 判定过程） |

```ts
import { answerQuestion } from '@zhijing/guide'

const answer = await answerQuestion('最近的厕所在哪', {
  pois,                                  // 点位：各语种名、别名、图标、像素坐标
  network: { graph, scale },             // 路网（@zhijing/core 的 RouteGraph）
  here: { slotId, x, y },                // 「您在这里」：设备位
  search: (q, { poiId, lang, limit }) => …, // 知识库检索（服务端混合检索 / 终端本地 BM25）
  llm: null,                             // 大模型适配位（预留）
})
// answer.understanding = { intent: 'facility', facility: { key: 'toilet', word: '厕所' }, place: null, trace: [...] }
// answer.text = '离您最近的厕所是「西侧厕所」，约 500 米，步行约 8 分钟。'
// answer.pois = [{ poiId, role: 'target', meters: 500 }, …最多 3 个]
// answer.route = { poiId, points: [[x, y], …], meters, seconds, hasStairs, accessible }
```

## 意图判定（按顺序）

1. 有「人工 / 工作人员 / staff / 직원…」→ `handoff`，给游客中心路线。
2. 有开放时间类提示词 → `hours`，知识库检索（认出地点时该点位的条目排前）。
3. 有设施类别词，且没有认出具体地点（或认出的那段只是类别词：「厕所」对上「东侧厕所」）→ `facility`：
   同类点位（点位或类型的 `iconKey`，其次类型名）按路网代价排序，取最近 3 个，路线到第一个；
   有无障碍提示词且找厕所时只取无障碍厕所；没有这类点位时说「这张导览图上还没有标出…」并给游客中心路线。
4. 认出了具体地点 → 有介绍类提示词时 `intro`（检索 + 路线），否则 `goto`（路线）。
5. 其余 → `knowledge`：检索结果里命中词覆盖问句检索词 ≥ 30%（或向量相似度 ≥ 0.55）才算够相关；不够 → `unknown` 兜底。

无障碍提示词（轮椅、婴儿车、车椅子、휠체어…）只让路线改走无台阶；没有无台阶路线时退回普通路线并说明。

地名匹配：问句先去掉句式提示词和虚词，与每个点位的各语种名、别名比「最长公共连续单位串」（汉字按拼音音节比，所以同音错别字也能对上，
但标为 `homophone` 并降 0.1 分）；对上长度 ≥ 2（单字名要求 1）且占名字一半以上才算。拉丁词 ≥ 5 个字母允许一处拼写错误。
问句里的拉丁串等于中文名的全拼或首字母（`shilijinianguan`、`sljng`）也算，并改用中文回答。

## Kotlin 移植

终端（`android/core`）照抄下面这些，算法和常量不能自己改，否则后台试验台看到的和终端答的不一样：

- **切词** `searchTokens`：NFKC + 小写 → 非字母数字当分隔 → 按书写系统分串。汉字串二元（单字串出单字），文档一侧另出 `py_<两字拼音>`；
  假名 / 韩文串二元；拉丁按词，长度 > 3 且以 s 结尾（非 ss）去掉 s；问句一侧拉丁词另出 `py_<词>`。拼音用无声调、ü 写 v
  （安卓可用 pinyin4j 或 ICU `Han-Latin` 转写后去声调，测试向量以本包 `search.test.ts` 为准）。
- **BM25**：k1 = 1.2、b = 0.75，idf = ln(1 + (N − df + 0.5) / (df + 0.5))。终端离线包里每块已存好 `terms` 与 `tf`，直接算。
- **融合**：RRF，k = 60，名次从 0 起：score = Σ 1 / (k + rank + 1)。
- **关键词表** `lexicon.ts`：整份照抄（或构建时导出 JSON 放进内容包）。拉丁词按整词比较、中日韩按去空格子串比较；类别词取最长命中。
- **路线**：`@zhijing/core` 的 `planRoute`（终端已有同一套 A* 与台阶惩罚）。
- **回答结构**：`GuideAnswer` 与服务端 `/v1/projects/{id}/knowledge/ask` 的返回同形，界面只认这个结构。
- **测试**：把 `engine.test.ts` 的 50 条问句与 `fixtures.ts` 的测试园区搬到 Kotlin 单测，期望结果逐条一致。

## 大模型适配位

`GuideLlmAdapter.compose({ question, lang, answer })` 返回改写后的文字或 `null`。接入后：点位、路线、来源仍取规则结果，
只替换 `text`，`provider` 记为 `rules+llm`；适配器出错或超时保留规则回答。服务端 M4 接入云端模型时实现这个接口。
