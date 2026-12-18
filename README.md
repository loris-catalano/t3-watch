# T3 Watch

Open a T3 Code chat from your wrist with the Amazfit Active 2 (round): pick the project, dictate or type, read the reply and answer.

## Install with T3 Connect

On the Mac, keep T3 Connect enabled in **Sharing and access**. Turn on Tailscale on the Mac and the phone, on the same private network: it is needed to transfer the package securely during installation. To prepare the app that will use the Cloudflare tunnel T3 Code already opened, run in the project folder:

```sh
npm run setup:connect
```

In Zepp open **Developer mode → Scan → Mini Program** and scan the QR code. If developer mode is missing, in **Profile → Settings → About** tap the Zepp logo seven times. When the app is on the watch, press Ctrl+C. You can then turn Tailscale off: T3 Connect uses the T3 Code tunnel.

On the Mac, start the separate authorization for Zepp:

```sh
npm run authorize:connect
```

The command detects the existing tunnel and authorizes T3 Watch in supervised mode through the one-time code from T3 Code. It checks API access and puts the link on the Mac clipboard. Paste it on the phone in **Zepp → T3 Watch → Link T3 Connect**. Keep the link private. When it expires, repeat the authorization without reinstalling the app. You can revoke it from **Sharing and access** in T3 Code.

After installation, the watch reaches Zepp over Bluetooth. Zepp calls the T3 Code MCP API through its Cloudflare tunnel and can use mobile data. In T3 Connect mode, **Dictate** opens the watch's system voice. The Mac must be on, awake, connected to the Internet and with T3 open. Zepp must stay active on the phone.

## Install with the local bridge

You need an Android phone with the watch connected to Zepp. Turn on Tailscale on the Mac and the phone, on the same private network: the initial transfer of the package, which contains the bridge key, goes through the VPN. To use the bridge at home, also connect the phone and the Mac to the same local network and run in the project folder:

```sh
npm run setup
```

To install and use it away from home too, turn on Tailscale on the Mac and the phone, on the same private Tailscale network, then run on the Mac:

```sh
T3_WATCH_TAILSCALE=1 npm run setup
```

This build tries the Mac's private Tailscale address and, if present at build time, its local network address too. When you are away from home you can use mobile data, with Tailscale on for both devices. With the first build, after installation you can turn Tailscale off and use the local network.

In Zepp open the watch's developer mode, **Scan → Mini Program**, and scan the QR code. If the mode is missing, in **Profile → Settings → About** tap the Zepp logo seven times. When the app is on the watch, press Ctrl+C.

There are no codes or pairing: the command puts the Mac's address and key inside the app and enables the bridge, which starts by itself at every login. It also builds the dictation transcriber: you need macOS 26 and the Swift tools (`xcode-select --install`). If they are missing, the app uses the watch's system voice.

## Usage

- **New chat**: pick the project (the most recent is at the top), then **Dictate** or **Type**, check the draft and tap **Send**. A new chat appears in T3 right away.
- **Provider**: the button above **Dictate** shows who will answer, for example Claude or Codex, and with which model. Tap it to change: the list contains the providers enabled in T3, including profiles you added. The choice stays after sending, for later chats too; until you make one, the last provider used in T3 applies. The model is the last one you used in T3 with that provider, otherwise its default. With a single provider the button is not there, and in an already open chat the provider cannot be changed.
- **Dictate**: the microphone starts right away. When the watch vibrates and shows **Listening**, speak: it stops by itself after 2 seconds of silence, with a warning one second before, or when you tap the screen. At most 60 seconds. If **Tap when you are done** appears, or if people nearby are talking loudly, the pause may not be recognized and a tap is needed.
- The text always becomes a draft: **+ Dictate** adds more words, **Edit** opens the keyboard, and nothing is sent until **Send**. **Cancel** discards everything.
- **Chat**: the last 10 T3 chats, most recent first, including those started on the Mac or imported. At the bottom, **Show more** adds 10. Tap a chat to read the latest reply.
- **Reply**: continues the open chat. With **Chat** you go back to the list at the same spot.

## Limits

- The Mac must be on, awake and with T3 open. Zepp must stay active on the phone, close to the watch for Bluetooth. Away from home, Zepp reaches the Mac through T3 Connect or, for the bridge build, through Tailscale.
- With T3 Connect, the permissions approved for T3 Watch apply. With the bridge, chats start with full access, the T3 CLI default. If the agent asks for confirmation, answer from T3.
- Prompts up to 3000 characters, replies up to 3500. The rest is read in T3. No background notifications.
- Automatic dictation uses the Mac's language. For another one: `T3_WATCH_LANG=en-US npm run enable`. The first time macOS may download the speech model.
- At least 2 seconds pass between two dictations: closer together, on another Amazfit model, they could block the microphone until restart.

## Troubleshooting

