#!/usr/bin/env bash
# Prepares a Linux client PC for nodehub helpdesk.
#
#   - Installs Tailscale (official packages) and joins the tailnet (the auth key applies the client tag)
#   - Creates the user "nodehub" (system account, sudo without password, no password of its own,
#     hidden from the login screen)
#   - Installs OpenSSH Server; the nodehub user can only sign in with a key, and only from the
#     tailnet (100.64.0.0/10). Other users' SSH settings are not changed.
#   - Firewall (ufw or firewalld, if active): SSH allowed from the tailnet
#
# This file is a TEMPLATE. The installer used on client PCs is downloaded from the dashboard
# ("Add machine" → Linux), with the Tailscale auth key, the SSH public keys and the team language
# (messages in English or Portuguese) already filled in.
# When it finishes, the installer deletes itself (it contains the Tailscale auth key).
#
# Run with: sudo bash nodehub-install.sh
# Tested on Debian/Ubuntu and Fedora; also supports openSUSE and Arch. Needs systemd.

set -euo pipefail

AUTH_KEY='__NODEHUB_AUTHKEY__'
PUBLIC_KEYS='__NODEHUB_PUBKEYS__'
CLIENT_TAG='__NODEHUB_CLIENT_TAG__'
LANGUAGE='__NODEHUB_LANGUAGE__'   # en | pt: language of the messages shown on the PC

USER_NAME='nodehub'
TAILNET_V4='100.64.0.0/10'
TAILNET_V6='fd7a:115c:a1e0::/48'
LOG_FILE='/var/log/nodehub-install.log'
SSHD_CONFIG='/etc/ssh/sshd_config'
SELF="$(readlink -f "$0" 2>/dev/null || echo "$0")"

# --- Messages (the client sees these) ---------------------------------------------
if [ "$LANGUAGE" = 'pt' ]; then
  M_ROOT='Execute como administrador: sudo bash nodehub-install.sh'
  M_NO_AUTHKEY='O instalador não tem a chave do Tailscale. Descarregue o instalador a partir do dashboard do nodehub.'
  M_NO_KEYS='O instalador não tem chaves SSH. Descarregue o instalador a partir do dashboard do nodehub.'
  M_NO_SYSTEMD='Este sistema não usa systemd; instale manualmente (ver docs/client-installer.md).'
  M_NO_PKG='Gestor de pacotes não suportado (apt, dnf, yum, zypper ou pacman).'
  M_NO_DOWNLOADER='É preciso o curl ou o wget para instalar o Tailscale.'
  M_TS_INSTALLING='A instalar o Tailscale'
  M_TS_FAILED='A instalação do Tailscale falhou.'
  M_TS_INSTALLED='O Tailscale já está instalado'
  M_JOINED="Já está na rede de suporte como '%s' (sem alterações)"
  M_JOINING="A entrar na rede de suporte como '%s'"
  M_TS_UP_FAILED='Não foi possível ligar o Tailscale (tailscale up falhou).'
  M_USER="A criar o utilizador '%s'"
  M_SUDO_FAILED='A configuração do sudo não é válida; não foi alterada.'
  M_SSH='A instalar e configurar o OpenSSH Server'
  M_SSH_INVALID='A configuração do SSH não é válida; foi reposta a anterior.'
  M_FIREWALL='A configurar a firewall (SSH a partir da rede de suporte)'
  M_NO_FIREWALL='Nenhuma firewall ativa (ufw/firewalld): o acesso do nodehub fica limitado à rede de suporte pelo próprio SSH.'
  M_COMPLETE='Instalação concluída'
  M_MACHINE='Máquina'
  M_SHOWS='A máquina já aparece no dashboard do técnico.'
  M_ERROR='ERRO'
  M_LOG='Registo'
