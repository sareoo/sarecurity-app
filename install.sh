#!/usr/bin/env bash
# Sarecurity installer for Linux (and macOS).
#
# 1. Checks for a compatible Node.js (22.22.2+, 24.15+ or 26+).
# 2. If missing or too old, installs the current Node.js LTS from nodejs.org
#    (official build, SHA256-verified) into /usr/local, or into ~/.local when
#    you have no root/sudo. Alpine (musl) uses apk instead.
# 3. Installs the basic tools it needs (curl/wget, tar, gzip, ca-certificates) with
#    your package manager: apt, dnf, yum, zypper, pacman, apk or brew.
# 4. Installs the npm packages (npm ci) and creates the data folder.
# 5. Optional: installs a systemd service, and/or starts the app.
#
# Usage:  bash install.sh [--start] [--service] [--port N] [--host ADDR] [--password PASS] [--trust-proxy] [--dry-run]
# Run it as your normal user; it uses sudo only when it needs to.

set -euo pipefail

START=0
SERVICE=0
PORT=3000
BIND_HOST=127.0.0.1
TRUST_PROXY=0
APP_PASSWORD=""
DRY_RUN=0
TLS_CERT_FILE=""
TLS_KEY_FILE=""

usage() {
  sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'EOF'

Options:
  --start           Start Sarecurity when installation finishes
  --service         Install and start a systemd service (needs root or sudo)
  --port N          Port to listen on (default 3000)
  --host ADDR       Interface to listen on (default 127.0.0.1; 0.0.0.0 = all)
  --password PASS   Enable HTTP Basic auth (user "admin"); recommended with --host 0.0.0.0
  --trust-proxy     Behind a reverse proxy that terminates HTTPS (passkeys, secure cookies)
  --tls-cert FILE   PEM certificate: serve HTTPS directly (recommended for teams)
  --tls-key FILE    PEM private key for --tls-cert
  --dry-run         Show what would be done without changing anything
  -h, --help        Show this help
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --start) START=1 ;;
    --service) SERVICE=1 ;;
    --port) PORT="${2:?--port needs a value}"; shift ;;
    --host) BIND_HOST="${2:?--host needs a value}"; shift ;;
    --password) APP_PASSWORD="${2:?--password needs a value}"; shift ;;
    --trust-proxy) TRUST_PROXY=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --tls-cert) TLS_CERT_FILE="$(cd "$(dirname "${2:?--tls-cert needs a file}")" && pwd)/$(basename "$2")"; shift ;;
    --tls-key) TLS_KEY_FILE="$(cd "$(dirname "${2:?--tls-key needs a file}")" && pwd)/$(basename "$2")"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 2 ;;
  esac
  shift
done

case "$PORT" in ''|*[!0-9]*) echo "--port must be a number" >&2; exit 2 ;; esac

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SF_TMP=""
trap 'if [ -n "$SF_TMP" ]; then rm -rf "$SF_TMP"; fi' EXIT
log()  { printf '\033[36m==>\033[0m %s\n' "$*"; }
ok()   { printf '    \033[32m%s\033[0m\n' "$*"; }
warn() { printf '    \033[33m%s\033[0m\n' "$*"; }
die()  { printf '\033[31mError:\033[0m %s\n' "$*" >&2; exit 1; }
run()  { if [ "$DRY_RUN" = 1 ]; then ok "[dry run] $*"; else "$@"; fi; }

[ -f "$APP_DIR/package.json" ] || die "package.json not found next to install.sh ($APP_DIR)"

OS="$(uname -s)"
case "$OS" in
  Linux) NODE_OS=linux ;;
  Darwin) NODE_OS=darwin ;;
  MINGW*|MSYS*|CYGWIN*) die "This is Windows. Run install.ps1 in PowerShell instead:  powershell -ExecutionPolicy Bypass -File .\\install.ps1" ;;
  *) die "Unsupported operating system: $OS" ;;
esac

# Privilege helper: root -> nothing, else sudo if available.
if [ "$(id -u)" -eq 0 ]; then
  SUDO=""
elif command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
else
  SUDO="__none__"
