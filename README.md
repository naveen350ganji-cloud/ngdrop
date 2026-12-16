# NGdrop — ShareIt-style file sharing in your browser

Send files and folders between phones and laptops on the **same Wi-Fi or hotspot**, from a web page.
No app to install, no sign-up, and files never go through a server.

**Open it:** https://naveen350ganji-cloud.github.io/ngdrop/

![NGdrop screens: sending to two devices, received files](docs/preview.png)

## How to use

1. Open the link on **both** devices, connected to the same Wi-Fi or one device's hotspot.
2. Each device shows up on the other's radar automatically, with a friendly name like "Sky Falcon".
3. Tap **Send**, choose **Files** or a **Folder** (or drag and drop on a PC), then tap **Next**.
4. Tap one or more devices, then **Send**. You can send to several devices at the same time.
5. The other device sees *"Sky Falcon wants to send you 5 files"* and taps **Accept**.
6. Little file cards fly across the radar. When the transfer is done, tap **Save** or **Save all (.zip)**. The ZIP keeps the folder structure.

Works on Android (Chrome), Windows (Chrome/Edge), iPhone/iPad (Safari) and Mac.

## How it works (and what uses the internet)

A web page can't scan the Wi-Fi for other devices; ShareIt could only do that because it was an installed app. So NGdrop does this:

- **Finding devices:** devices on the same network share one public IP address. Each device turns that IP into a hashed private room name. Devices in the same room are introduced to each other through public [Nostr](https://nostr.com) relays, using [Trystero](https://github.com/dmotz/trystero) (MIT). Only the WebRTC connection details pass through the relays, encrypted with the room key. This needs **a few seconds of internet**.
- **Sending files:** a direct, encrypted WebRTC connection between the two devices. On a hotspot or home Wi-Fi the data travels over the **local network only**, never through the internet or any server.
- Once the devices can see each other, the hotspot owner can turn mobile data off and transfers keep working.
- **Room code (Settings):** if two devices don't see each other (for example on some office or mobile networks), type the same word on both.

## Safety

- Nothing is received until you tap **Accept**, and you see every file name and size first.
- Warnings appear for app/program files (`.apk`, `.exe`, scripts…), double extensions like `invoice.pdf.apk`, and names with hidden characters.
- Received files are never opened or previewed, only downloaded. Scan them with your antivirus.
- Each file is checked with SHA-256 after transfer, and a corrupted or altered file is discarded.
- An optional setting, *only accept files when the network has no internet*, refuses transfers while the hotspot is online.
- The page's Content-Security-Policy allows it to contact only itself, the IP-lookup services and the relays.

## Files

```
index.html             screens
style.css              sky theme + animations
app.js                 discovery, send/receive protocol, checksum, ZIP
fx.js                  flying-file and confetti animations
sw.js                  offline cache (opens without internet after first visit)
vendor/trystero.js     Trystero (MIT), bundled
```

## License

MIT © Naveen Ganji
