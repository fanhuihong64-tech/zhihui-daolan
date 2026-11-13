# 知径 admin 镜像：后台静态站点 + Caddy（自动 HTTPS、反向代理 /v1 到 api）。
# 构建上下文是 web/：docker build -f infra/docker/admin/Dockerfile .
FROM node:26-trixie-slim AS build
ARG APP_VERSION=0.0.0-dev
# 构建提交：后台左下角显示（apps/admin/src/shell/build-info.ts）；源码包没有 .git，靠这个参数或版本号里的 dev-<提交>
ARG GIT_SHA=unknown
ENV CI=true VITE_APP_VERSION=${APP_VERSION} VITE_BUILD_COMMIT=${GIT_SHA}
# Node 25 起官方镜像不再自带 corepack：直接装与 web/package.json packageManager 一致的 pnpm
ARG PNPM_VERSION=12.18.0
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm turbo run build --filter=@zhijing/admin

FROM caddy:2-alpine
ARG APP_VERSION=0.0.0-dev
ARG GIT_SHA=unknown
COPY --from=build /app/apps/admin/dist /srv/admin
COPY infra/docker/admin/Caddyfile /etc/caddy/Caddyfile
EXPOSE 8443 443
LABEL org.opencontainers.image.title="zhijing-admin" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.version="${APP_VERSION}"
