# Send to watch

Deets Wireless is a reusable Garmin watch face for the epix Pro (Gen 2) 42 mm, 47 mm and 51 mm. Install the signed programme once over USB. Subsequent designs travel from the Mac to the watch through Garmin Connect on the paired phone. The Forerunner 165 Music uses the existing USB export. Its SDK profile lacks the enhanced graphics API that Deets Wireless uses to reconstruct glyph coverage.

## 1. Give the phone a trusted HTTPS route to the Mac

Use an HTTPS hostname the phone can reach, with a certificate the phone already trusts. Keep the editor on `127.0.0.1:5173` and the relay's administrative listener on `127.0.0.1:8787`. The phone uses a separate HTTPS listener that only serves watch requests.

### Private connection with an existing Tailscale tailnet

Connect the Mac and phone to the same tailnet. Enable MagicDNS and HTTPS for the tailnet. Use Node 24 or newer. In the project worktree on the Mac, create a private state directory and a backend certificate. The backend stays on loopback and Tailscale serves the phone a trusted certificate.

```sh
umask 077
mkdir -p .deets-relay
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -subj '/CN=localhost' \
  -keyout .deets-relay/loopback.key.pem -out .deets-relay/loopback.cert.pem
openssl rand -hex 32 > .deets-relay/admin-token

export DEETS_RELAY_ADMIN_TOKEN="$(cat .deets-relay/admin-token)"
export DEETS_RELAY_STATE="$PWD/.deets-relay/state.json"
export DEETS_RELAY_TLS_CERT="$PWD/.deets-relay/loopback.cert.pem"
export DEETS_RELAY_TLS_KEY="$PWD/.deets-relay/loopback.key.pem"
export DEETS_RELAY_HTTPS_HOST=127.0.0.1
node server/wireless-relay.ts
```

In a second terminal, start private Serve and record the `https://…ts.net` origin it prints. Keep Serve available while you transfer designs. On the phone, open that origin with `/v1/watch` appended. An unauthorised response confirms that the phone reached the relay through trusted HTTPS. Garmin Connect will supply the credential from the installed face.

```sh
tailscale serve --https=443 https+insecure://127.0.0.1:8443
```

The `https+insecure` target applies to the same-Mac loopback connection. The phone uses the trusted `ts.net` certificate. See [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) and [enabling HTTPS](https://tailscale.com/docs/how-to/set-up-https-certificates).

### Direct LAN alternative

If you already have a hostname and trusted full-chain certificate, set `DEETS_RELAY_TLS_CERT` and `DEETS_RELAY_TLS_KEY` to those files. Set `DEETS_RELAY_HTTPS_HOST` to the Mac's LAN IPv4 address, and use `https://your-hostname:8443` for the editor's relay origin. Connect the phone and Mac to the same network and configure DNS so the hostname resolves to that LAN address on the phone. Allow inbound TCP 8443 on the Mac for the LAN. The phone's browser should reach `/v1/watch` without a certificate warning. A trusted certificate can be issued for a domain you control using [Certbot's manual DNS challenge](https://eff-certbot.readthedocs.io/en/stable/using.html#manual), which requires no inbound Internet access. Keep router port forwarding off.

## 2. Start the editor and USB-install the face

In a new terminal in the same worktree, use the relay origin tested on the phone.

```sh
export DEETS_RELAY_ADMIN_TOKEN="$(cat .deets-relay/admin-token)"
export DEETS_WIRELESS_URL='https://your-mac.your-tailnet.ts.net'
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

The relay and editor both default to administrative port 8787. If that port is occupied, set `DEETS_RELAY_ADMIN_PORT` to the same unused port in both terminals. If something already serves the editor port, stop that instance or use the requested worktree's Vite URL on an available loopback port.

1. Open `http://127.0.0.1:5173`, select the matching target watch, then choose **Send to watch** and **Pair and download installer**. This uses the local Garmin SDK, Java and developer signing key from **Export Garmin**. The signed `DeetsWireless-<device>.prg` contains the private credential for this installation.
2. Connect the watch via USB and copy the downloaded `.prg` to `GARMIN/APPS` using the device's usual Garmin USB transfer method. Use an MTP client if the watch presents MTP on macOS. Disconnect USB, then select **Deets Wireless** as the active watch face.
3. Keep the watch connected to Garmin Connect over Bluetooth and the phone connected to the relay. The browser shows pairing progress until the face first contacts the relay. Garmin schedules watch-face background events at intervals of at least five minutes, so allow one interval for the first contact.
4. Edit your design and choose **Send to watch**. **Waiting for watch** means the relay accepted the revision. **Applied on watch** means it received confirmation for that revision after the watch rendered it and saved it locally. The confirmation normally arrives on the next scheduled poll after activation. Interrupted downloads can take additional intervals.

## Offline use and recovery

- With Deets Wireless active, disconnect the phone after the browser reports **Applied on watch**. The applied design remains active through loss of connectivity and a watch restart. Readings still depend on the watch's locally available data.
- A partial download resumes at the next chunk. Sending another design replaces the queued revision. The receiver checks the revision and chunk index, then validates the complete design before activating it. If it rejects a revision, the previous design remains active and the editor reports the rejection when the watch next contacts the relay.
- Use **Manage watch pairing** to unpair. Unpairing revokes the installed face's network credential. Pairing again creates a new signed installer to copy over USB. Keep the installed app and overwrite its programme when replacing a pairing so the watch can retain its saved design. Keep relay state across ordinary restarts. If you lose relay state or change the phone-facing origin, unpair and create a replacement installer.
- Keep the installer and `.deets-relay` directory private. **Export Garmin** remains available for any design that exceeds the wireless budget. Wireless pairing, relay credentials and transfer state live outside design files.

## Transfer limits

The installed Connect IQ 9.3.0 profiles for the three supported targets declare API 5.2.0, a 64 KiB background heap and a 128 KiB watch-face heap. The relay returns at most 1,024 Base64 characters per request. A design fits in up to 16 chunks, for at most 12 KiB of decoded data and 16 KiB of encoded design text plus storage metadata. Garmin's Application.Storage API limits individual values to 32 KiB. Only a revision number crosses the background-to-foreground callback.

The design budget also bounds layer count, glyph count, fill rectangles and atlas dimensions. Both the encoder and the watch check these limits. The design uses canonical native-pixel coordinates, coverage, colours and layer order. Wireless draws that coverage from a runtime bitmap atlas. Physical-watch pixel parity remains unverified. See [Garmin background services](https://developer.garmin.com/connect-iq/articles/core-topics/Backgrounding.html), [HTTPS requests](https://developer.garmin.com/connect-iq/articles/core-topics/HTTPS.html) and [storage](https://developer.garmin.com/connect-iq/api-docs/Toybox/Application/Storage.html).

Run `python3 garmin/tools/verify_wireless_receiver.py epix2pro47mm` with the Connect IQ simulator running for non-visual receiver and storage checks. The final physical test uses a real phone and watch to send a design, confirm that it appears, disconnect the phone and restart the watch.
