# @zhijing/package-build · 内容包打包

从数据库生成签名内容包（目录与 zip）、差分包与开发密钥。格式、字段与测试夹具见 [docs/内容包格式.md](../../../docs/内容包格式.md)。

```bash
pnpm --filter @zhijing/package-build start keygen
pnpm --filter @zhijing/package-build start build --project <ID> --out <目录> --zip <文件>
pnpm --filter @zhijing/package-build start delta --base <旧包> --target <新包> --out <差分 zip>
```

发布服务走 `@zhijing/pack` 的 `collectPackage`，与本工具的 `buildPackage` 共用同一套规则。
