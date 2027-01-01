ZMRD|HAUS – Music Connect 0.4.7

Verze 0.4.3 opravuje pořadí skladeb při přenosu do Kodi. Po přidání celé
fronty ověří skladby, upraví jejich pořadí a před spuštěním ho znovu zkontroluje.

Název tohoto zařízení je [ CHROME ] :: ID. ID je trvalý místní identifikátor; Chrome neposkytuje hostname počítače. Pro nový název spárované aplikace na serveru účet znovu přihlas.

Posun při načítání skladby počká na metadata a zachová poslední zadanou pozici.

Po uspání přehrávače se zachová pořadí fronty pro vypnutí náhodného přehrávání.

Opožděná chyba starší skladby nepřepíše stav nového přehrávání; úspěšný nový pokus chybu vymaže.

Aktualizace v Chrome
Rozbal ZIP do původní složky doplňku a na chrome://extensions klikni na
Znovu načíst. Povol přístup k http://192.168.200.100/* pro Kodi. Pro jiné
adresy se oprávnění vyžádá při přidání. HTTP používej jen v důvěryhodné LAN.
Ponech stejné umístění, aby Chrome zachoval ID a uložené účty. Po načtení
vyber účet. Zařízení uložená jen pro relaci může být potřeba znovu přidat.

Kodi
Vyber cíl a klikni na Přenést přehrávání. Pro návrat vyber [ CHROME ] :: ID
a opět Přenést přehrávání. Připojit / ovládat přepíná ovladač bez kopírování.
Přenáší se až 500 rozpoznaných skladeb v aktuálním pořadí, pozice a pauza.
Přenos nahradí hudební frontu cíle. Při chybě zkontroluj oba přehrávače.

Samsung
Vyžaduje ZMRD.TV 1.0.5, aktualizovaný TV most i server, MOST LAN a stejný
účet. V CONNECT otevři TV · SAMSUNG a použij Poslat frontu na TV. TV přehraje
jen zvuk a pokračuje sama i po zavření prohlížeče. Odeslání fronty ponechá
zdroj hrát. V sekci TV lze měnit skladbu, pozici, pauzu a zastavit přehrávání.
Příkazy se vztahují na přehrávání odeslané přes cast. Android dál posílá video.

--- Původní dokumentace 0.4.1 a historie verzí ---
ZMRD|HAUS – Music Connect 0.4.1
Target: TubeHaus 2.9.0, https://yt.south-fork.uk, Chrome 116+

INSTALL: extract ZIP, chrome://extensions > Developer mode > Load unpacked,
select ZMRD-HAUS-Connect. Open extension; log in with your TubeHaus account.
No TubeHaus tab, no server container changes intended. Browser itself must run.
This is a new extension directory; disable the older 0.1.0 controller if unused.

ACCOUNTS: Direct login uses native Basic authentication to verify credentials,
then obtains a separate signed app token using the app pairing API. Password is
not retained. Default HOST mode keeps the token in chrome.storage.session until
Chrome closes (or extension reload); optional remember stores a bearer token
locally, not synchronized, for the server's standard 30-day token lifetime.
Remembered accounts need to be selected after Chrome restarts. Multiple accounts
are supported, but only one plays at a time. Removing an account removes the
local token; it is not a server-wide logout. On an untrusted computer do not
save credentials or use this extension; the machine owner may access its data.

Requests omit browser cookies. Media requests use session DNR header rules limited
to the exact server origin and this extension's own initiator. API compatibility
rule removes browser-only Origin/Sec-Fetch-Site metadata only for extension API
requests, preserving server authentication. No rules for normal web tabs, no
chrome.cookies permission, no remote JS. If the server/proxy rejects extension
requests or DNR behavior differs, report the exact error; do not disable server
security. Test with two non-admin accounts first.

AUDIO: lightweight HTMLAudioElement (M4A/itag 140, native TubeHaus fallback URL).
Audio runs in an offscreen document with one audio element. The effects graph is
created only when needed; disabled effects are bypassed. Native TubeHaus 2.9.0
EQ bands, presets, headroom, width, balance and night mode parameters are used;
this is a local compatible implementation, NOT a remote control of the web EQ.
Settings separate from web app; no video, FFT, remote code or Shaka library.
Fade-out/in is sequential, not true crossfade, just as in upstream 2.9.0.
Normalisation reads loudness metadata once per track; progress is local.
Direct stream mode may not cover all formats or sources supported by the full
DASH/Shaka player. Pause longer than ~30s can close the offscreen document;
next Play recreates it using the last local checkpoint. This is not a benchmark.

