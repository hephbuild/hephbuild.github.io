#!/bin/sh
# heph installer.
#
#   curl -fsSL https://hephbuild.github.io/install.sh | sh
#
# Environment overrides:
#   HEPH_BIN_NAME  installed binary name   (default: heph)
#   HEPH_BIN_DIR   install directory       (default: $HOME/.local/bin)
#   HEPH_VERSION   release tag to install  (default: latest)
#   HEPH_NO_MODIFY_PATH=1   skip writing to shell rc files
#
# Where `zstd` is on PATH, the zstd-compressed binary (about a quarter of the
# size) is downloaded and decompressed; otherwise, or for a release published
# without one, the uncompressed binary is.

set -eu

REPO="hephbuild/heph-artifacts-v1"
BIN_NAME="${HEPH_BIN_NAME:-heph}"
BIN_DIR="${HEPH_BIN_DIR:-$HOME/.local/bin}"
VERSION="${HEPH_VERSION:-latest}"

# ---- output helpers ---------------------------------------------------------

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
    BOLD="$(printf '\033[1m')"; DIM="$(printf '\033[2m')"
    RED="$(printf '\033[31m')"; GREEN="$(printf '\033[32m')"; RESET="$(printf '\033[0m')"
else
    BOLD=""; DIM=""; RED=""; GREEN=""; RESET=""
fi

info() { printf '%s\n' "$*"; }
note() { printf '%s%s%s\n' "$DIM" "$*" "$RESET"; }
err()  { printf '%serror:%s %s\n' "$RED" "$RESET" "$*" >&2; exit 1; }

# ---- platform detection -----------------------------------------------------

detect_os() {
    case "$(uname -s)" in
        Linux)  echo linux ;;
        Darwin) echo darwin ;;
        *)      err "unsupported OS: $(uname -s)" ;;
    esac
}

detect_arch() {
    case "$(uname -m)" in
        x86_64 | amd64)  echo amd64 ;;
        aarch64 | arm64) echo arm64 ;;
        *)               err "unsupported architecture: $(uname -m)" ;;
    esac
}

OS="$(detect_os)"
ARCH="$(detect_arch)"
ASSET="heph_${OS}_${ARCH}"

# Only these targets are published; fail early with a clear message otherwise.
case "$ASSET" in
    heph_linux_amd64 | heph_linux_arm64 | heph_darwin_arm64) ;;
    *) err "no prebuilt binary for ${OS}/${ARCH}" ;;
esac

# ---- downloader -------------------------------------------------------------

# fetch URL OUT LOG: one download attempt. Sets STATUS to the HTTP status of
# the final response, or 000 when no complete response arrived (DNS, connect,
# TLS, reset, truncated body). The client's own error text goes to LOG.
if command -v curl >/dev/null 2>&1; then
    fetch() {
        STATUS="$(curl -sSL --proto '=https' --tlsv1.2 -o "$2" -w '%{http_code}' "$1" 2>"$3")" && rc=0 || rc=$?
        [ "$rc" -eq 0 ] || STATUS=000
    }
elif command -v wget >/dev/null 2>&1; then
    fetch() {
        if wget -O "$2" "$1" 2>"$3"; then
            STATUS=200
            return
        fi
        # GNU wget: "ERROR 404: Not Found."; BusyBox: "server returned error: HTTP/1.1 404 Not Found".
        STATUS="$(sed -n \
            -e 's/.*ERROR \([0-9][0-9][0-9]\).*/\1/p' \
            -e 's/.*HTTP\/[0-9.]* \([0-9][0-9][0-9]\).*/\1/p' "$3" | tail -n 1)"
        STATUS="${STATUS:-000}"
    }
else
    err "need curl or wget to download heph"
fi

# download URL OUT [missing-ok]: fetch with retries. 5xx, 429 and network
# errors are retried with backoff; any other non-2xx fails at once. Errors name
# the URL and status. With `missing-ok`, a 404 returns 1 instead of failing.
download() {
    attempt=1
    max=5
    delay=1
    while :; do
        fetch "$1" "$2" "$LOG"
        case "$STATUS" in
            2??) return 0 ;;
            000) why="$(sed -n '/./h; ${x;p;}' "$LOG")"; why="${why:-no response}" ;;
            *)   why="HTTP $STATUS" ;;
        esac
        case "$STATUS" in
            000 | 429 | 5??) ;;
            404) [ "${3:-}" = missing-ok ] && return 1; err "download failed: $1 ($why)" ;;
            *) err "download failed: $1 ($why)" ;;
        esac
        [ "$attempt" -lt "$max" ] || err "download failed after $max attempts: $1 ($why)"
        note "attempt $attempt failed ($why), retrying in ${delay}s"
        sleep "$delay"
        attempt=$((attempt + 1))
        delay=$((delay * 2))
    done
}