else
  M_ROOT='Run as administrator: sudo bash nodehub-install.sh'
  M_NO_AUTHKEY='Installer has no Tailscale auth key. Download the installer from the nodehub dashboard.'
  M_NO_KEYS='Installer has no SSH keys. Download the installer from the nodehub dashboard.'
  M_NO_SYSTEMD='This system does not use systemd; install by hand (see docs/client-installer.md).'
  M_NO_PKG='Unsupported package manager (apt, dnf, yum, zypper or pacman).'
  M_NO_DOWNLOADER='curl or wget is needed to install Tailscale.'
  M_TS_INSTALLING='Installing Tailscale'
  M_TS_FAILED='Tailscale installation failed.'
  M_TS_INSTALLED='Tailscale already installed'
  M_JOINED="Already on the support network as '%s' (no changes)"
  M_JOINING="Joining the support network as '%s'"
  M_TS_UP_FAILED='Could not connect Tailscale (tailscale up failed).'
  M_USER="Creating user '%s'"
  M_SUDO_FAILED='The sudo configuration is not valid; it was not changed.'
  M_SSH='Installing and configuring OpenSSH Server'
  M_SSH_INVALID='The SSH configuration is not valid; the previous one was restored.'
  M_FIREWALL='Configuring the firewall (SSH from the support network)'
  M_NO_FIREWALL='No active firewall (ufw/firewalld): SSH itself limits nodehub access to the support network.'
  M_COMPLETE='Installation complete'
  M_MACHINE='Machine'
  M_SHOWS="The machine now shows up in the technician's dashboard."
  M_ERROR='ERROR'
  M_LOG='Log'
fi

step() { printf '\n\033[36m==> %s\033[0m\n' "$1"; }
fail() { printf '\n\033[31m%s: %s\033[0m\n%s: %s\n' "$M_ERROR" "$1" "$M_LOG" "$LOG_FILE" >&2; exit 1; }

# The installer contains the Tailscale auth key: do not leave it on the machine
cleanup() {
  case "$SELF" in
    */installer/install-client.sh) ;;          # the template in the repository
    *) [ -f "$SELF" ] && rm -f "$SELF" ;;
  esac
}

# --- 0. Root -------------------------------------------------------------------
if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1; then exec sudo bash "$SELF" "$@"; fi
  echo "$M_ROOT" >&2
  exit 1
fi

trap cleanup EXIT
# Any other failing command: say so, with the line, instead of stopping silently
trap 'printf "\n\033[31m%s (line %s)\033[0m\n%s: %s\n" "$M_ERROR" "$LINENO" "$M_LOG" "$LOG_FILE" >&2' ERR
touch "$LOG_FILE" && chmod 600 "$LOG_FILE"
exec > >(tee -a "$LOG_FILE") 2>&1
echo "--- nodehub install $(date -Is) ---"

[[ "$AUTH_KEY" =~ ^tskey-auth-[A-Za-z0-9-]+$ ]] || fail "$M_NO_AUTHKEY"
KEYS="$(printf '%s\n' "$PUBLIC_KEYS" | grep -E '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-[^ ]+|sk-[^ ]+) ' || true)"
[ -n "$KEYS" ] || fail "$M_NO_KEYS"
command -v systemctl >/dev/null 2>&1 || fail "$M_NO_SYSTEMD"

if   command -v apt-get >/dev/null 2>&1; then PKG='apt'
elif command -v dnf     >/dev/null 2>&1; then PKG='dnf'
elif command -v yum     >/dev/null 2>&1; then PKG='yum'
elif command -v zypper  >/dev/null 2>&1; then PKG='zypper'
elif command -v pacman  >/dev/null 2>&1; then PKG='pacman'
else fail "$M_NO_PKG"; fi

pkg_install() {
  case "$PKG" in
    apt)    DEBIAN_FRONTEND=noninteractive apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q "$@" ;;
    dnf)    dnf install -y -q "$@" ;;
    yum)    yum install -y -q "$@" ;;
    zypper) zypper --non-interactive install "$@" ;;
    pacman) pacman -Sy --noconfirm --needed "$@" ;;
  esac
}

