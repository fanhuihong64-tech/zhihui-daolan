#!/bin/sh
# coturn 启动入口：校验环境变量，把 turnserver.conf.template 的占位换成实际值写到 /tmp/turnserver.conf（600），
# 再 exec turnserver。密钥只进配置文件，不出现在命令行与日志里。
set -eu

die() { echo "coturn: $*" >&2; exit 1; }

: "${TURN_SECRET:=}"
[ -n "$TURN_SECRET" ] || die "未设置 TURN_SECRET（与 api 相同的共享密钥，至少 32 位随机串）"
[ "${#TURN_SECRET}" -ge 32 ] || die "TURN_SECRET 太短（至少 32 位）"
[ -n "${TURN_REALM:-}" ] || die "未设置 TURN_REALM（一般填后台域名）"

TURN_PORT=${TURN_PORT:-3478}
TURN_MIN_PORT=${TURN_MIN_PORT:-49160}
TURN_MAX_PORT=${TURN_MAX_PORT:-49260}
for v in "$TURN_PORT" "$TURN_MIN_PORT" "$TURN_MAX_PORT"; do
  case "$v" in '' | *[!0-9]*) die "端口必须是数字：$v" ;; esac
done
[ "$TURN_MIN_PORT" -lt "$TURN_MAX_PORT" ] || die "TURN_MIN_PORT 必须小于 TURN_MAX_PORT"

if [ -n "${TURN_EXTERNAL_IP:-}" ]; then
  TURN_EXTERNAL_IP_LINE="external-ip=$TURN_EXTERNAL_IP"
else
  TURN_EXTERNAL_IP_LINE=""
fi
# 逗号分隔的放行网段，如 192.168.10.0-192.168.10.255
TURN_ALLOWED_PEER_LINES=$(printf '%s' "${TURN_ALLOWED_PEER_IPS:-}" | tr ',' '\n' | sed -e 's/^ *//' -e 's/ *$//' -e '/^$/d' -e 's/^/allowed-peer-ip=/')

export TURN_SECRET TURN_REALM TURN_PORT TURN_MIN_PORT TURN_MAX_PORT TURN_EXTERNAL_IP_LINE TURN_ALLOWED_PEER_LINES

template=${TURN_TEMPLATE:-/etc/coturn/turnserver.conf.template}
out=${TURN_CONFIG:-/tmp/turnserver.conf}
umask 077
# awk 从 ENVIRON 取值，密钥里有 / & \ 等字符也不会被当成替换语法；密钥最后替换，不会被再扫一遍
awk '{
  n = split("TURN_REALM TURN_PORT TURN_MIN_PORT TURN_MAX_PORT TURN_EXTERNAL_IP_LINE TURN_ALLOWED_PEER_LINES TURN_SECRET", keys, " ")
  for (i = 1; i <= n; i++) {
    tag = "@" keys[i] "@"
    rest = $0
    line = ""
    while ((p = index(rest, tag)) > 0) {
      line = line substr(rest, 1, p - 1) ENVIRON[keys[i]]
      rest = substr(rest, p + length(tag))
    }
    $0 = line rest
  }
  print
}' "$template" > "$out"

[ "${TURN_RENDER_ONLY:-}" = "1" ] && exit 0
exec turnserver -c "$out" "$@"
