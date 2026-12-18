# Velax Browser Bridge v0.2.0

6-digit pairing replaces the hard-coded token. The extension is now activated by a short code the local bridge prints, and nothing else can talk to the bridge.

## What changed

- **Pairing code instead of a pasted token.** The bridge prints a 6-digit code (also shown at `http://127.0.0.1:8787/` with a countdown). Type it into the extension popup and the bridge issues a 32-byte device token, stored in `chrome.storage.local`. One-time use, 10-minute TTL, invalidated after 5 wrong attempts (60-second lock).
- **Origin guard.** Any request carrying a web `Origin` header is rejected (WS close 4006, HTTP 403). A random website can no longer reach `ws://127.0.0.1:8787` from your browser.
- **Token hashes only.** `~/.velax-bridge/devices.json` stores SHA-256 hashes, so the file itself is not a usable credential.
- **Revocation that actually disconnects.** "Revoke" in the console deletes the device and closes its socket (4005); the next command returns 503.
- **Pairing console** at `http://127.0.0.1:8787/`: big code, countdown, device list, revoke, regenerate.
- **Popup rebuilt** around the code: six input boxes, paste and arrow-key support, paired/unpaired states in Chinese, advanced bridge URL tucked away.
- **README** covers clearing a token in three places (extension popup, console revoke, delete `devices.json`).
- **Packaged bridge ships `ws`**, so the zip runs offline after unzipping (`start-bridge.cmd`).

## Removed

- Default token `velax-local` in `extension/config.json` and in the old server. Builds 0.1.0 / 0.1.2 contained it and are withdrawn from the site; do not use them.

## Install

1. Unzip, then load `extension/` via `edge://extensions` → Developer mode → Load unpacked.
2. Run `start-bridge.cmd` (or `cd server && node server.js`).
3. Type the printed 6-digit code into the extension popup.

## Verify

```
SHA-256  Velax-Browser-Bridge-v0.2.0.zip
5F430CEAC813892D8799F3A15E025BA04D2820288EA451DDEEF3092D7598D67A
```

Tested: pairing code rejection/acceptance, token reconnection, command round-trip, revocation, origin guard, and the same suite again against the packaged server.

Publisher: velax.space · https://www.velax.space/browser-bridge/
