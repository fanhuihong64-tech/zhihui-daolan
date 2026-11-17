# api 镜像

业务 API（Fastify）的运行时镜像，同时带数据库命令行与数据集导入工具：同一个镜像既能跑服务，也能 `compose run api node /app/packages/db/src/cli.ts …` 做迁移、首次安装或导入。构建上下文是 `web/`。
