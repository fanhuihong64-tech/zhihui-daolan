# gateway 镜像

设备网关（Go）的单二进制镜像，用 `CGO_ENABLED=0` 静态编译，运行时只依赖 Redis。构建上下文是 `web/`。
