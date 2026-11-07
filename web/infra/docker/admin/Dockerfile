# 知径 admin 镜像：后台静态站点 + Caddy（自动 HTTPS、反向代理 /v1 到 api）。
# 构建上下文是 web/：docker build -f infra/docker/admin/Dockerfile .
FROM node:26-trixie-slim AS build
ARG APP_VERSION=0.0.0-dev
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true VITE_APP_VERSION=${APP_VERSION}
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm turbo run build --filter=@zhijing/admin

FROM caddy:2-alpine
ARG APP_VERSION=0.0.0-dev
ARG GIT_SHA=unknown
COPY --from=build /app/apps/admin/dist /srv/admin
COPY infra/docker/admin/Caddyfile /etc/caddy/Caddyfile
EXPOSE 80 443
LABEL org.opencontainers.image.title="zhijing-admin" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.version="${APP_VERSION}"
