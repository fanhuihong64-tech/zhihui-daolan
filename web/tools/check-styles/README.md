# @zhijing/check-styles · 样式守门

`pnpm lint:styles` 调用：扫描 admin / ui 的类名与样式，禁止 Tailwind 任意值、裸色值、`transition-all`、`hover:scale`、粗字重、大写宽字距等 unslop 列出的写法。规则改动要有正反例测试。