fi
can_root() { [ "$SUDO" != "__none__" ]; }
as_root() { if [ "$SUDO" = "__none__" ]; then die "Root privileges needed for: $*"; fi; run $SUDO "$@"; }

# When invoked with sudo, do user-level work (npm, files) as the real user.
REAL_USER="${SUDO_USER:-$(id -un)}"
as_user() {
  if [ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ]; then run sudo -u "$SUDO_USER" -H env "PATH=$PATH" "$@"; else run "$@"; fi
}

# ---------------------------------------------------------------- helpers
version_ok() {
  local v="${1#v}" maj min pat
  IFS=. read -r maj min pat <<<"$v"
  pat="${pat%%[!0-9]*}"
  [ -n "$maj" ] && [ -n "$min" ] && [ -n "$pat" ] || return 1
  if [ "$maj" -ge 26 ]; then return 0; fi
  if [ "$maj" -eq 24 ] && [ "$min" -ge 15 ]; then return 0; fi
  if [ "$maj" -eq 22 ] && { [ "$min" -gt 22 ] || { [ "$min" -eq 22 ] && [ "$pat" -ge 2 ]; }; }; then return 0; fi
  return 1
}

node_version() { command -v node >/dev/null 2>&1 && node --version 2>/dev/null || true; }

PKG=""
for p in apt-get dnf yum zypper pacman apk brew; do
  if command -v "$p" >/dev/null 2>&1; then PKG="$p"; break; fi
done

pkg_install() {
  # pkg_install <package>...  (names are mapped per package manager by the caller)
  case "$PKG" in
    apt-get) as_root env DEBIAN_FRONTEND=noninteractive apt-get update -qq && as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" ;;
    dnf) as_root dnf install -y -q "$@" ;;
    yum) as_root yum install -y -q "$@" ;;
    zypper) as_root zypper --non-interactive install "$@" ;;
    pacman) as_root pacman -Sy --noconfirm --needed "$@" ;;
    apk) as_root apk add --no-cache "$@" ;;
    brew) run brew install "$@" ;;
    *) return 1 ;;
  esac
}

ensure_tools() {
  local missing=()
  command -v curl >/dev/null 2>&1 || command -v wget >/dev/null 2>&1 || missing+=(curl)
  command -v tar >/dev/null 2>&1 || missing+=(tar)
  command -v gzip >/dev/null 2>&1 || missing+=(gzip)
  if [ "$NODE_OS" = linux ] && [ ! -e /etc/ssl/certs/ca-certificates.crt ] && [ ! -e /etc/pki/tls/certs/ca-bundle.crt ] && [ ! -d /etc/ssl/certs ]; then
    missing+=(ca-certificates)
  fi
  if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1; then
    case "$PKG" in apt-get|dnf|yum|zypper|pacman|apk) missing+=(coreutils) ;; esac
  fi
  [ ${#missing[@]} -eq 0 ] && return 0
  log "Installing required tools: ${missing[*]}"
  [ -n "$PKG" ] || die "Please install: ${missing[*]}"
  pkg_install "${missing[@]}" || die "Could not install: ${missing[*]}"
}

fetch() { # fetch URL [OUTFILE]
  if command -v curl >/dev/null 2>&1; then
    if [ -n "${2:-}" ]; then curl -fsSL --retry 3 -o "$2" "$1"; else curl -fsSL --retry 3 "$1"; fi
  else
    if [ -n "${2:-}" ]; then wget -q -O "$2" "$1"; else wget -q -O - "$1"; fi
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi
}

node_arch() {
  case "$(uname -m)" in
    x86_64|amd64) echo x64 ;;
    aarch64|arm64) echo arm64 ;;
    armv7l) echo armv7l ;;
    ppc64le) echo ppc64le ;;
    s390x) echo s390x ;;
    *) die "Unsupported CPU architecture: $(uname -m)" ;;
  esac
}

