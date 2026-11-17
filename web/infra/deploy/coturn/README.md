# coturn（可选 TURN 中继）

现场求助通话直连不通时的中继。`entrypoint.sh` 按环境变量生成本地配置，`turnserver.conf.template` 是模板；compose 用 `--profile turn` 启动，`.env` 填 `TURN_SECRET`、`TURN_REALM`、`TURN_URLS` 与端口范围。见 [docs/现场求助与通话.md](../../../../docs/现场求助与通话.md) §5。
