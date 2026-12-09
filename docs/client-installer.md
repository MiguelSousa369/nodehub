# Client installer

The installer prepares a client PC for nodehub support. The dashboard generates it
(**+ Add machine**, pick **Windows** or **Linux**, **Download installer**) from a template, with the
installation's secrets filled in:

| System | Template | Downloaded as |
|---|---|---|
| Windows | [`installer/install-client.ps1`](../installer/install-client.ps1) (PowerShell) | `nodehub-install.ps1` |
| Linux | [`installer/install-client.sh`](../installer/install-client.sh) (bash) | `nodehub-install.sh` |

| Placeholder | Filled with |
|---|---|
| `__NODEHUB_AUTHKEY__` | `TAILSCALE_AUTHKEY` |
| `__NODEHUB_PUBKEYS__` | The team's active SSH keys (accounts that are active, plus service keys) |
| `__NODEHUB_CLIENT_TAG__` | `CLIENT_TAG` |
| `__NODEHUB_LANGUAGE__` | The team language: the messages on the client PC are in English or Portuguese |

Both do the same job: join the tailnet, create a `nodehub` administrator account that only accepts
the team's SSH keys, and open SSH to the tailnet only. Both are safe to run again, and both delete
themselves when they finish, because they contain the Tailscale auth key.

