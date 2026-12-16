# NGdrop — offline hotspot file transfer

Send files between two phones, or a phone and a laptop, over a **Wi-Fi hotspot**, using only a web page.
No app to install, no server, no cloud, no internet needed. Once the page has loaded it runs **fully offline**.

**Live page:** https://naveen350ganji-cloud.github.io/ngdrop/

![NGdrop: QR materializing, packets streaming, transfer verified](docs/preview.png)

## What you see

- **Live link visualizer.** Your device and the peer are joined by a glowing energy beam. Every chunk of the file flies across as a neon data packet, cyan when sending and magenta when receiving, carrying hex bytes and leaving a light trail. A progress ring and the live MB/s show on the receiving side, and when the SHA-256 check passes a particle burst shows **VERIFIED ✓**.
- **Network shield:** a green *AIR-GAPPED* ring when the link has no internet. When it does, a flashing red *INTERNET ON* alarm appears, and blocked files trigger a red flash and screen shake.
- **The QR code builds itself** in neon pixels under a scanning laser. The camera viewfinder has holographic corner brackets and a sweeping laser line.
- A synthwave grid and drifting node-network background, glitch logo, animated neon card borders and CRT scanlines.
- Once connected, the visualizer pins to the top of the screen, so the receiver sees the data arrive while tapping **Accept**.
- Respects the system "reduce motion" setting.

## How it works

1. **Open the page once while online** on both devices. A service worker saves it to the device.
   Bookmark it or tap **Install app**. After that it opens even with no internet.
2. **Device A** turns on its hotspot. **Device B** turns off its mobile data and joins that Wi-Fi.
3. Both open NGdrop. A taps **Start** and a QR code appears.
4. B scans the QR, either with the **phone's own camera app** (it is a link that opens NGdrop with the code) or with **Join** inside NGdrop. B now shows a reply QR.
5. A taps **Scan their reply code** and the devices connect directly.
6. Either side picks files. The receiver sees the name, size and safety warnings, then taps **Accept**. Each file is checked with SHA-256.

Scanning a QR code replaces the "signaling server" that WebRTC normally needs. The connection uses **no STUN/TURN servers**,
so data can only travel over the local Wi-Fi, encrypted by WebRTC (DTLS).
If a device has no camera, every code is also available as copy/paste text.

## Safety features

| Concern | What NGdrop does |
|---|---|
| Does this hotspot have internet? | Checks on load and on demand with tiny "generate_204" probes (Google, Cloudflare). Turn **your own mobile data off first**, so the result reflects the hotspot. Both devices show their status to each other. |
| Stopping internet on the link | A web page cannot switch off another phone's data. Instead the receiver gets: **(1)** a switch, on by default, that refuses files while the link has internet; **(2)** an **"Ask them to turn off internet"** button that shows the request on the other screen; **(3)** step-by-step instructions (Android hotspots work with mobile data off). |
| The page itself phoning home | A strict Content-Security-Policy allows the page to contact only itself and the three check URLs. No analytics, no CDNs: all libraries are bundled. |
| Malicious files | Files are never opened or previewed. They are downloaded as `application/octet-stream`. Warnings appear for APK/EXE/script/HTML/SVG files, double extensions (`photo.jpg.apk`), hidden right-to-left characters in names, and archives. Each file must be accepted manually. **Scan files with your antivirus before opening.** |
| Corruption / tampering | SHA-256 of each file (up to 512 MB) is compared after transfer. A mismatched file is discarded. |

## Limits

- Received files are held in memory until saved, so very large files (multiple GB) may not fit on a phone.
- An iPhone Personal Hotspot usually needs cellular data on. For a no-internet link, use an Android phone or a laptop as the hotspot.
- Some public or office Wi-Fi networks block device-to-device traffic ("client isolation"). A phone hotspot normally does not.
- Needs a modern browser: Chrome/Edge 103+, Safari 16.4+, Firefox 113+.

## Files

```
index.html             UI + Content-Security-Policy
app.js                 WebRTC, QR signaling, internet check, transfer, file safety
fx.js                  animations: background grid, link visualizer, packets, QR materialize
style.css
sw.js                  offline cache (service worker)
manifest.webmanifest   installable app
vendor/qrcode.js       QR generator - Kazuhiko Arase, MIT
vendor/jsQR.js         QR scanner - cozmo/jsQR, Apache-2.0 (BarcodeDetector is used when the browser has it)
```

## Credits / prior work

The QR-as-signaling idea comes from Chris Ball's *serverless-webrtc* and its QR fork *serverless-webrtc-qrcode*.
Similar projects that need a signaling server: PairDrop, Snapdrop, HotDrop, LocalDrop.
NGdrop adds fully offline use, the internet check and gate, and the receiver-side file safety checks.

## License

MIT © Naveen Ganji