# --- 1. Tailscale --------------------------------------------------------------
if ! command -v tailscale >/dev/null 2>&1; then
  step "$M_TS_INSTALLING"
  if [ "$PKG" = 'pacman' ]; then
    pkg_install tailscale || fail "$M_TS_FAILED"
  else
    # Tailscale's official script: adds its signed package repository and installs from it
    if   command -v curl >/dev/null 2>&1; then curl -fsSL https://tailscale.com/install.sh | sh || fail "$M_TS_FAILED"
    elif command -v wget >/dev/null 2>&1; then wget -qO- https://tailscale.com/install.sh | sh || fail "$M_TS_FAILED"
    else fail "$M_NO_DOWNLOADER"; fi
  fi
else
  step "$M_TS_INSTALLED"
fi
systemctl enable --now tailscaled >/dev/null 2>&1 || true

# Already on the support tailnet (Running + client tag)? Then leave it alone: another
# "tailscale up" would rename it in the tailnet and its history would no longer match.
# --peers=false keeps only this device, so the tag and name found below are its own.
SELF_STATUS="$(tailscale status --json --peers=false 2>/dev/null || true)"
if grep -q '"BackendState": *"Running"' <<< "$SELF_STATUS" \
   && grep -qF "\"$CLIENT_TAG\"" <<< "$SELF_STATUS"; then
  HOST_NAME="$(sed -n 's/.*"DNSName": *"\([^".]*\)\..*/\1/p' <<< "$SELF_STATUS" | head -n1)"
  # shellcheck disable=SC2059   # the messages are format strings with one %s
  step "$(printf "$M_JOINED" "$HOST_NAME")"
else
  HOST_NAME="$(hostname | tr '[:upper:]' '[:lower:]' | sed -e 's/\..*//' -e 's/[^a-z0-9-]/-/g' -e 's/^-*//' -e 's/-*$//' | cut -c1-63)"
  # shellcheck disable=SC2059
  step "$(printf "$M_JOINING" "$HOST_NAME")"
  tailscale up --authkey="$AUTH_KEY" --hostname="$HOST_NAME" --reset || fail "$M_TS_UP_FAILED"
fi
TS_IP="$(tailscale ip -4 2>/dev/null | head -n1 || true)"

# --- 2. nodehub user -----------------------------------------------------------
# shellcheck disable=SC2059
step "$(printf "$M_USER" "$USER_NAME")"
if ! id "$USER_NAME" >/dev/null 2>&1; then
  # System account: display managers don't list it on the login screen
  useradd --system --create-home --home-dir "/home/$USER_NAME" --shell /bin/bash \
          --comment 'nodehub remote support' "$USER_NAME"
fi
# No password at all ('*'): only SSH keys get in. ('!' would lock the account for SSH too.)
usermod --password '*' --shell /bin/bash "$USER_NAME"
[ -d "/home/$USER_NAME" ] || install -d -m 700 -o "$USER_NAME" -g "$(id -gn "$USER_NAME")" "/home/$USER_NAME"
# Hidden from the login screen on desktops that use AccountsService (GNOME, KDE...)
if [ -d /var/lib/AccountsService/users ]; then
  printf '[User]\nSystemAccount=true\n' > "/var/lib/AccountsService/users/$USER_NAME"
fi

# Administrator: sudo without a password (it has no password to type)
SUDOERS="/etc/sudoers.d/$USER_NAME"
printf '%s ALL=(ALL:ALL) NOPASSWD: ALL\n' "$USER_NAME" > "$SUDOERS.tmp"
chmod 440 "$SUDOERS.tmp"
if command -v visudo >/dev/null 2>&1 && ! visudo -cf "$SUDOERS.tmp" >/dev/null; then
  rm -f "$SUDOERS.tmp"; fail "$M_SUDO_FAILED"
fi
mv -f "$SUDOERS.tmp" "$SUDOERS"
command -v sudo >/dev/null 2>&1 || pkg_install sudo

# Technicians' public keys (appended; existing keys are kept)
SSH_DIR="/home/$USER_NAME/.ssh"
AK="$SSH_DIR/authorized_keys"
install -d -m 700 -o "$USER_NAME" -g "$(id -gn "$USER_NAME")" "$SSH_DIR"
touch "$AK"
while IFS= read -r key; do
  body="$(printf '%s' "$key" | awk '{print $1" "$2}')"   # compare type + key, ignore the comment
  grep -qxF "$body" <(awk '{print $1" "$2}' "$AK") || printf '%s\n' "$key" >> "$AK"
done <<< "$KEYS"
chown "$USER_NAME:$(id -gn "$USER_NAME")" "$AK"
chmod 600 "$AK"
command -v restorecon >/dev/null 2>&1 && restorecon -R "$SSH_DIR" || true   # SELinux (Fedora)

# --- 3. OpenSSH Server ---------------------------------------------------------
step "$M_SSH"
if ! command -v sshd >/dev/null 2>&1 && [ ! -x /usr/sbin/sshd ]; then
  case "$PKG" in
    pacman) pkg_install openssh ;;
    *)      pkg_install openssh-server ;;
  esac
