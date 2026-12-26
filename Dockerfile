# Worklyn in a container. Two images come from this file:
#
#   docker build -t worklyn .                          server and agents (the published `latest`)
#   docker build -t worklyn:server --target server .   server only; agents run on other machines
#
#   docker run -d --name worklyn -p 127.0.0.1:5690:5690 -v worklyn-data:/data worklyn
#   docker logs worklyn                       the one-time Setup link
#   docker exec -it worklyn add-ai claude     add a coding AI and sign in to it

# ---- build: compile the monorepo and pack the publishable package ----
# On the builder's own platform: the package is the same JavaScript for every one.
FROM --platform=$BUILDPLATFORM node:24-slim AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build && node scripts/release.mjs

# ---- server only ----
FROM node:24-slim AS server
LABEL org.opencontainers.image.title="Worklyn" \
  org.opencontainers.image.description="Supervised AI software teams: agents plan, build and test, you approve" \
  org.opencontainers.image.source="https://github.com/worklyn-ai/worklyn" \
  org.opencontainers.image.url="https://www.worklyn.team" \
  org.opencontainers.image.licenses="Apache-2.0"
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git openssh-client tini \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/release/worklyn/worklyn-*.tgz /tmp/worklyn.tgz
RUN npm install --global --no-audit --no-fund /tmp/worklyn.tgz \
  && rm -rf /tmp/worklyn.tgz /root/.npm \
  && mkdir -p /data && chown node:node /data \
  && chown root:root /home/node \
  && git config --system --add safe.directory '*'
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/worklyn-entrypoint

# A folder shared from the computer belongs to another user, which git refuses by default. Only
# one user works in this container, so git accepts it (safe.directory above).
# HOME is in the volume too: git settings and sign-ins survive an update. The image's own home
# folder is closed above, so nobody keeps a project where the next update removes it.
ENV WORKLYN_DOCKER=1 \
    WORKLYN_HOST=0.0.0.0 \
    WORKLYN_PORT=5690 \
    WORKLYN_DATA_DIR=/data \
    WORKLYN_LOCAL_WORKER=false \
    WORKLYN_KEEP_AWAKE=false \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    HOME=/data/home
VOLUME ["/data"]
EXPOSE 5690
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.WORKLYN_PORT}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# tini cleans up after the programs agents start.
ENTRYPOINT ["tini", "--", "worklyn-entrypoint"]
CMD ["worklyn", "start", "--no-open"]

# ---- server and agents (the default) ----
FROM server AS agents
USER root
# What agents usually need to build and test a project.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    build-essential curl gh jq less procps python3 python3-venv ripgrep unzip \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable
COPY --chmod=755 docker/add-ai.sh /usr/local/bin/add-ai
# add-ai (and npm install -g) puts programs in the volume, without root.
ENV WORKLYN_LOCAL_WORKER=true \
    NPM_CONFIG_PREFIX=/data/tools \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PATH=/data/tools/bin:/data/home/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
USER node
