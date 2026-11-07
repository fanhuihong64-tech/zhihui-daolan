# @zhijing/storage · 对象存储抽象

一个接口（`ObjectStorage`：`put` / `get` / `head` / `delete`），两种驱动，语义一致：不存在时 `get` / `head` 返回 `null`，`put` 覆盖同名对象，元数据只有 `contentType` 与 `byteSize`。

| 驱动                  | 用途                                                | 配置                                                                                           |
| --------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `FsObjectStorage`     | 本地开发、私有化单机（可选）                        | `STORAGE_DRIVER=fs`（默认），`STORAGE_DIR`（默认 `web/.data/objects`）                         |
| `S3ObjectStorage`     | MinIO / Silo、阿里云 OSS、腾讯云 COS 等 S3 兼容服务 | `STORAGE_DRIVER=s3`，`S3_ENDPOINT`、`S3_BUCKET`、`S3_REGION`、`S3_ACCESS_KEY`、`S3_SECRET_KEY` |
| `MemoryObjectStorage` | 单元测试                                            | —                                                                                              |

- `createObjectStorage(process.env)` 按环境变量选驱动。
- S3 驱动用路径风格寻址与 SigV4 签名（`sigv4.ts`，原生 `fetch`，无第三方依赖），签名实现用 AWS 官方示例做了单测。
- 对象 key 只允许 S3 推荐的安全字符，禁止绝对路径与 `.` / `..` 段；文件系统驱动另把元数据写在 `<key>.zjmeta.json`，写入先写临时文件再改名。