latest_lts() {
  # index.json has one release per line, newest first; take the first LTS that meets our minimum.
  local v
  while IFS= read -r v; do
    if version_ok "$v"; then echo "$v"; return 0; fi
  done < <(fetch https://nodejs.org/dist/index.json | grep '"lts":"' | sed -E 's/.*"version":"(v[0-9.]+)".*/\1/')
  return 1
}

install_node_tarball() {
  local ver arch name base tmp prefix bindir
  ver="$(latest_lts)" || die "Could not determine the latest Node.js LTS from nodejs.org"
  arch="$(node_arch)"
  name="node-$ver-$NODE_OS-$arch"
  base="https://nodejs.org/dist/$ver"
  if can_root; then prefix=/usr/local/lib/nodejs; bindir=/usr/local/bin; else prefix="$HOME/.local/lib/nodejs"; bindir="$HOME/.local/bin"; fi
  log "Installing Node.js $ver ($NODE_OS-$arch) into $prefix"
  if [ "$DRY_RUN" = 1 ]; then ok "[dry run] download $base/$name.tar.gz, verify SHA256, extract, link node/npm/npx into $bindir"; return 0; fi

  tmp="$(mktemp -d)"
  SF_TMP="$tmp"
  fetch "$base/$name.tar.gz" "$tmp/$name.tar.gz"
  fetch "$base/SHASUMS256.txt" "$tmp/SHASUMS256.txt"
  local expected actual
  expected="$(grep " $name.tar.gz\$" "$tmp/SHASUMS256.txt" | awk '{print $1}')"
  actual="$(sha256_of "$tmp/$name.tar.gz")"
  [ -n "$expected" ] && [ "$expected" = "$actual" ] || die "Checksum mismatch for $name.tar.gz"
  ok "Checksum verified"
  tar -xzf "$tmp/$name.tar.gz" -C "$tmp"

  if can_root && [ "$prefix" = /usr/local/lib/nodejs ]; then
    as_root mkdir -p "$prefix" "$bindir"
    as_root rm -rf "$prefix/$name"
    as_root mv "$tmp/$name" "$prefix/$name"
    for b in node npm npx corepack; do
      if [ -e "$prefix/$name/bin/$b" ]; then as_root ln -sf "$prefix/$name/bin/$b" "$bindir/$b"; fi
    done
  else
    mkdir -p "$prefix" "$bindir"
    rm -rf "${prefix:?}/$name"
    mv "$tmp/$name" "$prefix/$name"
    for b in node npm npx corepack; do
      if [ -e "$prefix/$name/bin/$b" ]; then ln -sf "$prefix/$name/bin/$b" "$bindir/$b"; fi
    done
    case ":$PATH:" in
      *":$bindir:"*) ;;
      *)
        for rc in "$HOME/.profile" "$HOME/.bashrc" "$HOME/.zshrc"; do
          if [ -f "$rc" ] && ! grep -q 'Added by Sarecurity installer' "$rc"; then
            printf '\n# Added by Sarecurity installer\nexport PATH="%s:$PATH"\n' "$bindir" >> "$rc"
          fi
        done
        warn "Added $bindir to PATH in your shell profile (open a new terminal to pick it up elsewhere)"
        ;;
    esac
  fi
  export PATH="$bindir:$PATH"
  hash -r 2>/dev/null || true
  rm -rf "$tmp"
}

install_node_alpine() {
  log "Installing Node.js with apk (Alpine / musl)"
  pkg_install nodejs npm || true
  if ! version_ok "$(node_version)"; then
    warn "Alpine's 'nodejs' package is too old; trying 'nodejs-current'"
    as_root apk del --no-cache nodejs >/dev/null 2>&1 || true
    pkg_install nodejs-current npm || true
  fi
}

APP_VERSION="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$APP_DIR/package.json" | head -1)"
printf '\033[1mSarecurity %s installer\033[0m  (%s)\n' "${APP_VERSION:-?}" "$APP_DIR"

UNIT_FILE=/etc/systemd/system/sarecurity.service
HAS_SYSTEMD=0
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then HAS_SYSTEMD=1; fi
SERVICE_EXISTS=0
if [ "$HAS_SYSTEMD" = 1 ] && [ -f "$UNIT_FILE" ]; then SERVICE_EXISTS=1; fi

wait_for_port() { # wait_for_port PORT SECONDS
  local p="$1" i=0
  while [ "$i" -lt "$(( $2 * 2 ))" ]; do
    if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then return 0; fi
    sleep 0.5; i=$((i + 1))
  done
  return 1
}

