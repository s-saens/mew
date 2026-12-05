#!/usr/bin/env bash
set -euo pipefail

fail() { printf '[mew] %s\n' "$*" >&2; exit 1; }

[ "$(uname -o 2>/dev/null)" = Android ] && command -v pkg >/dev/null 2>&1 ||
  fail 'Run this installer in native Termux on Android.'

case "${PREFIX:-}" in
  /*) ;;
  *) fail 'Termux PREFIX is missing or is not an absolute path.' ;;
esac
bin="$PREFIX/bin"
launcher="$bin/mew"
launcher_marker='# Mew Termux launcher'
check_launcher() {
  if [ -e "$launcher" ] || [ -L "$launcher" ]; then
    [ ! -L "$launcher" ] && [ -f "$launcher" ] && [ "$(sed -n '2p' "$launcher")" = "$launcher_marker" ] ||
      fail "Preserving an existing command: $launcher"
  fi
}
check_launcher
[ -x "$bin/bash" ] && [ -w "$bin" ] || fail "Termux needs a writable command directory and Bash in $bin."

resolve_latest_tag() {
  local final_url tag
  final_url=$(curl -fsSL --head --proto '=https' --proto-redir '=https' \
    --tlsv1.2 --retry 3 --connect-timeout 15 --max-time 30 \
    --output /dev/null --write-out '%{url_effective}' \
    'https://github.com/s-saens/mew/releases/latest') ||
    fail 'Could not determine the latest Mew release. Set MEW_INSTALL_VERSION=<version> to install a specific release.'
  final_url="${final_url%%\?*}"
  final_url="${final_url%%#*}"
  case "$final_url" in
    https://github.com/s-saens/mew/releases/tag/*) tag="${final_url#https://github.com/s-saens/mew/releases/tag/}" ;;
    *) fail 'Could not resolve the latest Mew release tag. Set MEW_INSTALL_VERSION=<version> to install a specific release.' ;;
  esac
  printf '%s\n' "$tag"
}

if [ -n "${MEW_INSTALL_VERSION:-}" ]; then
  case "$MEW_INSTALL_VERSION" in
    v*) release_tag="$MEW_INSTALL_VERSION"; version="${MEW_INSTALL_VERSION#v}" ;;
    mew-termux-v*) release_tag="$MEW_INSTALL_VERSION"; version="${MEW_INSTALL_VERSION#mew-termux-v}" ;;
    *) version="$MEW_INSTALL_VERSION"; release_tag="v$version" ;;
  esac
else
  release_tag=$(resolve_latest_tag)
  case "$release_tag" in
    v*) version="${release_tag#v}" ;;
    mew-termux-v*) version="${release_tag#mew-termux-v}" ;;
    *) fail "Unsupported Mew release tag: $release_tag" ;;
  esac
fi

printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$' ||
  fail "Invalid MEW_INSTALL_VERSION: $version"

release_url="https://github.com/s-saens/mew/releases/download/$release_tag"
install_dir="$HOME/.local/opt/mew-termux-$version"
legacy_dir="$HOME/.local/opt/mew-termux-0.1.7"

mkdir -p -- "$(dirname -- "$install_dir")"
# Serialize setup across versions because settings and the public launcher are shared.
lock="$legacy_dir.lock"
mkdir -- "$lock" 2>/dev/null || fail "Installation is locked. If the installer has stopped, remove: $lock"
cleanup() {
  if [ -n "${launcher_temp:-}" ]; then rm -rf -- "$launcher_temp"; fi
  rm -rf -- "$lock"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

checksums_file="$lock/SHA256SUMS"
curl -fsSL --proto '=https' --proto-redir '=https' --tlsv1.2 --retry 3 --connect-timeout 15 --max-time 60 \
  --output "$checksums_file" "$release_url/SHA256SUMS" ||
  fail "Could not download SHA256SUMS for Mew $version."

checksum=$(awk '$2 == "mew-source.tar.gz" || $2 == "*mew-source.tar.gz" {print $1}' "$checksums_file")
[ "$(printf '%s\n' "$checksum" | grep -c '^[0-9a-fA-F]\{64\}$')" -eq 1 ] ||
  fail "Expected exactly one SHA-256 checksum for mew-source.tar.gz in $release_tag."

if [ ! -e "$install_dir" ] && [ ! -L "$install_dir" ] && [ ! -L "$legacy_dir" ] &&
  [ -f "$legacy_dir/.mew-termux-source" ] && [ "$(cat "$legacy_dir/.mew-termux-source")" = "$checksum" ]; then
  install_dir="$legacy_dir"
fi
marker="$install_dir/.mew-termux-source"

if [ -e "$install_dir" ] || [ -L "$install_dir" ]; then
  [ ! -L "$install_dir" ] && [ -f "$marker" ] && [ "$(cat "$marker")" = "$checksum" ] &&
    [ -f "$install_dir/mew" ] || fail "Preserving an existing installation directory: $install_dir"
else
  printf '[mew] Downloading Mew %s Termux source…\n' "$version" >&2
  archive="$lock/source.tar.gz"
  curl -fsSL --proto '=https' --proto-redir '=https' --tlsv1.2 --retry 3 --connect-timeout 15 --max-time 600 \
    --output "$archive" "$release_url/mew-source.tar.gz"
  printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check --status ||
    fail 'Mew source archive checksum verification failed.'
  mkdir -- "$lock/source"
  tar -xzf "$archive" -C "$lock/source" --strip-components=1
  [ -f "$lock/source/mew" ] && [ -f "$lock/source/package-lock.json" ] ||
    fail 'The Mew source archive is incomplete.'
  printf '%s\n' "$checksum" > "$lock/source/.mew-termux-source"
  mv -nT -- "$lock/source" "$install_dir"
  [ ! -d "$lock/source" ] || fail "Preserving an existing installation directory: $install_dir"
fi

printf '[mew] Running setup in %s\n' "$install_dir" >&2
printf '%s\n' "$version" > "$lock/version"
mv -fT -- "$lock/version" "$install_dir/.mew-install-version"
cd -- "$install_dir"
bash ./mew setup --termux-defaults </dev/null

launcher_temp=$(mktemp -d "$bin/.mew.XXXXXXXX")
printf '#!%s/bash\n%s\nif [ "$#" -eq 0 ]; then set -- start; fi\nexec %q %q "$@"\n' "$bin" "$launcher_marker" "$bin/bash" "$install_dir/mew" > "$launcher_temp/mew"
chmod 755 -- "$launcher_temp/mew"
check_launcher
if [ -e "$launcher" ] || [ -L "$launcher" ]; then
  mv -fT -- "$launcher_temp/mew" "$launcher"
else
  mv -nT -- "$launcher_temp/mew" "$launcher"
  [ ! -e "$launcher_temp/mew" ] || fail "Preserving an existing command: $launcher"
fi
ide_launcher="$bin/mew-ide"
if { [ ! -e "$ide_launcher" ] && [ ! -L "$ide_launcher" ]; } ||
  { [ ! -L "$ide_launcher" ] && [ -f "$ide_launcher" ] && [ "$(sed -n '2p' "$ide_launcher")" = "$launcher_marker" ]; }; then
  cp -- "$launcher" "$launcher_temp/mew-ide"
  chmod 755 -- "$launcher_temp/mew-ide"
  mv -fT -- "$launcher_temp/mew-ide" "$ide_launcher"
else
  printf '[mew] Preserving an existing command: %s; use mew instead.\n' "$ide_launcher" >&2
fi
printf '[mew] Run mew start | mew status | mew stop (or mew-ide ...), or mew help for commands.\n' >&2
