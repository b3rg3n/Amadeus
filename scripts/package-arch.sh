#!/usr/bin/env bash
# Run after electron-builder --linux dir --x64. Requires bsdtar and zstd.
set -euo pipefail
umask 022
cd "$(dirname "$0")/.."
version=$(node -p 'require("./package.json").version')
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-rc[1-9][0-9]*)?$ ]]
pkgver=${version/-rc/rc}
name=amadeus-$pkgver-1-x86_64.pkg.tar.zst
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
test -x dist/linux-unpacked/amadeus
mkdir -p "$stage"/{opt,usr/bin,usr/share/applications}
cp -a dist/linux-unpacked "$stage/opt/Amadeus"
touch "$stage/opt/Amadeus/resources/pacman"
ln -s /opt/Amadeus/amadeus "$stage/usr/bin/amadeus"
install -Dm644 build/linux.png "$stage/usr/share/icons/hicolor/256x256/apps/amadeus.png"
cat > "$stage/usr/share/applications/amadeus.desktop" <<'EOF'
[Desktop Entry]
Name=Amadeus
Exec=/opt/Amadeus/amadeus %U
Terminal=false
Type=Application
Icon=amadeus
StartupWMClass=Amadeus
Categories=Development;
EOF
(
  cd "$stage"
  cat > .PKGINFO <<EOF
pkgname = amadeus
pkgbase = amadeus
pkgver = $pkgver-1
pkgdesc = Amadeus desktop chat and coding assistant
url = https://github.com/b3rg3n/Amadeus
builddate = $(date +%s)
packager = Amadeus <b3rg3n@users.noreply.github.com>
size = $(du -sb opt usr | awk '{n+=$1} END {print n}')
arch = x86_64
EOF
  printf 'depend = %s\n' alsa-lib at-spi2-core cairo dbus expat glib2 gtk3 libcups libx11 libxcb libxcomposite libxdamage libxext libxfixes libxkbcommon libxrandr mesa nspr nss pango systemd-libs xdg-utils >> .PKGINFO
  owner=(--uid 0 --gid 0 --uname root --gname root)
  bsdtar "${owner[@]}" -czf .MTREE --format=mtree --options='!all,use-set,type,uid,gid,mode,time,size,sha256,link' .PKGINFO opt usr
  bsdtar "${owner[@]}" -cf - .PKGINFO .MTREE opt usr | zstd -T2 -10 -q
) > "dist/$name"
cd dist
sha256sum "$name" > SHA256SUMS-arch.txt