# ---------------------------------------------------------------- 0. upgrade safety
if [ -f "$APP_DIR/data/db.json" ]; then
  # Back up every workspace and the team settings: db.json (owner), system.json (team, sign-in,
  # shared settings) and users/<id>/db.json (team members). Branding images are left in place.
  log "Existing data found: backing it up first"
  BACKUP="$APP_DIR/data/backups/backup-$(date +%Y%m%d-%H%M%S)"
  if [ "$DRY_RUN" = 1 ]; then ok "[dry run] copy db.json, system.json and users/ to $BACKUP"; else
    as_user mkdir -p "$BACKUP"
    as_user cp "$APP_DIR/data/db.json" "$BACKUP/"
    if [ -f "$APP_DIR/data/system.json" ]; then as_user cp "$APP_DIR/data/system.json" "$BACKUP/"; fi
    if [ -d "$APP_DIR/data/users" ]; then as_user cp -R "$APP_DIR/data/users" "$BACKUP/users"; fi
    # keep the 10 newest backups (older single-file db-*.json backups are pruned the same way)
    ls -1dt "$APP_DIR"/data/backups/backup-* 2>/dev/null | tail -n +11 | while IFS= read -r old; do rm -rf "$old"; done
    ls -1t "$APP_DIR"/data/backups/db-*.json 2>/dev/null | tail -n +11 | while IFS= read -r old; do rm -f "$old"; done
    ok "Backup: $BACKUP (the last 10 are kept)"
  fi
fi
if [ "$SERVICE_EXISTS" = 1 ] && [ "$DRY_RUN" = 0 ]; then
  log "Stopping the running sarecurity service while files are updated"
  as_root systemctl stop sarecurity || true
  ok "Stopped; it will be restarted after the update"
fi

# ---------------------------------------------------------------- 1. Node.js
log "Checking Node.js"
CUR="$(node_version)"
if [ -n "$CUR" ] && version_ok "$CUR"; then
  ok "Node.js $CUR is installed and compatible"
else
  if [ -n "$CUR" ]; then warn "Node.js $CUR is too old (need 22.22.2+, 24.15+ or 26+)"; else warn "Node.js is not installed"; fi
  ensure_tools
  if [ "$NODE_OS" = linux ] && { [ -f /etc/alpine-release ] || ldd --version 2>&1 | grep -qi musl; }; then
    install_node_alpine
  else
    install_node_tarball
  fi
  if [ "$DRY_RUN" = 0 ]; then
    CUR="$(node_version)"
    version_ok "$CUR" || die "Node.js installation did not produce a compatible version (got '${CUR:-none}'). Install the current Node.js LTS manually from https://nodejs.org"
    ok "Using Node.js $CUR ($(command -v node))"
  fi
fi

# ---------------------------------------------------------------- 2. npm packages
log "Installing npm packages"
cd "$APP_DIR"
if [ -f package-lock.json ]; then NPM_CMD=(npm ci --omit=dev --no-audit --no-fund); else NPM_CMD=(npm install --omit=dev --no-audit --no-fund); fi
as_user "${NPM_CMD[@]}"
[ "$DRY_RUN" = 1 ] || ok "Packages installed"
as_user mkdir -p "$APP_DIR/data"
[ "$DRY_RUN" = 1 ] || chmod 700 "$APP_DIR/data" 2>/dev/null || true

# ---------------------------------------------------------------- 3. systemd service
if [ "$SERVICE" = 1 ]; then
  log "Installing systemd service 'sarecurity'"
  [ "$HAS_SYSTEMD" = 1 ] || die "systemd is not available on this system; start it with 'npm start' or your own process manager"
  if [ "$BIND_HOST" != 127.0.0.1 ] && [ "$BIND_HOST" != localhost ] && [ -z "$APP_PASSWORD" ]; then
    warn "Listening beyond localhost without --password: anyone on the network could use the app."
  fi
  NODE_BIN="$(command -v node || echo /usr/local/bin/node)"
  UNIT_ENV="Environment=PORT=$PORT
Environment=HOST=$BIND_HOST
Environment=NODE_ENV=production"
  [ "$TRUST_PROXY" = 1 ] && UNIT_ENV="$UNIT_ENV
