# AirPlayBridge 1.8

HFS plugin wrapper for [AirConnect](https://github.com/philippe44/AirConnect) (AirPlay → DLNA bridge).

- Repo: `hugo529100/hfs-AirPlayBridge`
- Folder: `AirPlayBridge`
- Version: 1.8

## What it does

When the HFS plugin is enabled it starts the bundled `airupnp-static.exe`:

```text
iPhone / iPad / Mac AirPlay (ALAC / PCM)
        ↓
AirPlayBridge (AirConnect)  ── MP3 320k + ICY StreamTitle ──►
HFS MusicBroadcast DLNA renderer
        ↓  shared HTTP cache, ICY metadata stripped from audio
all ONLINE HFS pages (<audio> with audio/mpeg)
```

Only HFS MusicBroadcast renderers are bridged by default. Other UPnP/DLNA
devices (KEF LSX, TVs, etc.) are ignored until you change the model allowlist.

The AirPlay menu shows the renderer's own name, for example
`AudioLab-Radio` — no `HFS ` prefix and no ` AirPlay` suffix are added.

## Audio quality / metadata

- Default codec is **MP3 320 kbps** because AirConnect only forwards song
  metadata (ICY `StreamTitle`) for MP3/AAC streams.
- HFS MusicBroadcast 2.19+ sends `Icy-MetaData: 1`, strips the ICY metadata
  blocks from the MP3 cache, and updates the cast title/artist from
  `StreamTitle`. The page shows the current AirPlay song instead of
  `Streaming from AirConnect`.
- If `metadata` is enabled and you select WAV/FLAC, AirPlayBridge automatically
  uses `mp3:320`; disable `metadata` if you prefer bit-perfect WAV/FLAC without
  song names.
- MP3 320k is lossy; WAV/FLAC modes remain available with metadata disabled.

## Enable

1. Put this folder in `HFS/plugins/AirPlayBridge`.
2. Restart/reload HFS.
3. Enable **AirPlayBridge** in HFS Admin → Plugins.
   The HFS plugin switch is the only on/off control; there is no second
   "Enable AirPlay bridge" checkbox.
4. Open `http://<hfs-host>/~/api/airplay/status` as admin to check status.
5. Open the AirPlay menu on the iPhone/iPad/Mac and select the renderer name.

## Only HFS MusicBroadcast devices (model filter)

AirConnect's `-o` allowlist compares the UPnP **modelNumber**. HFS MusicBroadcast
publishes:

```text
friendlyName : AudioLab-Borcast
modelName    : AudioLab-Borcast
modelNumber  : 2.4
manufacturer : HFS
```

The default `onlyModels = 2.4` therefore bridges all HFS MusicBroadcast
instances and rejects unrelated renderers. If you upgrade MusicBroadcast and its
model number changes, update this value (comma-separated list is supported).
Set it empty to bridge every UPnP renderer.

## Important: Windows network adapter name must be ASCII

AirConnect 1.12.4 uses libupnp, whose Windows interface lookup (`wcstombs`) cannot
convert Chinese/non-ASCII adapter names. It then reports:

```text
UPnP init in 192.168.1.223 (...) failed: -121
Cannot start
```

`-121` means `UPNP_E_INVALID_INTERFACE`. This is why the plugin previously looked
like it did nothing even with the correct IP.

**Fix:** rename the adapter to an ASCII name, for example:

```powershell
Rename-NetAdapter -Name "以太网 2" -NewName "Ethernet 2"
```

On this server the adapter was renamed from `以太网 2` to `Ethernet 2`.
The plugin detects a non-ASCII adapter name before starting. By default it still
tries AirConnect (some builds/hosts tolerate the name) and only writes a warning
to `storage/plugin.log` and the status API; it does **not** raise the red HFS
plugin error. Enable the plugin's `debug` setting if you want HFS Admin to show
the error too. If AirConnect really fails, the status API shows the `-121` error
and the plugin retries every 15 seconds.

A ready-to-run helper is included: `fix-adapter-name.ps1` (run it elevated).
It renames every active non-ASCII adapter to `LAN` / `LAN 2` / ...

Alternatively, while logged into HFS as admin, open:

```text
http://<hfs-host>/~/api/airplay/fix-adapter?confirm=1
```

The plugin renames the active adapter that owns the bridge IP to `LAN`
(or `LAN 2`, ...), waits for the network, then restarts AirConnect.
This is the easiest way to fix `192.168.1.224` remotely.

## Bridge host vs renderer host (important for "can't see the other broadcast")

Only **one** program on a host can cleanly own SSDP UDP 1900. HFS MusicBroadcast's
DLNA receiver also uses 1900. If the bridge and a local MusicBroadcast DLNA
renderer run on the same machine, AirConnect may see only some renderers, and
remote renderers (for example `AudioLab-Radio` on .234) can appear/disappear.

Recommended roles:

- `192.168.1.224` → bridge only: disable MusicBroadcast's
  **Enable DLNA Cast Receiver**, enable AirPlayBridge.
- `192.168.1.223` and `192.168.1.234` → renderers: keep MusicBroadcast DLNA,
  disable AirPlayBridge to avoid duplicate AirPlay entries.

Do not run two AirPlayBridge instances that bridge the same renderer, or the
AirPlay menu will show duplicates.

The status endpoint reports this as:

```json
"ssdpConflict": true,
"warning": "Local MusicBroadcast DLNA is using UDP 1900 on this host..."
```

## Firewall

The plugin checks and adds an inbound Windows Firewall rule named
**HFS AirPlayBridge** for `bin/airupnp-static.exe` (all ports, all profiles).
This covers UDP 5353 (mDNS), UDP 1900 (SSDP) and the AirConnect TCP ports.

- If HFS runs as administrator (it normally does when listening on port 80), the
  rule is added silently; Windows does **not** show the "Allow access" dialog.
- If HFS is not elevated, the plugin asks Windows for elevation (UAC prompt).
- Existing per-program rules from earlier manual runs are also valid.

## Config

| Key | Default | Meaning |
|---|---|---|
| `nameFormat` | `%s` | AirPlay name; `%s` = MusicBroadcast renderer name. `%s` adds no prefix/suffix. |
| `codec` | `mp3:320` | `mp3:320` (default, required for metadata), `mp3:192`, `aac`, `wav`, `flac` (WAV/FLAC without metadata) |
| `metadata` | `true` | Send ICY StreamTitle to HFS; forces MP3 320k if WAV/FLAC selected |
| `onlyModels` | `2.4` | UPnP modelNumber allowlist (`-o`); empty = all renderers |
| `strictAdapterCheck` | `false` | Off = try AirConnect even with a non-ASCII adapter name; On = skip and report it |
| `bind` | empty | Optional bind IP/interface; empty = auto-detect the LAN IPv4 |
| `extraArgs` | empty | Extra AirConnect args, e.g. `-n KEF` |
| `openFirewall` | `true` | Add the Windows Firewall rule automatically |
| `autoRestart` | `true` | Restart AirConnect if it exits |
| `debug` | `false` | HFS console debug lines |

Do **not** set `bind` to `127.0.0.1`; AirPlay would only be visible on the HFS
machine itself. Leave it empty unless you have several LAN adapters.

## Status / control API

Admin only (localhost is admin):

```text
GET  /~/api/airplay/status
POST /~/api/airplay/restart
POST /~/api/airplay/start
POST /~/api/airplay/stop
```

`status` returns `running`, `pid`, `bind`, `interface`, `codec`, `modelFilter`,
`firewall`, `lastError`, `renderers`, `airplayDevices` and the AirConnect log tail.

## Files / logs

- `bin/airupnp-static.exe` + x86 VC runtime DLLs
- `storage/airconnect.log` — AirConnect log
- `storage/plugin.log` — start/stop/exit events and errors
- `storage/airupnp.pid` — pid file used to clean up stale instances

## Troubleshooting

- `failed: -121` → network adapter name has non-ASCII characters; rename it to
  ASCII (see above). It is not an IP, firewall or SSDP problem.
- `failed: -203` / port conflict → UDP 1900 is held by another UPnP/DLNA service
  (Windows SSDP Discovery, another AirConnect, or a DLNA renderer on the same
  host). Stop one of them, or run the bridge on another machine.
- No renderer in AirPlay → check `status` `renderers`; if empty, verify the
  MusicBroadcast DLNA renderer is up and `onlyModels` matches its `modelNumber`.
- AirPlay not visible → allow UDP 5353 in the firewall, disable AP isolation on
  the router, and keep the iPhone and HFS on the same LAN.
- AirPlay plays but no sound on HFS pages → check the HFS page's audio owner;
  MP3 320k is the default. For lower bandwidth select FLAC + disable metadata.
- Song name stays `Streaming from AirConnect` → confirm `metadata` is on,
  AirConnect uses the generated `storage/airconnect.xml`, and the HFS
  MusicBroadcast plugin is 2.19+ (ICY parser).
- No effect after enabling → check `storage/plugin.log` and
  `/~/api/airplay/status`. The plugin ignores the old `enabled:false` setting
  and starts with the HFS plugin switch.
- `vcruntime140.dll` missing → install the Microsoft VC++ 2015-2022 **x86**
  redistributable.
- AirPlay 2 multi-room/lossless features are not preserved; audio only; DRM
  tracks may fail.

## Same host as HFS MusicBroadcast?

It works when UDP 1900 is available. If HFS MusicBroadcast's DLNA receiver is
enabled on the *same* host, it may compete for UDP 1900 with AirConnect. In that
case either disable the local DLNA receiver or run this plugin on a second
machine (recommended topology: HFS A = DLNA renderer, HFS B = bridge).

## License

AirConnect is MIT licensed by Philippe (philippe_44@outlook.com). See
`LICENSE-AirConnect.txt`.
