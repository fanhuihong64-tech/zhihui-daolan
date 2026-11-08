# 知径 h5 镜像：扫码带走手机页（静态）+ Caddy（/v1/takeaways 反代到 api）。
# 构建上下文是 web/：docker build -f infra/docker/h5/Dockerfile .
FROM node:26-trixie-slim AS build
ARG APP_VERSION=0.0.0-dev
ENV CI=true VITE_APP_VERSION=${APP_VERSION}
ARG PNPM_VERSION=12.18.0
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm turbo run build --filter=@zhijing/h5

FROM caddy:2-alpine
ARG APP_VERSION=0.0.0-dev
ARG GIT_SHA=unknown
COPY --from=build /app/apps/h5/dist /srv/h5
COPY infra/docker/h5/Caddyfile /etc/caddy/Caddyfile
EXPOSE 80
LABEL org.opencontainers.image.title="zhijing-h5" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.version="${APP_VERSION}"