Environment=TRUST_PROXY=true"
  if [ -n "$TLS_CERT_FILE" ] && [ -n "$TLS_KEY_FILE" ]; then UNIT_ENV="$UNIT_ENV
Environment=TLS_CERT=$TLS_CERT_FILE
Environment=TLS_KEY=$TLS_KEY_FILE"; fi
  [ -n "$APP_PASSWORD" ] && UNIT_ENV="$UNIT_ENV
Environment=APP_PASSWORD=$APP_PASSWORD"
  UNIT="[Unit]
Description=Sarecurity RSS reader
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$REAL_USER
WorkingDirectory=$APP_DIR
$UNIT_ENV
ExecStart=$NODE_BIN $APP_DIR/server.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target"
  if [ "$DRY_RUN" = 1 ]; then
    ok "[dry run] would write /etc/systemd/system/sarecurity.service:"
    printf '%s\n' "$UNIT" | sed 's/^/      /'
  else
    printf '%s\n' "$UNIT" | as_root tee "$UNIT_FILE" >/dev/null
    as_root chmod 600 "$UNIT_FILE"
    as_root systemctl daemon-reload
    as_root systemctl enable sarecurity
    as_root systemctl restart sarecurity
    ok "Service running.  Status: sudo systemctl status sarecurity   Logs: journalctl -u sarecurity -f"
  fi
elif [ "$SERVICE_EXISTS" = 1 ] && [ "$DRY_RUN" = 0 ]; then
  log "Restarting the existing sarecurity service with the updated files"
  as_root systemctl restart sarecurity
fi

if { [ "$SERVICE" = 1 ] || [ "$SERVICE_EXISTS" = 1 ]; } && [ "$DRY_RUN" = 0 ]; then
  CHECK_PORT="$PORT"
  if [ "$SERVICE" = 0 ]; then
    # use the port the existing service was configured with
    P="$(sed -n 's/^Environment=PORT=\([0-9]*\).*/\1/p' "$UNIT_FILE" 2>/dev/null | head -1)"
    [ -n "$P" ] && CHECK_PORT="$P"
  fi
  if wait_for_port "$CHECK_PORT" 30; then ok "Sarecurity is up and listening on port $CHECK_PORT"
  else warn "Sarecurity did not start listening on port $CHECK_PORT within 30s. Check: journalctl -u sarecurity -n 50"; fi
fi

# ---------------------------------------------------------------- 4. done / start
SHOW_HOST="$BIND_HOST"; [ "$SHOW_HOST" = 0.0.0.0 ] && SHOW_HOST=localhost
SCHEME=http; if [ -n "$TLS_CERT_FILE" ] && [ -n "$TLS_KEY_FILE" ]; then SCHEME=https; fi
URL="$SCHEME://$SHOW_HOST:$PORT"
echo
printf '\033[32mSarecurity %s is installed.\033[0m\n' "${APP_VERSION:-}"
if [ "$START" = 1 ] && [ "$SERVICE" = 0 ] && [ "$SERVICE_EXISTS" = 1 ]; then
  warn "Skipping --start: the sarecurity service is already running this install."
  START=0
fi
if [ "$SERVICE" = 0 ] && [ "$START" = 0 ] && [ "$SERVICE_EXISTS" = 0 ]; then
  echo "Start it with:  npm start        (then open $URL)"
  echo "Or run:         bash install.sh --start"
fi
if [ "$START" = 1 ] && [ "$SERVICE" = 0 ] && [ "$DRY_RUN" = 0 ]; then
  log "Starting Sarecurity on $URL  (Ctrl+C to stop)"
  export PORT HOST="$BIND_HOST"
  [ "$TRUST_PROXY" = 1 ] && export TRUST_PROXY=true
  if [ -n "$TLS_CERT_FILE" ] && [ -n "$TLS_KEY_FILE" ]; then export TLS_CERT="$TLS_CERT_FILE" TLS_KEY="$TLS_KEY_FILE"; fi
  [ -n "$APP_PASSWORD" ] && export APP_PASSWORD
  exec node "$APP_DIR/server.js"
fi
