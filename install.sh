#!/bin/bash
# Builds T3 Code's web UI with the add-ons in features/ and puts it in dist/.
#   ./install.sh                      build with this machine's saved choice (all, the first time)
#   ./install.sh skipper pr-threads   choose the add-ons for this machine
#   ./install.sh all                  go back to every add-on
#   T3_VERSION=0.1.17 ./install.sh    build for a version other than the installed app's
set -euo pipefail
cd "$(dirname "$0")"
root=$PWD
src=$root/.t3code # Owned by this script: every run resets it. Never edit code there.

fail() { echo "error: $*" >&2; exit 1; }

if [ $# -gt 0 ]; then
  if [ "$1" != all ]; then
    for name in "$@"; do
      [ -f "features/$name/mount.patch" ] || fail "no add-on called '$name'. Available: $(ls features | tr '\n' ' ')"
    done
    printf '%s\n' "$@" > .features
  else
    rm -f .features
  fi
fi
if [ -f .features ]; then features=$(cat .features); else features=$(ls features); fi

version=${T3_VERSION:-}
if [ -z "$version" ]; then
  shopt -s nullglob
  apps=("/Applications/T3 Code"*.app "$HOME/Applications/T3 Code"*.app)
  [ ${#apps[@]} -gt 0 ] || fail "T3 Code is not in Applications. Set T3_VERSION to the version in About T3 Code."
  [ ${#apps[@]} -eq 1 ] || fail "found more than one T3 Code app. Set T3_VERSION to the version of the one you use."
  version=$(plutil -extract CFBundleShortVersionString raw "${apps[0]}/Contents/Info.plist")
fi
echo "==> T3 Code $version with: $(echo $features)"

[ -d "$src/.git" ] || git init -q "$src"
git -C "$src" fetch -q --depth 1 https://github.com/pingdotgg/t3code.git "refs/tags/v$version" ||
  fail "could not get T3 Code v$version from GitHub."
git -C "$src" -c advice.detachedHead=false checkout -qf FETCH_HEAD
git -C "$src" clean -fdq

for name in $features; do
  echo "==> Adding $name"
  cp -R "features/$name/files/." "$src/"
  git -C "$src" apply "$root/features/$name/mount.patch" ||
    fail "$name does not fit T3 Code $version yet. Its mount.patch needs updating; your current build is untouched."
done

echo "==> Installing dependencies (slow the first time)"
cd "$src"
if command -v vp >/dev/null; then
  vp i
elif command -v pnpm >/dev/null; then
  pnpm install --frozen-lockfile
else
  fail "needs Vite+. Install it with: curl -fsSL https://vite.plus | bash"
fi

echo "==> Building"
(cd apps/web && ../../node_modules/.bin/vp build)
[ -f apps/web/dist/index.html ] || fail "the build produced no index.html."

# Swap whole folders so the app never loads a half-copied build.
cd "$root"
rm -rf dist.next dist.old
cp -R "$src/apps/web/dist" dist.next
[ ! -d dist ] || mv dist dist.old
mv dist.next dist
rm -rf dist.old

echo
echo "Done. First time on this Mac: in T3 Code choose View > Use Custom Frontend..., paste"
echo "  $root/dist"
echo "and choose Trust and Use. After that, T3 Code reloads by itself when you rebuild."
