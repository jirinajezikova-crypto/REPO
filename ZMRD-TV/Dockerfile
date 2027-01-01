FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY bridge.py check.py /app/
USER 65534:65534
ENTRYPOINT ["/usr/bin/python3","-B","-u","/app/bridge.py"]
