# 知径 api 镜像：业务 API（Fastify）+ 数据库命令行（迁移、首次安装）+ 数据集导入工具。
# 构建上下文是 web/：docker build -f infra/docker/api/Dockerfile .
# 同一个镜像既跑服务（默认命令），也跑一次性任务（compose run api node packages/db/src/cli.ts …）。
FROM node:26-trixie-slim AS build
ENV CI=true
# Node 25 起官方镜像不再自带 corepack：直接装与 web/package.json packageManager 一致的 pnpm
ARG PNPM_VERSION=12.18.0
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm turbo run build --filter=@zhijing/api... \
 && pnpm store prune

FROM node:26-trixie-slim
ARG APP_VERSION=0.0.0-dev
ARG GIT_SHA=unknown
ENV NODE_ENV=production APP_VERSION=${APP_VERSION} HOST=0.0.0.0 PORT=3000
WORKDIR /app
# 媒体库与语音管线：ffmpeg/ffprobe 转码、读时长
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*
# 整个工作区（含 node_modules）：db 命令行与数据集导入直接用 Node 运行 TS 源码，需要源码与依赖
COPY --from=build --chown=node:node /app /app
USER node
WORKDIR /app/apps/api
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# instrument.js 在 OTEL_TRACES_EXPORTER 未设置时什么都不做
CMD ["node", "--import", "./dist/observability/instrument.js", "dist/server.js"]
LABEL org.opencontainers.image.title="zhijing-api" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.version="${APP_VERSION}"
