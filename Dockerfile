# Worklyn server in a container.
#
#   docker build -t worklyn .
#   docker run -p 5690:5690 -v worklyn-data:/data worklyn
#
# The container runs the server, web UI and git mirror. Agents run on workers: machines
# with Claude Code installed and logged in, connected with `npx worklyn worker`. (The
# built-in worker is off here because the image has no Claude Code login.)

# ---- build: compile the monorepo and pack the publishable package ----
FROM node:24-slim AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build && node scripts/release.mjs

# ---- runtime ----
FROM node:24-slim
LABEL org.opencontainers.image.title="Worklyn" \
  org.opencontainers.image.licenses="Apache-2.0"
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/release/worklyn/worklyn-*.tgz /tmp/worklyn.tgz
RUN npm install --global --no-audit --no-fund /tmp/worklyn.tgz && rm /tmp/worklyn.tgz \
  && mkdir -p /data && chown node:node /data

ENV WORKLYN_HOST=0.0.0.0 \
    WORKLYN_PORT=5690 \
    WORKLYN_DATA_DIR=/data \
    WORKLYN_LOCAL_WORKER=false
VOLUME ["/data"]
EXPOSE 5690
USER node
CMD ["worklyn", "start", "--no-open"]