if [ "$VERSION" = "latest" ]; then
    URL="https://github.com/$REPO/releases/latest/download/$ASSET"
else
    URL="https://github.com/$REPO/releases/download/$VERSION/$ASSET"
fi

# ---- install ----------------------------------------------------------------

info "${BOLD}Installing heph${RESET} (${OS}/${ARCH}, ${VERSION})"

TMP="$(mktemp "${TMPDIR:-/tmp}/heph.XXXXXX")"
LOG="$(mktemp "${TMPDIR:-/tmp}/heph-log.XXXXXX")"
trap 'rm -f "$TMP" "$TMP.zst" "$LOG"' EXIT INT TERM

# The compressed binary, only where this machine can decompress it. Anything
# that goes wrong with it (none published for this release, a zstd too old or
# broken to decode it) falls back to the uncompressed binary below.
fetched=""
if command -v zstd >/dev/null 2>&1; then
    note "downloading $URL.zst"
    if download "$URL.zst" "$TMP.zst" missing-ok; then
        if zstd -d -q -f -o "$TMP" "$TMP.zst" 2>"$LOG"; then
            fetched=1
        else
            note "could not decompress $URL.zst ($(sed -n '/./h; ${x;p;}' "$LOG")), downloading the uncompressed binary"
        fi
    else
        note "no compressed binary in this release, downloading the uncompressed one"
    fi
    rm -f "$TMP.zst"
fi

if [ -z "$fetched" ]; then
    note "downloading $URL"
    download "$URL" "$TMP"
fi

[ -s "$TMP" ] || err "downloaded file is empty: $URL"

# A 2xx can still carry an error page; only accept an ELF or Mach-O binary.
magic="$(od -An -tx1 -N4 "$TMP" | tr -d ' \n')"
case "$magic" in
    7f454c46 | cffaedfe | cafebabe) ;;
    *) err "downloaded file is not a heph binary: $URL (starts with bytes $magic)" ;;
esac

chmod +x "$TMP"
mkdir -p "$BIN_DIR"
mv -f "$TMP" "$BIN_DIR/$BIN_NAME"
rm -f "$LOG"
trap - EXIT INT TERM

info "${GREEN}installed${RESET} $BIN_DIR/$BIN_NAME"

# ---- PATH setup -------------------------------------------------------------

on_path() {
    case ":$PATH:" in *":$BIN_DIR:"*) return 0 ;; *) return 1 ;; esac
}

add_to_rc() {
    rc="$1"
    line="export PATH=\"$BIN_DIR:\$PATH\""
    [ -f "$rc" ] || return 0
    if ! grep -qsF "$BIN_DIR" "$rc"; then
        printf '\n# added by heph installer\n%s\n' "$line" >> "$rc"
        note "updated $rc"
    fi
}

if on_path; then
    :
elif [ "${HEPH_NO_MODIFY_PATH:-0}" = "1" ]; then
    info "add ${BOLD}$BIN_DIR${RESET} to your PATH to use heph"
else
    # Touch the rc files for the common shells; only ones that exist get edited.
    add_to_rc "$HOME/.bashrc"
    add_to_rc "$HOME/.zshrc"
    add_to_rc "$HOME/.profile"
    [ -n "${ZDOTDIR:-}" ] && add_to_rc "$ZDOTDIR/.zshrc"

    cat <<EOF

heph is installed but not on your PATH for this shell.
Restart your terminal, or run:

    ${BOLD}export PATH="$BIN_DIR:\$PATH"${RESET}

EOF
fi

# ---- verify -----------------------------------------------------------------

# Run `heph version`: besides confirming the binary works, this lets heph
# auto-upgrade itself to the version pinned by the workspace's .hephconfig when
# run inside one.
"$BIN_DIR/$BIN_NAME" version || true

info "${GREEN}done.${RESET} run ${BOLD}$BIN_NAME --help${RESET} to get started"
