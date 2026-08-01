# LIVI — Native YouTube Tab + Steering Wheel Integration

**Execution plan for implementation (by an AI coding agent or developer)**

## Context

- Base project: [f-io/LIVI](https://github.com/f-io/LIVI) — Electron/TypeScript Android Auto & CarPlay head unit.
- Android Auto connects **directly to the Raspberry Pi** (wired AOA over USB, or wireless over Wi-Fi) — **no Carlinkit dongle** involved for AA.
- Goal: add a native, in-app YouTube tab (TV-style UI), simple two-way "go back" switching (no PiP), and steering-wheel button integration via an external Python script.
- Dev machine: **Windows PC**. Deployment target: **Raspberry Pi (ARM64, Raspberry Pi OS Trixie+)**.

---

## Phase 0 — Repo Recon

Before writing code, clone the repo and identify:

1. The main process entry point and how `BrowserWindow` / `BrowserView` instances are created and managed.
2. The feature/tab registry backing **Settings → General → Tab Settings** (enum/type listing `androidAuto`, `carplay`, `dash`, `camera`, `media`, etc., and how a window's active feature is switched).
3. IPC channel naming conventions (`src/preload`, `src/main/shared`).
4. `src/main/shared/types/Telemetry.ts` — confirm speed/GPS field names (needed later for the optional driving lock).
5. Wherever the AA session library exposes **media transport button commands** — AA's protocol has a standard channel real head units use for physical next/prev/play-pause buttons. Find the equivalent call in LIVI's AA library (likely something like `sendButtonEvent` / `sendMediaButton`).
6. The click handler behind the **existing on-screen Answer/Decline call UI** in the AA view — this will be reused directly for the steering wheel call button.
7. The existing telemetry socket implementation (used by `scripts/tools`) — a good template for the new remote-input socket listener.

Document findings before proceeding — the phases below assume this structure exists; adapt names to what's actually found.

---

## Phase 1 — Development Environment Setup

The LIVI source code you are seeing here exists directly on Rpi. VSCode is accessing it via ssh. So, any code change is directly reflected in Pi and all the builds are directly executed in RPi via ssh. See if yu can acceess Pi via ssh (maybe via the vscode ssh server already setup in RPi) or ask the user for any info.

You should be able trigger the build using these commands. All the pre-requirements are already satisfied.

```bash
pnpm run install:ci
# once, to populate out/compositor
pnpm run build:linux:arm64

# subsequent quick iterations while working on Android Auto code only —
# reuses the already-built out/compositor from before
pnpm run build:native:arm64 && pnpm run build:app && electron-builder --linux AppImage --arm64 --publish never --config
```


---

## Phase 2 — Design Decisions

- **State model**: `activeFeature: 'androidAuto' | 'youtube' | ...` plus a `youtubeSessionActive: boolean` that persists independently of what's currently displayed (this is what lets YouTube keep playing "behind" Android Auto). No PiP geometry/state needed.
- **Embed target**: `https://www.youtube.com/tv` (Google's Smart TV web app — built for large touch targets and remote-style navigation, giving a TV-like UI without custom UI work). Fall back to plain `youtube.com` if the TV app doesn't behave well embedded.
- **Steering wheel channels** (three separate mechanisms, see Phase 6 -> low priority, no need to implement at the moment):
  - Next/Previous → OS-level virtual media key events.
  - Call answer/decline → local Unix domain socket to LIVI.
  - Volume → OS mixer directly, no LIVI involvement at all.
- **Settings**: extend the existing Tab Settings list + add fields to the existing settings panel — no new top-level settings page.

---

## Phase 3 — Spike: Validate the YouTube TV Embed (do this before building anything else)

This is the highest-risk unknown in the whole project — front-load it.

1. Build a throwaway `BrowserView` loading `youtube.com/tv`, with:
   ```ts
   webPreferences: {
     partition: 'persist:youtube',
     backgroundThrottling: false,
   }
   ```
2. **Test sign-in.** TV web apps typically use a device-linking code flow (visit `youtube.com/activate` on a separate device to enter a code) rather than direct password entry in-app. Confirm this flow works acceptably in a kiosk/no-mouse embedded context, and check whether Google's sign-in page renders and completes correctly inside an embedded `BrowserView` at all (Google sometimes blocks non-standard embedded browser contexts from completing sign-in — verify this explicitly and early). If youtube is still usable without sign in, this is not a deal breaker.
3. **Test playback performance on actual Pi hardware.** Chromium plays YouTube using its own internal decoder (VP9/AV1/H.264) — separate from the GStreamer pipeline LIVI uses for AA/CarPlay mirroring. Software decode of VP9/AV1 on a Pi can be CPU-heavy. Check whether the Electron build has VAAPI/hardware video acceleration available on the Pi; if not, investigate forcing lower-resolution playback. From the research I've done on this, chromium in electron should be able to use hardware decoding.
4. Only proceed to full implementation once sign-in (able to sign in or YouTube usable without sign-in) and acceptable playback are both confirmed on the Pi.

---

## Phase 4 — Main Process: YouTube View Manager

`src/main/features/youtube/YouTubeViewManager.ts`:

- One `BrowserView`, created lazily on first activation, `partition: 'persist:youtube'`, `backgroundThrottling: false` (keeps audio playing when hidden).
- Two operations only — no PiP: `show()` / `hide()`.
- `webContents.setWindowOpenHandler` to keep in-app link clicks inside the same view rather than spawning new windows.
- IPC handlers: `youtube:activate`, `youtube:deactivate`, `youtube:get-state`.

---

## Phase 5 — Menu & Floating Buttons

- Add a **"YouTube"** entry to the main menu, following the exact pattern of the existing AA/CarPlay buttons.
- Inject a small floating **"Back to Android Auto"** button directly into the YouTube page via `executeJavaScript`/CSS injection at `did-finish-load` (re-inject on client-side navigation, since `/tv` is a single-page app).
- Render a **"Resume YouTube"** floating button in LIVI's own renderer, shown whenever `youtubeSessionActive && activeFeature !== 'youtube'`.
- Audio focus: default behavior mutes AA when YouTube is shown and vice versa; add one setting — **"Keep YouTube playing in background"** — for users who want audio-only playback behind the AA view.

---

## Phase 6 — Steering Wheel Integration

Skip phase 6 for now. Once the major phases are done, let's circle back to this manually.

Split strictly by action type — do not route everything through one mechanism.

| Action | Mechanism | Handled by |
|---|---|---|
| Next / Previous track | OS-level virtual media key | LIVI main process (`globalShortcut`) |
| Call answer / decline | Local Unix domain socket | LIVI main process (custom listener) |
| Volume up/down | OS mixer directly | Python script only — LIVI is not involved |

### 6.1 Python script side

**Next/Previous** — emit real Linux input events via `python-uinput`, so they behave like a genuine hardware media keyboard:

```python
import uinput

device = uinput.Device([uinput.KEY_NEXTSONG, uinput.KEY_PREVIOUSSONG])

def on_wheel_next():
    device.emit_click(uinput.KEY_NEXTSONG)

def on_wheel_prev():
    device.emit_click(uinput.KEY_PREVIOUSSONG)
```

One-time OS setup on the Pi (not on Windows): grant the script access to `/dev/uinput` via a udev rule, or add the running user to the `input` group.

**Call answer/decline** — send a small JSON command over a Unix domain socket:

```python
import socket, json

def send_livi_command(action: str):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
        s.connect("/tmp/livi-remote-input.sock")
        s.sendall((json.dumps({"type": "call", "action": action}) + "\n").encode())

# wheel's call-answer button:
send_livi_command("answer")
# wheel's call-decline/hangup button:
send_livi_command("decline")
```

**Volume** — bypass LIVI entirely; call the OS mixer directly. Raspberry Pi OS Trixie defaults to PipeWire:

```python
import subprocess

subprocess.run(["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", "5%+"])
subprocess.run(["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", "5%-"])
```

### 6.2 LIVI side

**Next/Previous** — register OS media-key shortcuts in the main process (these are the same accelerators any real hardware media key would trigger, so this doubles as normal keyboard-media-key support):

```ts
import { globalShortcut } from 'electron';

globalShortcut.register('MediaNextTrack', () => routeMediaKey('next'));
globalShortcut.register('MediaPreviousTrack', () => routeMediaKey('previous'));
```

`routeMediaKey(action)` branches on `activeFeature`:
- If `'youtube'`: drive the `/tv` app's own player controls via injected JS. **Confirm exact mechanism during the Phase 3 spike** — the TV interface may need a call into its own player/overlay object rather than a synthetic keypress.
- Else (AA active): call the internal AA-library function for sending a transport button command to the phone (identified in Phase 0 recon).

Note: `globalShortcut` captures these keys system-wide while LIVI runs — appropriate for a dedicated head unit, but not scoped only to LIVI's window.

**Call answer/decline** — open a Unix domain socket listener in the main process at startup (reuse the existing telemetry-socket module/pattern if generic enough, rather than writing a second transport from scratch). On receiving `{"type":"call","action":"answer"|"decline"}`:
- Call the **exact same handler** already wired to the on-screen Answer/Decline button in the AA view.
- Regardless of what's currently displayed, switch `activeFeature` back to `'androidAuto'` so the user gets visual confirmation of call state.

**Volume** — nothing to build in LIVI. During testing, confirm wheel volume changes don't conflict with LIVI's own audio-mute logic from Phase 5 (e.g., AA audio muted because YouTube is foregrounded shouldn't cause LIVI to silently override a wheel volume change to the master output).

---

## Phase 7 — Settings (integrated into existing menu, not a new page)

- Add **"YouTube"** as a new row in **Settings → General → Tab Settings**, assignable to the Main window exactly like Dash/Camera/Media.
- Add to the same settings panel, following existing component styling:
  - **"Keep playing YouTube in background"** — on/off, default off.
  - **"Disable YouTube video while driving"** — on/off, **default off**, low priority, implement last. When enabled, reveals a speed-threshold field.

### 7.1 Optional driving lock (lowest priority, implement last -> even after phase 6 manually)

- Subscribe to the existing telemetry stream for vehicle speed.
- In `YouTubeViewManager`, when speed exceeds the configured threshold: block switching *into* the YouTube video view (show a "Video locked while driving" state), but allow audio-only playback to continue if a video was already playing.
- Off by default — purely a configurable convenience, not enforced.

---

## Phase 8 — Testing

- Extend existing feature-switch tests for the two-state (no PiP) YouTube/AA model.
- Steering wheel test matrix (Not required yet since phase 6 is de-prioratized):
  - Next/prev while AA is active.
  - Next/prev while YouTube is active.
  - Call-answer while YouTube is foregrounded — must switch view back to AA *and* answer.
  - Volume changes are independent of LIVI's mute state.
  - Fresh Pi OS image test: confirm `/dev/uinput` permissions are actually set up (a common first-run failure point).
- Confirm sign-in persistence across LIVI restarts (`persist:youtube` partition).

---

## Phase 9 — Deploying the Built Binary to the Raspberry Pi

After building, the AppImage should be copied to the LIVI original version pre-installed location and run from there. For that the foloowing commands can be used.
```bash
cd ~/livi-source/LIVI   # location of built AppImage

# 1) stop the currently running instance
pkill -f LIVI.AppImage

# 2) overwrite the installed AppImage with your freshly built one (pre-installed location is ~/LIVI)
cp dist/*.AppImage ~/LIVI/LIVI.AppImage
chmod +x ~/LIVI/LIVI.AppImage

# 3) relaunch it the same way the autostart entry does, with logging
~/LIVI/LIVI.AppImage --no-sandbox > ~/LIVI/LIVI.log 2>&1 &
```

### 9.1 Deploying the Python steering-wheel script (Not required at the moment since phase 6 is deprioratized)

1. Copy the script to the Pi (via `git`, `scp`, or a USB drive):
   ```powershell
   scp steering_wheel.py pi@<pi-host>:/home/pi/
   ```
2. Set up `/dev/uinput` access (one-time):
   ```bash
   sudo tee /etc/udev/rules.d/99-uinput.rules <<'EOF'
   KERNEL=="uinput", MODE="0660", GROUP="input"
   EOF
   sudo usermod -aG input $USER
   sudo udevadm control --reload-rules && sudo udevadm trigger
   ```
   (Reboot or re-login for group membership to take effect.)
3. Run the script alongside LIVI at boot — e.g. as a `systemd` user service or added to the same autostart mechanism LIVI's `install.sh` sets up, so it starts on every boot without manual intervention.
4. Confirm the socket path (`/tmp/livi-remote-input.sock` in the example above) matches on both the Python script and LIVI's listener, and that the script starts *after* LIVI creates the socket (or has simple retry/reconnect logic, since boot ordering isn't guaranteed).

### 9.2 Validation checklist on real hardware

- [ ] AA connects both wired and wireless, no dongle.
- [ ] YouTube tab loads, sign-in flow completes and persists across restarts.
- [ ] Video playback performance is acceptable (check for dropped frames/CPU load).
- [ ] Floating buttons switch both directions correctly.
- [ ] Audio focus behaves as configured when switching.
- [ ] Steering wheel next/prev works in both AA and YouTube contexts. (deprioratized)
- [ ] Steering wheel call answer/decline switches to AA view and answers/declines correctly. (deprioratized)
- [ ] Steering wheel volume changes the OS output level independent of LIVI's mute state. (deprioratized)
- [ ] `uinput` permissions survive a fresh boot (test after a full power cycle, not just a script restart). (deprioratized)
- [ ] (If enabled) driving lock correctly blocks/unblocks video at the configured speed threshold. (deprioratized)

---

## Two things to validate earliest, since they can invalidate downstream work

1. Whether Google's sign-in flow actually completes inside an embedded `BrowserView` at `youtube.com/tv` or Youtube usable without sign in.
2. Whether LIVI's AA library really exposes a clean "send media button" call, or whether that needs to be added upstream first. (deprioratized: phase 6 requirement)
