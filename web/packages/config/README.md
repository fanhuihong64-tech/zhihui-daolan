# @zhijing/config

全仓共享配置，不需要构建。

- `tsconfig.base.json`：strict + `noUncheckedIndexedAccess`，ESM（`nodenext`），默认不产出（用于类型检查）。
- `tsconfig.lib.json`：在 base 上开启产出 `.js` + `.d.ts` + sourcemap，供各包 `tsconfig.build.json` 继承。
- `vitest`：`defineTestConfig(overrides)`，测试统一放在包内 `test/**/*.test.ts`。

```jsonc
// packages/xxx/tsconfig.json
{ "extends": "@zhijing/config/tsconfig.base.json", "include": ["src", "test"] }
```
