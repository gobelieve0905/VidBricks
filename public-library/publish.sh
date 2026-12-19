#!/bin/bash
set -eo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
node build.mjs "$tmp/site"
cmp catalog-public.txt "$tmp/site/library/v1/catalog.pem"
COPYFILE_DISABLE=1 tar --no-xattrs -C "$tmp/site" -cf - . | ssh -o BatchMode=yes astrbot-server 'set -e
root=/srv/apps/vidbricks-library
sudo mkdir -p "$root"
cd "$root"
release=$(sudo mktemp -d release.XXXXXXXX)
sudo tar -xf - -C "$release" --no-same-owner
sudo chmod -R a+rX "$release"
sudo ln -s "$release" "$release.next"
sudo mv -Tf "$release.next" site
curl -fsS http://127.0.0.1:18788/library/v1/catalog.json >/dev/null
systemctl is-active vidbricks-library nginx
sudo docker ps --format "{{.Status}}"'
