#!/bin/sh
# Starts an image the way people do and checks it works: docker/test.sh <image> <agents|server>
set -eu
image=$1 kind=$2 name="worklyn-test-$2" volume="worklyn-test-$2"
clean() { docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm "$volume" >/dev/null 2>&1 || true; }
shared=
trap 'clean; rm -rf "$shared"' EXIT
clean
# With a folder of another user shared from the computer, like people do with their own project.
shared=$(mktemp -d)
(cd "$shared" && git init -q -b main \
  && git -c user.name=acme -c user.email=acme@example.com commit -q --allow-empty -m first)
chmod -R a+rX "$shared"
host=$(cygpath -m "$shared" 2>/dev/null || echo "$shared")
run() {
  docker run -d --name "$name" -p 127.0.0.1::5690 -v "$volume:/data" -v "$host:/projects/my-app" "$image" >/dev/null
}
healthy() {
  for _ in $(seq 1 60); do
    port=$(docker port "$name" 5690 | head -1 | sed 's/.*://')
    curl -sf "http://127.0.0.1:$port/api/health" | grep -q '"status":"ok"' && return 0
    sleep 1
  done
  docker logs "$name"; echo "Not healthy" >&2; exit 1
}
in_it() { docker exec "$name" "$@"; }

run; healthy
curl -sf "http://127.0.0.1:$port/" | grep -q '<div id="root">'
docker logs "$name" 2>&1 | grep -q '#setup='
[ "$(in_it id -u)" != 0 ]
in_it git config --global user.name acme
in_it git clone -q /projects/my-app /tmp/my-app
in_it sh -c 'touch /data/projects/x'

if [ "$kind" = agents ]; then
  in_it sh -c 'gh --version && rg --version && python3 --version && make --version' >/dev/null
  # OpenCode stands for all of them: installed without root, found by Worklyn, kept.
  in_it add-ai opencode
  in_it worklyn doctor | grep -q OpenCode
else
  in_it sh -c '! command -v add-ai'
fi

# An update: a new container on the same volume keeps everything.
docker rm -f "$name" >/dev/null; run; healthy
[ "$(in_it git config --global user.name)" = acme ]
[ "$kind" = server ] || in_it worklyn doctor | grep -q OpenCode
echo "$image ($kind) works"