To add or remove technicians' keys on machines that are already set up, use **Sync keys** instead
of re-running the installer (see
[Installation → Adding or removing a technician](installation.md#6-adding-or-removing-a-technician)).
It works on Windows and Linux machines alike.

- [Windows](#windows)
- [Linux](#linux)
- [Removing access](#removing-access)

---

## Windows

### Running it

On the client PC: **right-click → Run with PowerShell**, accept the administrator prompt. It
elevates itself and needs no input. A log is written to `C:\ProgramData\nodehub\install.log`.

If Windows blocks the script (*running scripts is disabled on this system*), run it from
PowerShell instead. The **Add machine** dialog has this command with a **Copy** button; it doesn't
change the PC's execution policy, and the installer still asks for administrator rights:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\nodehub-install.ps1"
```

(Change the path if the file is somewhere else.)

Unattended (e.g. over an existing SSH or RMM session, already elevated):

```powershell
powershell -ExecutionPolicy Bypass -File nodehub-install.ps1 -NoPause
```

### What it changes

| Step | Change |
|---|---|
| **1. Tailscale** | Installs Tailscale (unattended mode, survives sign-outs) if missing, after checking that the downloaded MSI is validly signed by *Tailscale Inc.* (otherwise it stops without installing anything), and joins the tailnet with the auth key, which applies the client tag. The machine name is the Windows computer name in lowercase. **If the machine is already on the tailnet with the client tag, this step changes nothing** (so its name and history stay the same). |
| **2. `nodehub` user** | Creates a local user `nodehub` in the Administrators group (by SID, any Windows language), with a random password nobody knows, never expiring, hidden from the sign-in screen. Re-running resets the password to a new random one. |
| **3. OpenSSH Server** | Installs the Windows *OpenSSH Server* capability, starts `sshd` automatically, sets PowerShell as the default shell, disables password authentication, and **adds** the technicians' public keys to `C:\ProgramData\ssh\administrators_authorized_keys` (existing keys are kept; duplicates are skipped). |
| **4. Firewall** | Disables the default *OpenSSH-Server-In-TCP* rule and creates `nodehub-SSH`: port 22 only from `100.64.0.0/10` (the Tailscale range). |
| **5. Clean-up** | Deletes itself, because it contains the Tailscale auth key. |

### Requirements and known limitations

- Windows 10 1809+ / Server 2019+, run as administrator.
- Internet access to download Tailscale and the OpenSSH capability. **OpenSSH comes from Windows
  Update:** on PCs where Windows Update is blocked or managed by WSUS, this step can fail (the error
  is shown and logged). Allow the capability temporarily, or install
  [Win32-OpenSSH](https://github.com/PowerShell/Win32-OpenSSH/releases) manually and re-run.
- If the PC already uses Tailscale with **another account** (e.g. the client's own), joining fails.
  A device can only be in one tailnet at a time.
- Browsers may warn that a `.ps1` download "may be harmful": choose *Keep*.

---

## Linux

### Running it

Copy `nodehub-install.sh` to the client PC (or download it there from the dashboard), open a
terminal in that folder and run, with an account that can use `sudo`:

```bash
sudo bash nodehub-install.sh
```

The **Add machine** dialog shows this command with a **Copy** button. Without `sudo` the script asks
for it by itself. It needs no other input. A log is written to `/var/log/nodehub-install.log`
(readable by root only).

Over an existing SSH session: `scp nodehub-install.sh user@pc:` and
`ssh -t user@pc sudo bash nodehub-install.sh`.

### What it changes

| Step | Change |
|---|---|
| **1. Tailscale** | Installs Tailscale if missing, with [Tailscale's official script](https://tailscale.com/kb/1031/install-linux), which adds Tailscale's signed package repository for the distribution and installs from it (on Arch, from the distribution's own packages). Enables `tailscaled` and joins the tailnet with the auth key, which applies the client tag. The machine name is the hostname in lowercase. **If the machine is already on the tailnet with the client tag, this step changes nothing.** |
| **2. `nodehub` user** | Creates a system user `nodehub` (home `/home/nodehub`, shell bash) with **no password at all** (`*` in `/etc/shadow`: nobody can sign in with a password, only with an SSH key), and `sudo` without a password in `/etc/sudoers.d/nodehub` (checked with `visudo` before it is put in place). System accounts don't appear on the login screen; on desktops that use AccountsService (GNOME, KDE) it is also marked as a system account there. |
| **3. SSH keys** | **Adds** the technicians' public keys to `/home/nodehub/.ssh/authorized_keys` (existing keys are kept; duplicates are skipped), with the right owner and permissions (and SELinux label on Fedora). |
| **4. OpenSSH Server** | Installs `openssh-server` if missing and enables it. Appends a block between `# >>> nodehub >>>` and `# <<< nodehub <<<` at the end of `/etc/ssh/sshd_config`: the `nodehub` user may only sign in **with a key** and **only from the tailnet** (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`); from anywhere else it is refused. Other users' SSH settings are not changed. The configuration is checked with `sshd -t`; if it isn't valid, the previous one is restored and the installer stops. |
| **5. Firewall** | If **ufw** is active: allows port 22 from `100.64.0.0/10`. If **firewalld** is running: a permanent rich rule for the same. Otherwise it changes nothing: the `sshd_config` block already limits `nodehub` to the tailnet. Other SSH access to the PC is left as it was. |
| **6. Clean-up** | Deletes itself, because it contains the Tailscale auth key. |

### Requirements and known limitations

- A distribution with **systemd** and one of `apt` (Debian, Ubuntu, Mint…), `dnf`/`yum` (Fedora,
  RHEL, Rocky, Alma…), `zypper` (openSUSE) or `pacman` (Arch). Tested on Ubuntu 24.04 and Fedora.
- `bash`, and `curl` or `wget` to install Tailscale. Run it with `sudo` (or as root).
- Internet access to download Tailscale and OpenSSH Server.
- Not supported inside an **LXC container** without `/dev/net/tun`: Tailscale only runs there in
  userspace mode, where SSH from the tailnet doesn't arrive from a tailnet address. Use a VM, or
  give the container `/dev/net/tun`.
- If the PC already uses Tailscale with **another account**, joining fails (one tailnet per device).
- Different from Windows: the PC's existing SSH access for other users isn't closed. If the client
  wants SSH only through the tailnet, do that separately.

---

## Removing access

To stop supporting a machine:

1. In the dashboard: **⋯ → Remove** (keeps its history).
2. In the Tailscale admin console: **Machines → … → Remove** the device.
3. On the PC, optionally undo the installer.

   **Windows** (as administrator):
   ```powershell
   Remove-LocalUser nodehub
   Remove-NetFirewallRule -Name nodehub-SSH
   # Remove the technicians' lines from C:\ProgramData\ssh\administrators_authorized_keys
   # Optionally: Stop-Service sshd; Set-Service sshd -StartupType Disabled
   # Optionally: uninstall Tailscale from Apps & features
   ```

   **Linux**:
   ```bash
   sudo userdel -r nodehub
   sudo rm /etc/sudoers.d/nodehub /var/lib/AccountsService/users/nodehub
   sudo sed -i '/^# >>> nodehub >>>$/,/^# <<< nodehub <<<$/d' /etc/ssh/sshd_config && sudo systemctl reload ssh 2>/dev/null || sudo systemctl reload sshd
   # ufw: sudo ufw delete allow from 100.64.0.0/10 to any port 22 proto tcp
   # Optionally: sudo tailscale logout, and remove the tailscale package
   ```

An automatic uninstaller is on the [roadmap](roadmap.md).
