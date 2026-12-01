# Send to watch over Bluetooth

The experimental macOS sender transfers a signed, device-specific release build of the same watch face produced by **Export Garmin**. Omitting debug information reduces the Bluetooth payload while preserving the embedded design. It targets epix Pro (Gen 2) 42 mm, 47 mm and 51 mm, and Forerunner 165 Music. It uses the local Garmin compiler, Java and developer key from Export Garmin, plus the Xcode Command Line Tools to build the native helper on first use. The helper receives the completed programme over a pipe. The sender has no network relay or watch receiver.

## First send

Start the editor from this worktree with `npm run dev` and use the loopback URL it prints.

1. Select the matching target size in the editor. Disconnect USB. If the Mac cannot find or connect to the watch, temporarily disable Bluetooth on the phone and retry.
2. Click **Send to watch**. Review the pairing prompt before entering pairing mode. A new pairing may replace the existing Garmin Connect pairing. Keep the existing pairing if you are unable to re-pair your phone later.
3. On the watch, hold **MENU** on an epix Pro or **UP** on a Forerunner 165 Music, then select **Connectivity → Phone → Pair Phone**. Click **Scan for watch**. Allow macOS Bluetooth access if prompted. Select your watch and click **Pair and send**. Confirm the Bluetooth pairing code if prompted.
4. Deets checks the reported Garmin product number, compiles the selected design and shows the acknowledged transfer progress.
5. If the watch lists the face, hold **MENU**, select **Watch Face**, use **UP** or **DOWN** to find the design by its name, press **START** and select **Apply**. See [Garmin’s epix pairing instructions](https://www8.garmin.com/manuals/webhelp/GUID-E5C62F3F-DCE3-4197-8CA5-E419B2A55D12/EN-GB/GUID-4442F808-670B-4EF3-AC60-32666F173DFD.html), [Forerunner pairing instructions](https://www8.garmin.com/manuals/webhelp/GUID-607F08F6-33FC-40BF-9727-84E54043D82D/EN-GB/GUID-E9BE9F99-542F-42DF-9C30-B576E5ADD338.html) and [epix face picker instructions](https://www8.garmin.com/manuals/webhelp/GUID-E5C62F3F-DCE3-4197-8CA5-E419B2A55D12/EN-US/GUID-A4EA51C3-D0B2-48E3-807A-768C6F07D7BA.html).

## Subsequent sends

**Send to watch** reconnects to the remembered watch, verifies its product and unit numbers, and sends the design captured when you clicked. You can keep editing during compilation and transfer. If the watch is unavailable or the transfer is interrupted, reconnect and retry. **Manage watch → Change watch → Forget saved watch** clears the editor’s choice. macOS and the watch manage their Bluetooth bond.

**Cancel send** stops a pending connection, compile or transfer. Once the watch acknowledges the full file, Deets checks its app list. If you cancel close to the end of a transfer, check the watch-face picker before retrying.

Once the watch acknowledges the full file, Deets reports **Transferred**. After a sync acknowledgement, it asks for the Connect IQ watch-face list. A matching name shows that the watch lists a face with that name. Check the design in the picker and apply it on the watch to confirm which version runs. A missing name or unavailable inventory leaves installation unconfirmed. The exported face takes its name from the design. Edited designs may appear as separate entries because the native exporter uses a new application ID when the design changes to avoid stale watch resources.

## Installed watch faces

**Manage watch → Scan designs** lists the Connect IQ watch faces reported by the remembered watch. It keeps duplicate names visible. Names alone cannot identify which version is installed, and an edited design can have a different application ID. In-place replacement via this Bluetooth upload has not been verified.

Use **Remove** beside a file-backed face in **Manage watch** to uninstall it from the remembered watch over Bluetooth. Deets re-reads the inventory before requesting removal by the watch's app ID and checks that the ID disappears after the watch acknowledges the request. If the watch refuses to remove the active face, switch to another face in the watch picker first. Physical removal of a Deets sideload has yet to be verified.

When you use **Send to watch**, Deets saves a small preview with sample data in the current browser. **Manage watch** shows it when the watch reports the matching application ID. If no cached preview exists, Deets tries the open design and Saved designs. It shows a preview only when the design generates the exact app ID reported by the watch.

## Protocol reference and verification

Reference revision [Gadgetbridge 2026.11.1, 0a56a2c2a2e9c1ceb0b80703bd35b5cb28e5647f](https://codeberg.org/Freeyourgadget/Gadgetbridge/src/tag/2026.11.1), also available as the [F-Droid source tarball](https://f-droid.org/repo/nodomain.freeyourgadget.gadgetbridge_257_src.tar.gz). Gadgetbridge is AGPLv3. Deets uses the published protocol and wire behaviour as references. The Swift sender is independently written and adds no third-party dependencies.

- Android’s installer hands a user-selected file to `GarminPrgInstallHandler` and `GarminPrgInstallItem`. `GarminSupport.installItem` reads the exact bytes, then uses `FileTransferHandler.Upload` by default. It requests a PRG slot, negotiates the upload, sends chunks with a cumulative CRC and advances on watch acknowledgements. After the final offset, it sends `SYNC_COMPLETE` and refreshes the installed app list. Neither the final offset nor the app list alone proves that this revision became active. The optional reliable file transport documents a Garmin Store signature requirement for the Store UUID/version header. The default raw transfer sends the developer programme without that header.
- Android handles device discovery, optional OS bonding via `BluetoothDevice.createBond()`, and GATT access. `GarminEpixProCoordinator` and `GarminForerunner165MusicCoordinator` match the models’ advertised names. `CommunicatorV2` selects the Garmin Multi-Link GATT characteristics. The protocol exchanges device information, including product, unit and firmware. The Deets sender requests plain Multi-Link. Core Bluetooth leaves bonding to macOS when a protected characteristic requires it. Whether the epix Pro exposes such a pairing trigger is unverified. Product numbers come from the Garmin Connect IQ compiler profiles rather than the advertised name.
- The default PRG upload path contains no account request or Garmin-issued credential. Gadgetbridge documents account credentials for separate features such as weather and AGPS. Firmware may still insist on its own pairing or authentication before these commands are accepted. The sender leaves those checks and programme signature verification to macOS and the watch. See [the Multi-Link and GFDI protocol reference](https://gadgetbridge.org/internals/specifics/garmin-protocol/) and [Gadgetbridge’s Garmin device notes](https://gadgetbridge.org/basics/topics/garmin/).

## Physical acceptance

Bluetooth pairing, transfer and installation on a physical Forerunner 165 Music remain unverified.

On 29 November 2026, an epix Pro (Gen 2) 47 mm on firmware 27.18 received the 39,516-byte **Deets Probe 2D4C2C** with the phone's Bluetooth off and USB unplugged. The initial Connect IQ inventory did not contain the probe. The watch acknowledged the final offset and then acknowledged `SYNC_COMPLETE` 360 ms later. The probe was absent from the inventory about four seconds after the final offset and again 54 seconds after it, on a fresh Mac connection. The owner also checked the picker and found the probe missing. The same face appeared when the phone reconnected, without sending the file again. A fresh Mac connection alone had left it absent. The phone-side traffic was not captured.

A second phone-off upload, **Deets Probe 30632D**, stayed absent after an explicit Multi-Link close, a foreground event, a repeat sync completion event and a disconnect event. Reconnecting from the Mac while advertising the Connect IQ watch-face and app-management capabilities also left it absent. Adding the GFDI `SYNC` capability made the face appear on the next Mac connection. The owner applied it with the phone still disconnected and USB unplugged.

A fresh upload, **Deets Probe C5D6D9**, used only the added `SYNC` capability. It appeared in the Connect IQ inventory on the same Mac connection, about 3.5 seconds after the final offset acknowledgement. The owner found the new design in the picker, applied it and confirmed it ran with the phone disconnected throughout and USB unplugged. Deets now advertises that capability before uploading.

For direct helper runs, set `DEETS_WATCH_TRACE=1` to write UTC timestamps and transfer milestones to standard error. Standard output still carries the helper's JSON events. Compare the final offset acknowledgement, sync acknowledgement, inventory, picker and activation separately. Use a new design name for each upload. When comparing phone reconnection, leave USB unplugged and check for the same name without uploading again.

- With USB disconnected and no face with the test design name installed, pair from the editor and send design A. Record the watch size, firmware, pairing prompts, transfer result, whether the phone was connected, and when the face appears. Check the face with the display fully awake to verify the day background.
- With A active, send a visibly different design B once. Record whether B appears automatically and any watch action needed.
- Interrupt a later upload. Check whether the previously active face still works, then retry.
- Send again after disconnecting without repeating setup. Restart the watch while disconnected and record whether the face still runs.