fi
SSHD_BIN="$(command -v sshd || echo /usr/sbin/sshd)"
mkdir -p /run/sshd
# Host keys: Fedora and others only create them when the service first starts; sshd -t needs them now
ssh-keygen -A >/dev/null

# The nodehub user: key only, and only from the tailnet. Appended at the end of sshd_config
# (Match blocks must come last) between markers, so running the installer again replaces it.
cp -p "$SSHD_CONFIG" "$SSHD_CONFIG.nodehub-backup"
sed -i '/^# >>> nodehub >>>$/,/^# <<< nodehub <<<$/d' "$SSHD_CONFIG"
cat >> "$SSHD_CONFIG" <<EOF
# >>> nodehub >>>
# nodehub remote support: the $USER_NAME user signs in with a key, from the tailnet only.
# (Among Match blocks the first value wins, so the block that refuses comes first.)
Match User $USER_NAME Address *,!$TAILNET_V4,!$TAILNET_V6
    PubkeyAuthentication no
    AuthenticationMethods publickey
Match User $USER_NAME
    PubkeyAuthentication yes
    AuthenticationMethods publickey
# <<< nodehub <<<
EOF
if ! "$SSHD_BIN" -t; then
  mv -f "$SSHD_CONFIG.nodehub-backup" "$SSHD_CONFIG"
  fail "$M_SSH_INVALID"
fi
rm -f "$SSHD_CONFIG.nodehub-backup"

# The service is "ssh" on Debian/Ubuntu and "sshd" elsewhere
SSH_UNIT='sshd'
systemctl cat ssh.service >/dev/null 2>&1 && SSH_UNIT='ssh'
systemctl enable "$SSH_UNIT" >/dev/null 2>&1 || true
systemctl restart "$SSH_UNIT"

# --- 4. Firewall ---------------------------------------------------------------
step "$M_FIREWALL"
if command -v ufw >/dev/null 2>&1 && grep -q 'Status: active' <(ufw status 2>/dev/null); then
  ufw allow from "$TAILNET_V4" to any port 22 proto tcp comment 'nodehub: SSH (Tailscale only)' >/dev/null
elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  RULE="rule family=ipv4 source address=$TAILNET_V4 port port=22 protocol=tcp accept"
  firewall-cmd --permanent --query-rich-rule="$RULE" >/dev/null 2>&1 \
    || firewall-cmd --permanent --add-rich-rule="$RULE" >/dev/null
  firewall-cmd --reload >/dev/null
else
  echo "$M_NO_FIREWALL"
fi

# --- Done ----------------------------------------------------------------------
printf '\n\033[32m=============================================\n  %s\n=============================================\033[0m\n' "$M_COMPLETE"
printf '  %s: %s\n  IP:      %s\n\n  %s\n' "$M_MACHINE" "$HOST_NAME" "$TS_IP" "$M_SHOWS"
