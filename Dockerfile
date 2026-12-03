FROM docker.io/oven/bun:1.4-slim@sha256:cb3bbbb08e13a4a2ff400f24c7a2a1d5efa83f6ef8544d52d95a519631e2fc61

LABEL org.opencontainers.image.title="taste-engine" \
      org.opencontainers.image.description="Zero-dependency Personal Taste Ledger, Quiet Room Rorschach calibration studio, held-out validator, and privacy-tiered TASTE.md compiler." \
      org.opencontainers.image.source="https://github.com/opensquash/taste-engine" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app

COPY package.json bunfig.toml tsconfig.json ./
COPY schemas/ ./schemas/
COPY src/ ./src/
COPY scripts/ ./scripts/
COPY LICENSE ./

RUN mkdir -p /data && chown -R 1000:1000 /app /data

USER 1000:1000

ENV HOST=127.0.0.1 \
    PORT=3000 \
    DATA_DIR=/data

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bun", "run", "scripts/healthcheck.ts", "--url", "http://127.0.0.1:3000/healthz"]

ENTRYPOINT ["bun", "run", "src/cli.ts"]
CMD ["demo", "--json"]
