#!/bin/sh
set -eu
case $(uname -s) in
 Darwin) os=darwin ;;
 Linux) os=linux ;;
 *) echo "Use install.ps1 on Windows." >&2; exit 1 ;;
esac
case $(uname -m) in
 arm64|aarch64) arch=arm64 ;;
 x86_64|amd64) arch=x64 ;;
 *) echo "Use Bun from source on this architecture." >&2; exit 1 ;;
esac
bin=${TYT_BIN:-"$HOME/.local/bin"}
out=$bin/tyt
if [ -e "$out" ] && [ ! -f "$out.managed" ]; then
  echo "Existing $out was left untouched. Choose another TYT_BIN." >&2
  exit 1
fi
mkdir -p "$bin"
tmp=$(mktemp "$bin/.tyt.XXXXXX")
trap 'rm -f "$tmp"' EXIT
url="https://github.com/fire17/tyt/releases/latest/download/tyt-$os-$arch"
curl -fsSL "$url" -o "$tmp"
want=$(curl -fsSL "$url.sha256")
if command -v shasum >/dev/null; then
  got=$(shasum -a 256 "$tmp" | cut -d ' ' -f 1)
else
  got=$(sha256sum "$tmp" | cut -d ' ' -f 1)
fi
[ "$want" = "$got" ] || { echo "Checksum mismatch" >&2; exit 1; }
chmod 755 "$tmp"
"$tmp" --version
mv "$tmp" "$out"
printf '%s\n' 'tyt installed via install.sh' > "$out.managed"
printf 'Installed %s. Run %s examples to start.\n' "$out" "$out"
case ":$PATH:" in *":$bin:"*) ;; *) echo "Add $bin to PATH for the short command." ;; esac
printf 'To uninstall remove %s and %s.managed.\n' "$out" "$out"
printf '%s\n' 'Helpers install when needed. Run tyt doctor to check them now.'
