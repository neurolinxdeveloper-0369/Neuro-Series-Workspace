# Neuro Touch on Raspberry Pi 3: 7-inch HDMI touch kiosk

Target: **1024 × 600, landscape**, opening
<https://neurolinx.in/neuro-series/?kiosk=1>. The query selects the app's kiosk
presentation; it does not grant access, extend a session, or change permissions.
No Raspberry Pi, display, touch controller or physical device was tested here.

The kiosk choice stays in this browser tab through a normal Google sign-in return.
Open `https://neurolinx.in/neuro-series/?kiosk=0` to leave the lighter presentation.
This preference does not preserve or bypass an expired account sign-in.

## Choose the OS and check the actual Pi

Use a supported **Raspberry Pi OS Desktop** image, not Lite or Full. The official
[downloads](https://www.raspberrypi.com/software/operating-systems/) support Pi 3
with 32-bit and 64-bit editions. For a Pi 3B/3B+ with 1 GB RAM, 32-bit Desktop is
a conservative memory choice: the [OS documentation](https://www.raspberrypi.com/documentation/computers/os.html#architecture)
states that it uses less memory. This is a setup choice, not a measured speed
claim; a working supported 64-bit installation can be retained. A Pi 3A+ has less
RAM and is below the official kiosk tutorial's 1 GB baseline. Verify the model.
Keep one browser tab and avoid installing the Full image's extra applications.

Current OS releases use Trixie; maintained Bookworm systems have different menu
names. Use Imager's model-compatible choices. Back up an existing card before
reimaging; do not perform a major-version upgrade as part of kiosk installation.
In the Pi's **desktop Terminal**, inspect:

```sh
tr -d '\0' </proc/device-tree/model; printf '\n'
cat /etc/os-release
uname -m
printf 'Session=%s Desktop=%s\n' "$XDG_SESSION_TYPE" "$XDG_CURRENT_DESKTOP"
pgrep -a -u "$(id -u)" labwc
command -v chromium || command -v chromium-browser
```

The preferred path is **Wayland with labwc**. The current
[official kiosk tutorial](https://www.raspberrypi.com/tutorials/how-to-use-a-raspberry-pi-in-kiosk-mode/)
uses `~/.config/labwc/autostart`. Do not substitute an old LXDE or Wayfire recipe.
If a supported existing system really reports `x11`, use the separate X11 example
below. Unknown/console sessions stop with guidance; the launcher does not change
the compositor or install a desktop. SSH normally reports a console session, so
perform `--check` in the desktop, not an SSH terminal.

Install available updates and the launcher dependencies through the OS package
manager before acceptance testing:

```sh
sudo apt update
sudo apt full-upgrade
sudo apt install curl
```

Desktop normally includes Chromium. If neither executable exists, install the
browser package supplied by that supported OS image (`sudo apt install chromium`
on current images). If an older supported image names its browser
`chromium-browser`, retain that package; the launcher detects either executable.
Do not run the browser with `sudo`. Review/reboot OS updates before autostart.

## Connect and verify the screen first

Use the Pi 3's HDMI connector for the image. Follow the **exact display model's
manual** for power and, where provided, its USB **data/touch** connection. HDMI
output alone does not establish touch input. Do not copy DSI Touch Display
overlays or vendor-specific timings onto an unidentified HDMI panel.
Use an appropriate Pi 3 supply and the display's specified power arrangement;
see [Raspberry Pi power documentation](https://www.raspberrypi.com/documentation/computers/raspberry-pi.html#power-supply).

Start with monitor EDID detection. In Trixie's **Preferences → Control Centre →
Screens**, select the connected HDMI output, **1024 × 600**, normal landscape,
and 100% scale. Bookworm uses **Screen Configuration**. Confirm the panel's refresh
rate from its manual and test all four touch corners and scrolling. If touch is
absent, check its USB data cable/device before adding drivers.

The [display configuration documentation](https://www.raspberrypi.com/documentation/computers/configuration.html#configure-your-displays)
explains EDID and the KMS kernel `video=` option. If EDID does not offer the mode,
first confirm the display's supported timing. A **conditional** console-mode
example for a panel explicitly supporting 1024 × 600 at 60 Hz is:

```text
video=HDMI-A-1:1024x600M@60
```

This is not an automatic installer or a guaranteed panel timing. Back up
`/boot/firmware/cmdline.txt`; keep its existing contents on **one line** and append
only a confirmed mode. The desktop can apply its own saved output settings, so
verify the desktop resolution too. Remove the added token if output fails.
Do not add old `hdmi_group`/`hdmi_mode` settings as a generic KMS repair.

## Blanking, keyboard and desktop sign-in

In **Control Centre → Display**, turn **Screen Blanking off**, and enable the
on-screen keyboard when a touchscreen is found. Bookworm uses **Raspberry Pi
Configuration → Display**; `sudo raspi-config` also exposes these choices.
[Official configuration guidance](https://www.raspberrypi.com/documentation/computers/configuration.html#configure-screen-blanking)
distinguishes desktop blanking from `consoleblank`: setting `consoleblank=0`
alone does not keep a Wayland desktop awake. Retain other labwc autostart lines.

Before enabling kiosk mode, test email/OTP fields and the home/device editors
with the keyboard visible. The launcher enables Chromium's Wayland IME support;
the [Chromium source](https://chromium.googlesource.com/chromium/src/+/lkgr/ui/ozone/public/ozone_switches.cc)
defines the relevant flags. Keyboard availability/layering still depends on the
installed OS/browser. If it appears in a normal window but not in fullscreen,
stop acceptance and resolve that OS combination; keep a USB keyboard available.
Do not disable authentication or inject an unreviewed virtual keyboard to work
around it. X11 needs its own input acceptance test; do not assume Wayland keyboard
configuration transfers to it.

For a trusted wall panel, set **boot to desktop** and deliberately choose desktop
auto-login for a dedicated OS account. Auto-login makes that account usable by
anyone with physical access. Keep sudo password protection and protect the panel
and SD card. In a public setting, prefer a restricted/shared app account with only
the required home/device access. The
[official kiosk security guidance](https://www.raspberrypi.com/tutorials/how-to-use-a-raspberry-pi-in-kiosk-mode/#add-security-and-fail-safe-functionality)
also recommends protecting physical ports and using SSH keys.

## Install and test the launcher

From a local copy of this repository on the Pi, run as the desktop user:

```sh
install -d -m 700 "$HOME/.local/bin" "$HOME/.local/state"
install -m 700 deploy/raspberry-pi/neurolinx-kiosk.sh "$HOME/.local/bin/neurolinx-kiosk"
"$HOME/.local/bin/neurolinx-kiosk" --check
"$HOME/.local/bin/neurolinx-kiosk" --windowed
```

Sign in normally and check the selected home. Close the window before starting
the kiosk with the same profile. In a Pi desktop Terminal:

```sh
"$HOME/.local/bin/neurolinx-kiosk"
```

The browser uses a dedicated persistent profile under
`~/.local/share/neurolinx-kiosk/chromium` by default; it is not incognito. Custom
`XDG_DATA_HOME`/`XDG_CONFIG_HOME` directories are honoured; `--check` prints the
effective profile and maintenance-marker paths. Chromium's
[user-data directory documentation](https://github.com/chromium/chromium/blob/main/docs/user_data_dir.md)
explains profile isolation. Do not launch two sessions against this profile,
delete it on reboot, or add passwords/tokens to launcher flags. A desktop keyring
prompt must be configured normally, not bypassed with an insecure password store.

The launcher checks HTTPS reachability for at most about 28 seconds, then opens
the browser even if the network is unavailable. This is **normal SD-card boot**
followed by a network check, not PXE/network boot. Configure Wi-Fi/Ethernet in the
OS and correct the clock before blaming login/TLS. If startup shows a browser
network error, restore connectivity and use Reload (or Ctrl+R). There is no timed
page refresh that could interrupt OTP entry or a command. Closing/crashing the
browser does not silently respawn it; relaunch manually or reboot after diagnosis.

## Enable exactly one autostart method

**labwc:** back up `~/.config/labwc/autostart` if present, then append the single
launch line from
[`labwc-autostart.example`](../deploy/raspberry-pi/labwc-autostart.example) once.
Create the directory/file if absent; do not overwrite OS screen/keyboard startup
commands. Reboot and confirm one Chromium kiosk window opens.

**Existing X11 only:** copy
[`neurolinx-kiosk.desktop.example`](../deploy/raspberry-pi/neurolinx-kiosk.desktop.example)
to `~/.config/autostart/neurolinx-kiosk.desktop`, replacing `REPLACE_ME` with the
actual desktop username. Desktop Entry `Exec` does not expand `$HOME` or `~`.
Do not enable the labwc line too. This is an alternative for an existing supported
X11 session, not a recommendation to downgrade a working labwc desktop.

## Sessions and maintenance

Persisting browser storage preserves a still-valid sign-in across normal restarts;
it does **not** promise permanent login. Expiry, server revocation, account access
changes and Sign out still apply. Reauthenticate when the app requests it.
App biometric locking uses the native mobile bridge and is **not available in
Chromium on Raspberry Pi** (see the `isNativeDevice` guard in
[`useBiometricLock.ts`](../src/hooks/useBiometricLock.ts)). Use the app's normal account boundaries and the OS's
physical/access controls. Kiosk presentation is not a security sandbox.

The writable Chromium profile contains session data. Do not enable a read-only
root overlay by default: it can discard profile/session updates after reboot.
Design a separate persistent data mount before considering an overlay. Shut down
normally rather than pulling power.

For local maintenance, attach the protected service keyboard and use Alt+F4 to
close Chromium. For remote maintenance, set up and verify key-based SSH on the
trusted LAN first; do not expose it directly to the internet. To stop automatic
kiosk launch on the next boot, run as the desktop user (including over SSH):

```sh
kiosk_config="${XDG_CONFIG_HOME:-$HOME/.config}/neurolinx-kiosk"
mkdir -p "$kiosk_config"
touch "$kiosk_config/disabled"
sudo reboot
```

The next desktop boot leaves Chromium closed. The marker does not stop a running
browser. If the desktop sets custom XDG paths that SSH does not inherit, use the
full maintenance-marker path printed by `--check` in the desktop session instead.
To restore automatic launch with the same configuration directory:

```sh
rm -- "${XDG_CONFIG_HOME:-$HOME/.config}/neurolinx-kiosk/disabled"
sudo reboot
```

Keep HTTPS certificate verification, the Chromium sandbox and all app permissions
enabled. Do not add `--no-sandbox`, `--disable-web-security`, certificate-ignore
flags, or saved credentials. Inspect
`~/.local/state/neurolinx-kiosk.log` when startup fails; do not publish browser
profiles or session data with support logs.

## Acceptance on the actual Pi

- Cold boot, touch all corners, scroll every screen and type into OTP/name fields.
- Confirm readable content at 1024 × 600 with and without the on-screen keyboard.
- Verify exactly one kiosk window and persistence after a clean reboot; sign-out
  and expired-session prompts must still work.
- Disconnect/reconnect network: no false online state or command success; manually
  reload only if the initial page never loaded.
- Test service-keyboard exit, SSH maintenance marker and normal reboot recovery.
- Monitor responsiveness, memory and thermal/power warnings on this Pi 3. Passing
  a browser mock test does not establish hardware, relay or billing correctness.

Research checked against the linked official Raspberry Pi and Chromium sources on
5 December 2026. Menu labels and image versions can change; inspect the installed
OS instead of blindly applying an older recipe.

Local launcher regression checks: `node --test deploy/raspberry-pi/kiosk-launcher.test.mjs`.
These execute Bash with fake browser/network commands and temporary profiles;
they never establish a real login, connect to a device or validate Pi hardware.