| Message | What to do |
| --- | --- |
| Mac unreachable | Check that the Mac is awake. Away from home, check that Tailscale is connected on both. If you still have the local build, reinstall with `T3_WATCH_TAILSCALE=1 npm run setup`. |
| T3 Connect is not responding | Check that the Mac is awake and that T3 Connect is enabled in T3 Code. |
| T3 authorization expired or revoked | Repeat `npm run authorize:connect` and paste the new link in Zepp. |
| T3 is not responding, Send failed | Open T3 on the Mac and tap **Retry**. |
| App needs updating | The app on the watch is older than the bridge: repeat `npm run setup`. |
| The microphone won't start | Tap **Retry**. If it happens again, restart the watch. Meanwhile use **System voice** or **Type**. |
| Microphone unavailable | Close and reopen the app. In the log, `error=` says which step failed. |
| Audio not sent | The audio is still on the watch: check Zepp and tap **Retry**, without dictating again. |
| The Mac could not transcribe | Repeat `npm run enable` on the Mac and read what it says about dictation. |
| Dictate opens the system voice keyboard | The Mac lacks the transcriber: see Install, then `npm run enable`. |
| Provider no longer available | It was disabled in T3: go back to the menu and pick another. |
| The provider button is missing | You need more than one enabled provider, signed in from T3. |
| Request rejected | Check automatic date and time, then reinstall the app. |

The bridge log is at `~/Library/Logs/t3-watch.log`. `npm run disable` stops it and removes the automatic start, `npm run enable` restores it. Repeat `npm run enable` also after changing the Node version.

## How it works

With T3 Connect, Zepp sends HTTPS requests to the MCP API to list projects and chats, read replies and send messages. The OAuth authorization stays in the Zepp settings. The Connect build contains no keys and uses the system voice to get the text before sending. New sends use an identifier that is kept even when you tap **Retry**, so T3 can recognize a request it already received.

### Local bridge

The watch sends requests to Zepp over Bluetooth. Zepp contacts the bridge on the Mac (port 47863) over the local network or through the Tailscale VPN. The bridge hands the request to the `t3` CLI and sends the reply back along the same path. Tailscale lets the phone reach the Mac over the Internet, without opening public ports on the router.

Messages between phone and Mac are encrypted with XSalsa20-Poly1305. The bridge discards requests without the key, old ones or repeated ones, even after a restart. The key is in `~/.config/t3-watch/key` and in the installed package, so do not share `watch/dist` or the QR code. Installation uses Tailscale and a random temporary path: the HTTP download goes inside the VPN. Do not open port 47863 to the Internet. If the key has been exposed, stop the bridge with `npm run disable`, delete the key file and repeat the installation on a trusted Tailscale network.

The T3 Connect link contains a token with access to your chats: do not share it and be careful with synced clipboards. **Unlink** in the Zepp settings deletes the copy from the phone; to revoke the token on T3 too, use **Sharing and access** in T3 Code.

The CLI does not list projects or the chats of all projects: the bridge reads them, read-only, from T3's local database (`~/.t3/userdata/statev2.sqlite`). Providers come from the state files T3 writes in `~/.t3/caches`, and the choice made from the watch is in `~/.config/t3-watch/provider`: delete that file to go back to following T3. A T3 update might change these formats; without the provider files the app works as before, without the button. As in T3, the list excludes archived chats, subagents and side chats.

The list carries only titles: the content is requested from T3 when you open a chat. Every request from the watch says which chat it refers to, and the bridge accepts it only if the chat exists and is visible in T3. This way a reply cannot end up in another chat.

Dictation: the watch records in Opus in its own private space and sends the file in 3000-byte pieces, already while you speak. The Mac replies each time with which byte to continue from, so a lost or repeated piece does no harm. The pause is recognized on the watch, without decoding the audio: from the first symbols of each SILK packet the voice bit, the gain and the spectrum shape are read, which together give the volume. Only speech close to the volume of the person dictating counts as speech, and the recording ends when almost none is left in the last 2 seconds. If the file does not grow during recording or the packets are of another type, it ends with a tap. The Mac transcribes locally with Apple's speech APIs (`bridge/stt.swift`, built into `~/.config/t3-watch/stt`). The audio on the Mac stays in memory and never touches the disk; on the watch it is deleted after transcription.

Every dictation leaves a line of measurements only in the log, never the text:

```
Dictation end=silence startup=320ms start_event=yes file_grows=yes packets=319 silk=yes toc=72 speech=1960ms compute=90ms stop_event=yes bytes=9567 upload=1012ms/3 transcription=516ms result=text
```

`end` says why it stopped: `silence`, `touch`, `empty` (6 seconds without voice), `timeout` (60 seconds), `system`, `mute` (the microphone did not start), `denied` (missing permission). `startup` goes from the tap to the recording, `compute` is the time the watch spent recognizing the pause, `upload` is the transfer time and the number of pieces, without the last one. At the end `error=` may appear, with the microphone step that failed (`create`, `format`, `start`) and the firmware message.

A `Trace` line follows, at most 1300 characters, to tune the pause on real recordings: two characters every 100 ms, volume and voice presence. It contains no audio or words. The first character, in the base64 alphabet, is the volume in 1.5 dB steps; the second is 6 × packets with voice + packets with vowels, each from 0 to 5.

The firmware grants only one recorder at a time: while the first is alive, another `create(id.RECORDER)` returns nothing, and a listener that references the recorder keeps it alive. That is why the app uses just one.

Do not use `@zos/crypto` in the watch app: `encryptKey` freezes the Active 2 firmware. Also avoid `TransferFile`, reported to cause restarts on the same model.

`npm test` builds the package and tests the Zepp service, the bridge and the interface.
