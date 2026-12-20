# TV Setup Guide — Agent & Human Playbook

This guide lets **any user** (or **any AI coding agent** helping them) beam Disco Live Coder's 3D WebGL visuals + mastered 192 kbps Stereo Opus audio from their PC directly to their living-room TV with **zero screen sharing** and **zero lag**.

---

## Architecture at a Glance

```
Your PC (GPU + Vite LAN Server on :5173)
  ├── http://localhost:5173/?autobeam=1   -> Renders 3D Three.js + Strudel MasterBus
  ├── /api/rtc/events + /api/rtc/send     -> Zero-dependency WebRTC signaling relay + PC Auto-Wake
  ├── /tv.html (or Samsung .wgt app)      -> TV WebRTC receiver (720p30 H.264 + 192kbps Stereo Opus)
  └── /remote.html                        -> Mobile Couch Phone Remote (iOS / Android browser)
```

---

## Step 1 — Find Your PC's LAN IP & Start the Studio

1. Find your PC's local IPv4 address on the same Wi-Fi/Ethernet network as your TV:
   - **Windows (PowerShell):** `Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -notmatch "Loopback" } | Select-Object InterfaceAlias, IPAddress`
   - **macOS / Linux:** `ifconfig | grep "inet "` or `hostname -I`
2. Ensure your firewall allows inbound TCP port **`5173`** on your home/private network:
   - **Windows:** Make sure your Wi-Fi network profile is set to **Private** (`Set-NetConnectionProfile -InterfaceAlias "<Wi-Fi>" -NetworkCategory Private`).
3. Start the studio server:
   ```bash
   npm install
   npm run dev
   ```
4. Open `http://localhost:5173/?autobeam=1` in Chrome or Edge and click **"Arm TV Audio"** once.

---

## Step 2 — Choose Your TV Path

### Option A: Instant Smart TV Browser (Works on ANY TV in 30 Seconds)
Open your TV's built-in web browser (LG WebOS, Sony/Google TV, Fire TV Silk, Xbox Edge, Samsung Browser) and go to:
```
http://<YOUR-PC-LAN-IP>:5173/tv.html
```
Press **ENTER / OK** on your TV remote to unmute Stereo Opus audio. Done!

---

### Option B: Native Samsung Tizen TV App (Zero Browser Chrome + Full Remote Control)

If you have a Samsung Smart TV (Tizen 5.0+):

1. **Enable Developer Mode on your Samsung TV:**
   - Open the **Apps** screen on your TV.
   - Type **`12345`** on your remote.
   - Turn **Developer Mode** ON, enter your **PC's LAN IP** as the Host PC IP, and **reboot the TV** (hold Power button on the remote for 3 seconds until the Samsung logo appears).

2. **Patch your PC's LAN IP into the Tizen widget files** (an AI agent can do this automatically in 2 edits):
   - In `tizen-tv-app/config.xml`: replace the IP in `<access origin="http://<YOUR-PC-LAN-IP>:5173" subdomains="false"/>`
   - In `tizen-tv-app/index.html`: replace the fallback IP in `STUDIO_ORIGIN` (`"http://<YOUR-PC-LAN-IP>:5173"`)

3. **Package `DiscoLiveCoderTV.wgt`** (a `.wgt` is just a zip of `tizen-tv-app/*`):
   - **Windows PowerShell:**
     ```powershell
     if (Test-Path DiscoLiveCoderTV.wgt) { Remove-Item DiscoLiveCoderTV.wgt }
     Compress-Archive -Path tizen-tv-app\* -DestinationPath DiscoLiveCoderTV.zip -Force
     Rename-Item DiscoLiveCoderTV.zip DiscoLiveCoderTV.wgt
     ```
   - **macOS / Linux:**
     ```bash
     rm -f DiscoLiveCoderTV.wgt && (cd tizen-tv-app && zip -r ../DiscoLiveCoderTV.wgt .)
     ```

4. **Sideload onto your Samsung TV:**
   - Use **[Apps2Samsung](https://github.com/PatrickSt1991/Apps2Samsung)** (GUI — easiest on Windows/macOS: select your TV → **Install** → **Install a file…** → pick `DiscoLiveCoderTV.wgt`), **OR** Samsung's `tizen` / `sdb` CLI.
   - Launch **Disco Live Coder** from your TV's Apps row!

---

## Step 3 — Open the Couch Phone Remote

On your phone (connected to the same Wi-Fi), open:
```
http://<YOUR-PC-LAN-IP>:5173/remote.html
```
You now have live **Play/Hush, Undo/Redo, BPM nudge, Master Volume, TV Overlay switcher (`JSON` / `CODE` / `CINEMA`), Instant Vibes, Master WAV Recording, and DAW MIDI Export** right in your hand.

---

## Troubleshooting Cheatsheet (Hard-Won Samsung Tizen Lessons)

| Symptom | Fix |
|---|---|
| **TV stuck on "Waiting for PC..."** | Check Windows Firewall — switch the TV's Wi-Fi profile to **Private** so Node.js port `5173` isn't blocked. |
| **Video plays on TV, no audio** | Press **ENTER / OK** on the TV remote (Chromium autoplay requires 1 remote press to unmute). Also click **"Arm TV Audio"** once in the PC studio tab. |
| **Blurry 360p or periodic stutters on entry-level TVs** | Already fixed in `src/stream/tvBroadcaster.ts` (`1280×720 @ 30fps @ 2.5 Mbps`, H.264 Constrained Baseline/Main, `degradationPreference: "maintain-resolution"`). Do not bump to 1080p60 on Tizen 5.5 UHD Basic chips. |
| **`Apps2Samsung` / `sdb` says "forcibly closed by remote host"** | Hold the Samsung remote **Power** button for 3 seconds to soft-reboot the TV (clears stale `sdb` socket lock). |
| **Two studio tabs open** | Keep only ONE `localhost:5173` studio tab open so WebRTC offers never collide (the Vite relay automatically evicts duplicates). |