UI: search, play/pause, skip, seek, volume, shuffle, repeat, collapsible queue,
playlists and effects. Private playlist API and liked tracks read from active
account. Heart adds a track to liked list. Side panel or popup.

UPSTREAM REFERENCE (AGPL-3.0): TubeHaus v2.9.0
https://github.com/biolend83/tubehaus/tree/v2.9.0
web/y/music.js, web/y/sound.js, server/parts/handler.py, accounts.py,
signin_codes.py. Native preset values and sound parameters follow upstream.
This extension source is included in full; not affiliated with TubeHaus.

TEST STATUS: JavaScript syntax, manifest JSON, package integrity checked.
Live playback and real authentication on the private server not verified.

CONNECT 0.3.0 (experimental; requires TUBE.ER 11.01.21 for new playback)
Install both ZIPs, restart Kodi after the add-on upgrade, and enable Kodi HTTP
control with a username/password. No Docker or TubeHaus server modifications.
Add Kodi in CONNECT with its HTTP(S) URL, name and Kodi credentials. Chrome asks
for access to that particular host; no LAN scanning, no unauthenticated WebSocket.
HTTP Basic is not encrypted: use a trusted LAN or HTTPS endpoint. Kodi device
credentials default to session-only storage, or explicitly remember locally.
Devices are shared by users of this extension installation. Do not remember
credentials on an untrusted computer. No TubeHaus credentials sent to Kodi.

Připojit / ovládat = remote control of the current Kodi audio player, leaving
Kodi's current playback intact (local audio stops if connecting from Chrome).
Přenést přehrávání = replace destination's music queue with current TubeHaus
queue (1–500 recognized tracks), start at current index, seek when supported,
then stop source after destination confirmation. Transfers are not atomic; a
failed handoff can leave the destination queue changed or playback started.
Returning to THIS DEVICE without transfer leaves Kodi playing. Account switching
also detaches, not stops, remote Kodi. Private playlists and likes are loaded
under the extension account; Kodi uses its existing configured TubeHaus account
to obtain streams. No cross-account history synchronization, no token injection.
An already-playing non-TubeHaus audio track can be controlled but not transferred.
Only audio players are controlled; starting a new queue refuses active video.

Kodi owns the native music playlist and advances independently even when Chrome
is closed. Audio-only selection prefers default-track M4A, then WebM, via the
existing authenticated loopback proxy on Kodi. No local browser audio/DSP while
connected. EQ/effects hidden; Kodi sound settings and native PAPlayer features
are independent and are not changed. State polling only while the UI is visible,
every 2 seconds, via authenticated Kodi JSON-RPC. Yatse/physical remote changes
are read from the same Kodi state; no Yatse dependency. The selected device is
session-only; reconnect after browser restart. Saved device list can persist.

Tests: JS syntax, Python compile, ZIP CRC, mocked Kodi RPC queue/seek/skip/volume/
repeat/shuffle/stop and audio selector tests. Actual Chrome/TUBEHAUS/Kodi session,
format compatibility and native music playlist handoff are NOT verified live.

=== 0.4.0 / TUBE.ER 11.01.22 ===
- Login form hidden when an account already exists; use Add account to reopen.
- ID-only playlist entries are hydrated on demand, in batches of 6, max 2 concurrent
  requests. Opening a playlist does not resolve or download audio. Kodi playback from
  the playlist waits for hydration; unavailable titles may remain IDs.
- Kodi transfers use native music directory entries instead of bare plugin paths.
  Both title and artwork are present before playback when metadata is available.
- Optional Yatse Local Device gateway: see addon README---CONNECT.md. Gateway not
  needed for ordinary Kodi control. Chrome does not directly control Yatse.
- Requires updated TUBE.ER 11.01.22 for transfers. Existing remote control still uses
  JSON-RPC. Mock and syntax tests passed; not tested with real Kodi or Yatse.

0.4.1 – Local controls, paused handoff, queue validation, recent songs, quick picks and normalized playlist names.
