#!/usr/bin/env bash
# Turns a bare Ubuntu container, run as root on a GitHub-hosted runner, into what a job needs. The oldest supported
# Ubuntu sets the glibc and WebKitGTK floor of the Debian package, and GitHub drops its runner images first
# (https://github.com/actions/runner-images/issues/14254), so the workflows use its container image instead.
# Kept out of desktop/, where every changed file offers users an update. Each job first runs apt-get update and installs git
# for its checkout, so the package lists are there.
#   build  the Tauri build dependencies and Rust
#   test   a `runner` user with sudo, as on GitHub's own images, a system bus and the tools the package tests call
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
# The workspace belongs to the runner's user and the container runs as root, which git refuses otherwise.
git config --global --add safe.directory "$GITHUB_WORKSPACE"

case "$1" in
build)
	apt-get install -y --no-install-recommends build-essential curl file pkg-config \
		libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev
	curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
	echo "$HOME/.cargo/bin" >>"$GITHUB_PATH"
	;;
test)
	apt-get install -y --no-install-recommends dbus iptables openssl procps python3 sudo
	useradd --create-home --uid 1001 runner
	echo 'runner ALL=(ALL) NOPASSWD: ALL' >/etc/sudoers.d/runner
	install -d -o runner -g runner -m 700 /run/user/1001
	mkdir -p /run/dbus
	dbus-daemon --system --fork
	;;
*)
	echo "Expected build or test, not $1." >&2
	exit 2
	;;
esac
