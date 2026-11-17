# @zhijing/h5 · 扫码带走手机页

Vite 构建的轻量 H5（无框架）：游客扫终端上的码，打开 `/t/<token>` 看点位详情、听讲解、看路线。底图 MapLibre GL JS 按需加载，首屏保持在 60 KB gzip 以内。

```bash
pnpm dev     # http://127.0.0.1:4473/t/<token>，/v1 代理到 ZJ_API_URL
pnpm build
pnpm test:e2e --grep @h5
```

短链与带走文件由 api 的 `takeaways` 模块生成，接口只经后台同域入口或本页 Caddy 反代。
