# 知径 Edge 朗读边车：社区库 edge-tts 包成内网 HTTP 服务（见 README.md）。
# 构建上下文是本目录：docker build -t zhijing-tts-edge web/services/tts-edge
# 接口失效时重建本镜像（--no-cache 拉最新 edge-tts）即可，api 不用发版。
FROM python:3.13-slim-trixie
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOST=0.0.0.0 PORT=8790
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py .
RUN useradd --system --uid 10001 tts
USER tts
EXPOSE 8790
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request,sys;sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8790/healthz',timeout=2).status==200 else 1)"
CMD ["python", "server.py"]
