# Phone setup and local mobile development

This preview connects an Expo mobile app to the Node daemon on your Mac. It groups Chats by Worktree, creates Worktrees, shows transcripts and live text, sends text, photos and files, stops or continues a turn, and answers approvals and questions. It also supports model, effort, fast-mode and permission settings, Chat rename/archive/restore, and read-only changes and file diffs. The daemon owns the state and keeps running when the app disconnects.

## Pair with your Mac

1. In the desktop app, open **Settings > Phone & sharing** and turn on **Allow devices to connect**.
2. In the installed phone app, add a computer and scan the pairing code.
3. Open a Project from the sidebar to follow its Chats, or create a new Chat.

Your Mac runs the agents and must stay awake and online. Desktop and phone share the same daemon, Chats and Worktrees. Automatic pairing probes the LAN and Tailscale addresses in the link at once and takes the first in link order that answers, waiting at most 75 ms for an earlier one, then falls back to the public encrypted relay at `relay.milagre.cloud`. A reconnect tries the last address that worked first while the computer still advertises it, and the phone's first call gives the LAN 175 ms before it dials the relay; an unanswered LAN probe never holds the relay dial longer than that. No Cloudflare account or tunnel is needed. A configured named Cloudflare tunnel remains supported.

Slow networks are paid in bytes and round trips, so the wire is built to spend few of both. Compression happens before sealing, because sealed bytes don't compress (the relay only ever sees ciphertext). A phone's hello lists `deflate` and `bin`: the host then deflates text replies of 1 KB or more and sends each reply part as raw bytes after a small JSON header instead of base64. The host's accept lists what it takes in turn, `bin` and `raw-parts`: the phone then sends request parts the same way, as raw bytes after a JSON header, and posts an attachment's parts to `/attachments` as `application/vnd.milagre.attachment-part` (the part's JSON without `base64`, then its bytes), two at a time once the first has created the transfer. The host writes each part at its offset, so parts may land in either order, and keeps one queue per transfer, so one device's upload never waits on another's. A 10 MiB file costs 18.7 MB on the wire as base64 JSON inside base64 request parts, and 10.5 MB this way. A desktop dialing another computer lists `zframe`: the host deflates each sealed payload of 1 KB or more (`0x02` then the deflated bytes) through one ordered queue per connection, and counts what waits there against the peer budget. Hosts and clients without a cap send exactly what they did before. Opening a Project is one request (`/snapshot` with `X-Milagre-Open`; an older host answers without `opened` and the phone falls back to `project:open` then `/snapshot`), and the snapshot's `Since` numbers outlive a reconnect, so returning gets a patch. A Chat first reads six turns, paints them, then reads the full 20-turn window behind them; only that settled window is cached on disk. The host reads a Chat page with a bounded backwards scan of `chats.db` instead of loading the Chat. The phone keeps its sockets across backgrounding; on return it pings, and if no pong comes within 150 ms it dials a replacement in parallel and keeps whichever answers first. A socket that receives nothing during a whole request (pings run every 20 s) is closed so the next request dials fresh. `scripts/perf/phone-open.cjs` measures all of this through a throttled local relay.

For private access, join both devices to the same LAN or Tailscale tailnet and leave **Allow on local network** on. In desktop Settings > Phone & sharing > Pair a device, choose **LAN or Tailscale only**, then scan the QR code or copy the link to another Mac. The receiving desktop and phone also offer **LAN or Tailscale only** when adding a computer. Private pairing uses the pinned encryption key and the same ten-minute pairing window; a new phone or desktop still needs the owner's Allow, and both screens show the same six-digit code to compare first. Its saved link has no public relay fallback.

Tailscale must already be installed and connected on both devices. Milagre uses its existing network interface; it does not install Tailscale or change the user's tailnet. Older pairing codes keep working; create a new code to include private addresses before the first connection.

Repository-provided Worktree setup commands pause for review on desktop or phone, even with Full permissions. **Run once**, **Trust this version** and **Skip setup** have the same [scope and behavior on both clients](desktop-guide.md#permission-modes). Reconnecting the phone restores a pending review.

The pairing code grants access to your agents. Keep it private. New phones can pair for 10 minutes after the code is shown, and each one waits until you allow it on the computer: the computer shows **{phone} wants to pair** with a six-digit code, the phone shows the same code, and you compare them before choosing Allow or Deny (on a computer without a screen, `milagre devices allow CODE`). Phones that already paired keep working; a removed phone, or one that reset its key, asks again. **Reset access** forgets paired phones and creates a new token. On iOS, pairing keys and saved-computer credentials are kept in the Keychain with `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` (existing `WHEN_UNLOCKED_THIS_DEVICE_ONLY` entries upgrade on their first unlocked read) so Milagre can reach paired computers while the iPhone is locked after first unlock since restart (for CarPlay), while staying device-bound and unreadable before first unlock.

## View a running simulator or emulator

1. Start an iOS simulator in Xcode or an Android emulator on an Apple silicon Mac. For Android, install Android SDK Platform Tools; Milagre finds `adb` through `ANDROID_HOME`, `ANDROID_SDK_ROOT`, the standard macOS SDK directory, or `PATH`.
2. Open a Chat on desktop or the paired phone and select the phone-icon **Simulators** pill beside Subagents.
3. Choose a device if more than one is running. Tap or drag its live screen; use the **Home** and **Rotate** icons and the device's onscreen keyboard. Android also has **Back**. **Type and paste** (the keyboard icon) types text, pastes your clipboard and copies the simulator's clipboard back.

The list is machine-wide, labeled **On this Mac**. Opening the viewer starts capture; closing it stops capture without shutting down the simulator. One viewer controls each device. **Take control** transfers control from another viewer. Hiding the app closes the stream; returning reopens it. Dropped connections retry automatically up to five times with increasing delays. **Retry** starts another attempt.

This version supports iOS simulators and Android emulators hosted on Apple silicon Macs, and iPhones on a cable through Baguette (below). Physical Android devices are excluded. It uses the existing mobile WebView and requires no new mobile runtime. The controls follow the app theme, including changes while viewing. If the picture updates but controls do not respond, More offers an explicit input reset with confirmation before it closes the simulator's apps. Xcode can report successful input delivery while the guest ignores it, especially around startup; Milagre does not restart devices automatically. Android capture can also fail when ADB stalls after a saved emulator snapshot; retry, or cold-boot that emulator manually if it persists.

Current hosts relay simulator frames over the existing authenticated phone connection, including its encrypted public relay. The private helper address and token never reach clients. Closing a viewer stops its frame requests and closing the last viewer stops capture. Failed capture channels are replaced on reconnect even when another viewer still holds the old channel.

Video is H.264 wherever the viewer can decode it. The host lists `formats` (`video/avcc`, `image`) when a viewer opens, and the viewer names one on each frame request, so a newer viewer never sends fields an older host would reject, and a viewer that names none gets images as before. Desktop and phone pick `video/avcc` when WebCodecs is present (Electron, iOS 17+ WebKit) and the decoder accepts the stream; otherwise, or when the decoder refuses the stream before the first picture, they ask for images. iOS simulators stream serve-sim's `stream.avcc` (the same envelopes Simlock relays; the helper runs with `--transport h264`, and MJPEG stays available for image viewers). Android emulators stream serve-emu's websocket from the emulator's gRPC screen API (`--stream-source grpc-screenshot --encoder hardware`, VideoToolbox), whose Annex-B access units the host rewrites into the same envelopes. That helper also runs with `--transport h264`: serve-emu refuses websocket video while its transport is `webrtc` (`stream_transport_locked`), and every viewer would quietly fall back to `adb screencap` pictures at one or two frames a second. Image viewers of an emulator still get bounded `adb screencap` snapshots; PNGs over 2 MiB are resized and encoded as JPEG on the Mac. When the emulator's gRPC capture can't start (serve-emu enables it with `adb emu grpc` when missing, so this means the emulator refuses it), the helper's health never reports streaming, and the host restarts that emulator's helper with scrcpy capture, which feeds the same websocket.

A still screen sends almost nothing. Both encoders keep re-sending a still picture (serve-sim at a 5 fps idle floor, serve-emu every 500 ms) as deltas that differ only in their slice header. The host marks those repeats and holds them while a viewer's frame request waits, so the viewer gets them in one batch when its 8-second wait ends (under the 12-second request timeout of current and older viewers), or in front of the next real change, and their decoding references stay intact. An unchanged JPEG or PNG is not sent again either. H.264 viewers poll status every 3 seconds instead of every second, since frames carry it. H.264 viewers request the next batch as soon as the last one is decoded; only image viewers wait 67 ms between frames, a rate cap on 100–250 KB pictures.

A joining or lagging viewer that would replay more than 30 frames gets a fresh keyframe instead: serve-emu takes a `reset-video` message, and serve-sim, which has no keyframe request, starts a new group when its bitrate changes by one bit per second. If no keyframe arrives within a second the group is replayed. A group past 300 frames asks for a keyframe too, so a long still screen never makes a viewer replay minutes of repeats.

The encoder is one per device, so quality is per device, not per viewer: neither helper accepts settings on a stream. Each H.264 viewer asks for `full` (a desktop on the same computer: 60 fps, up to 1600 px, 6 Mbps) or `reduced` (the phone, and a desktop viewing another computer's device over a Link or the relay: 30 fps, up to 960 px, 1.5 Mbps), and the host sets the device's encoder through the helper's stream settings to `full` while any H.264 viewer wants it, else `reduced`. A phone watching next to a desktop therefore gets the desktop's quality. On Android each change restarts capture, so it costs a keyframe and a short pause.

**Handheld** in the phone viewer's header gives the simulator's screen the whole phone: black around it, no header or controls, the device's shape kept, and touches landing on the simulated screen. One floating button, faded until touched, drags anywhere and settles against the nearer side edge; the phone keeps its spot for next time. Tapping it opens a menu with **Home**, **Back** (Android), **Rotate**, **Take control** while another viewer controls the device, **Reconnect** after a dropped stream, and **Exit handheld**. The backdrop under the menu takes every touch, so none reaches the simulator, and the phone's screen stays awake meanwhile. There is no App Switcher: the input helper has no button for it. On an iPad the viewer leaves the side panel for a full-screen view. Android's Back button closes the menu, then leaves handheld mode; closing the viewer, leaving the Chat or choosing another device also leaves it. On desktop the counterpart is the viewer filling the window: the expand button beside **Close simulator**, or ⌘⇧F (rebindable as "Fill the window with the simulator"), toggles it, and Escape leaves it before it would close the viewer.

The captured display owns its hardware cutouts. The viewer adds the outside bezel but never paints a second Dynamic Island, notch or camera over the image. Model names and rotation cannot move or reshape a cutout in the stream. Desktop and mobile use the same renderer and grouped control rail; More expands additional controls inline without covering the captured display.

### Typing, paste and copy

On desktop, click the device screen and type: keys go to the simulator while the screen has focus. Letters, digits, punctuation, Enter, Escape, Backspace, Tab, arrows, Home/End/Page keys and Shift, Control and Option are forwarded as USB HID usages (iOS) or Android keycodes with modifier state. Command chords stay with Milagre, so its shortcuts keep working; Command-V pastes the desktop clipboard into the simulator and Command-C presses Copy in the simulator, then brings its clipboard back. Click outside the screen to give keys back to Milagre. An iPad with a hardware keyboard uses the same passthrough when its web view delivers the key events; a phone uses the panel.

**Type and paste** opens a text field with **Paste clipboard** and **Copy from simulator**. On iOS, text that a US keyboard can type goes in as keystrokes; any other text, and every paste, is written to the simulator pasteboard and then Command-V is pressed as separate HID key presses (Left Command down, V down, V up, Command up), so accents and emoji arrive intact. The helper's own paste message is not used: its Command-V did not reach the guest while the software keyboard was up. **Copy from simulator** reads the simulator pasteboard without a keystroke; Command-C on desktop presses Command-C the same way, waits briefly, then reads it. Android emulators take ASCII text, typed through scrcpy, and have no copy. Paste and typed text are capped at 64 KB and 2,000 characters.

Only the controller types: other viewers see the controls disabled next to **Take control**. The host advertises the feature with `keyboard` (and `copy`) in the viewer status, so an older host hides the panel and leaves keys with the page; Simlock leases don't advertise it yet. Agents keep typing through their own device tools (argent, simctl, adb), so there is no MCP tool for this.

On iOS, the Device Hub input-mode flag is a diagnostic hint rather than confirmation that touches are blocked. The viewer stays Live and offers **Reset input** if touches stop responding. Resetting requires confirmation because it restarts the simulator's home screen and closes its apps. Older hosts' `inputBlocked` hint is treated the same way.

For iPhone Duo, hosts whose helper reports hinge support expose **Closed**, **Book** and **Open** in one group and **Laptop** and **Tent** in another. More offers a custom hinge angle from 0 to 180 degrees. Desktop and mobile share these controls. Only the current controller can change the pose. A helper acknowledgement alone does not mean the panel has changed: input stays disabled until native observation, panel geometry and fresh captured pixels agree. A change that fails or cannot settle reconnects with fresh input ownership. The viewer follows the helper's active framebuffer rather than drawing a simulated fold. Running the Duo device requires Xcode 27.1 and the iOS 27.1 runtime. The bundled host helper is pinned to Expo Device Hub 0.18.0, which fixes Tent dispatch on that runtime. Older hosts and ordinary simulators keep their existing controls.

Older hosts still use direct WebRTC video. For that compatibility path, remote connections may need a TURN service configured with `MILAGRE_SIMULATOR_TURN_URLS` (comma-separated `turn:` or `turns:` URLs), `MILAGRE_SIMULATOR_TURN_USERNAME`, and `MILAGRE_SIMULATOR_TURN_CREDENTIAL`. Use issued, time-limited client credentials, not the service's administrative key. TURN is not needed by the relayed frame path. Physical-phone and separate-network verification remain release gates.

## View an iPhone on a cable (Baguette)

[Baguette](https://github.com/tddworks/baguette) drives a paired iPhone on a cable through Xcode's CoreDevice. Milagre doesn't install or bundle it; it looks for `baguette` 0.3.0 or later on the host's `PATH`, `/opt/homebrew/bin` and `/usr/local/bin` (`brew install baguette`). **Settings › Phone & sharing › Simulators** says whether it was found, its version and path, on desktop and phone.

1. Pair the iPhone with Xcode, turn on Developer Mode, plug it in, and unlock it.
2. In a Chat's **Simulators** pill, **Attach simulator** lists it under **iPhones on a cable**, after the simulators. Agents see it in `simulator_list` as `baguette:<UDID>` and attach it with `simulator_attach`, the same as a simulator; the attach guidance gives the UDID to pass to `baguette` or `xcrun devicectl`.
3. Opening it starts one `baguette serve --host 127.0.0.1 --port <free port> --no-plugins` on the host. Every phone viewer shares it; it stops 30 seconds after the last one closes, and when the host quits.

Milagre lists phones with `baguette list` (ready, physical iPhones and iPads only) and streams `WS /devices/<UDID>/stream?format=avcc`, asking for half scale, 30 fps and 3 Mbps. Each binary message is a one-byte tag and its payload; the host wraps it in the serve-sim envelope and relays it like a Simlock lease, so the viewer decodes it with WebCodecs (Electron or iOS 17+ WebKit). Touches go up the same socket as `touch1-*` and `touch2-*` in device points, scaled by the phone's `definition.json` screen size. A press in the top or bottom 7% waits for its first move: a drag becomes an edge swipe (Home, Notification Center), a tap stays a tap. **Home** is a swipe up from the bottom edge. The status a phone reports carries `capabilities: ["touch", "home"]`; the viewer, its typing panel and the phone's handheld menu hide Rotate, Back, Reset input and typing, and the host refuses those controls, keys, typed text, paste and copy. Baguette has no buttons, keys, scroll or orientation for a phone yet, so turn it and type on it by hand. A phone off its cable is listed as stopped in the Chat until it comes back.

`baguette serve` trusts any request whose `Host` and `Origin` are loopback, so while it runs, any process on the host, or a page served from `localhost`, can drive the phone and the host's simulators through it. Those processes can already drive simulators with `simctl`; installing Baguette is the opt-in, the server runs only while a phone is viewed, and it never listens beyond `127.0.0.1`. Frames reach other devices only through the host's authenticated connection and relay, like a simulator's.

## Lease a device from Simlock (Experimental)

[Simlock](https://github.com/callstackincubator/simlock) leases one simulator or emulator per agent from a worker on your Mac or a gateway in front of several machines. Milagre doesn't install or run it. The integration follows T3 Code's Simlock host and needs simlock 0.4.0 or later with `capabilities.stream.enabled` and `capabilities.input.enabled` on the worker (and on the gateway, if there is one).

1. In **Settings › Experimental**, turn on **Simlock devices**. Leave **Gateway** empty to use a worker on this Mac: Milagre reads its address and agent token from `~/.simlock/agent-device-profile.json`, or from `AGENT_DEVICE_DAEMON_BASE_URL` and `AGENT_DEVICE_DAEMON_AUTH_TOKEN`. For a gateway, enter its origin and an agent token from `simlock --gateway token create --role agent`, then **Save and check**.
2. New Chats get `simulator_lease`, `simulator_lease_models` and `simulator_release`. A lease is opened through Milagre's pinned agent-device (`connect proxy`, then `open`), attached to the Chat, and handed to the agent as a launcher bound to that session. Installs are accepted only from the Chat's folder.
3. Watch it from the **Simulators** pill on desktop or phone. **Attach simulator** also lists the pool's models to lease by hand, and the device's ✕ returns it to the pool, wiped.

The host renews each lease every two minutes with a ten-minute TTL and ends it at **Return a device after**; a lease Milagre stops renewing (a crash, a quit or a host restart) ends on its own one TTL later and leaves its Chat. Returning a frozen device waits at most 20 seconds for agent-device before Milagre ends the lease over HTTP. **Devices at once** caps leases per Mac; Simlock separately caps leases per token (`lease.maxPerRequester`). The token stays in a private file in the host's data folder and goes only to its gateway; clients never receive it. Video is the lease's H.264 stream relayed as serve-sim envelopes and decoded with WebCodecs in the viewer, so it needs Electron or iOS 17+ WebKit; leases have no image fallback and no keyframe request. Hinge controls and input repair are not offered for Simlock devices. Milagre doesn't boot, slim or verify leased devices: slimming is the worker's `ios.defaultMode`, and simlock 0.4.0's slim step fails on the iOS 27.0 runtime, so those leases run full.

## View the agent's browser

1. Have the Chat's agent open a Chromium browser with a DevTools port, for example `--remote-debugging-port=0`, or tools such as chrome-devtools-mcp configured with one. agent-browser needs no setup: each Chat has its own session and its pages show by themselves.
2. Select the **Browser** pill left of Simulators. A single page opens directly; with several, choose one by its title and URL.
3. Interact with the site normally: select text, type, scroll and use Reload.

The Browser offers pages owned by this Chat or explicitly attached to it. Opening one loads its address in this device's WebView, with independent navigation and sign-ins. It never streams the computer's screen or controls the agent's page. Public sites load directly. Local servers use a reachable LAN/Tailscale address; otherwise the computer opens an authenticated Cloudflare HTTP/WebSocket tunnel. A direct private address that fails to load retries through that proxy. Hard-coded links to other localhost origins still need reachable addresses or their own proxy; the proxy does not rewrite application source.

## Try the demo

From the repository root:

```sh
npm ci
npm run mobile:demo
```

Press **Shift+i** in that terminal and select **Milagre Local** (or your chosen iOS simulator). Expo installs its matching Expo Go app if needed. On Expo Go's first launch, dismiss its developer-menu tutorial.

1. Tap **Connect to computer**. The temporary demo connection is filled in.
2. Open **Mobile playground**, then **Hello from your Mac**.
3. Send a message. The labeled demo agent replies through the real core, socket and HTTP bridge.
4. Send `approval`, `question`, or `slow` to try approval controls, answers or Stop. Disconnect and reconnect to see saved messages and pending requests.
5. Press **Ctrl+C** in the demo terminal to stop Metro, the bridge and the demo daemon. The command prints the temporary Project location; its saved Chat remains there for inspection. A later demo run creates a fresh Project.

The demo is deterministic and uses no provider account. It never opens your development repository. Do not mistake its replies for model-generated output.

## Use an installed provider

The persistent host starts the real providers installed and logged in on your Mac:

```sh
npm run mobile:host -- --project /absolute/path/to/a/Project --stay-awake
```

Omit `--project` to choose a Project in the app. The separate profile defaults to `~/.milagre-mobile`; use `--data-dir /absolute/profile` to choose another. The command prints the private connection-file path, then a QR code and the same pairing link. In the app, choose the scan option and point the camera at the QR code; the app fills in the address, token and computer name. Pass `--no-qr` to print only the link. The QR code and link contain the token, so do not share or screenshot them. To pair by hand instead, enter the address and the token from the connection file. Leave **Remember this computer** selected to save the connection in platform secure storage. **Forget this computer** removes the saved connection. Tokens remain stable across host restarts; to rotate one, stop the host, remove its `mobile-connection.json`, restart and connect again.

Ctrl+C stops the host cleanly. On macOS, `--stay-awake` keeps the computer awake while the host runs; it does not keep a closed laptop lid awake. The separate daemon/bridge commands below remain available.

### Share the desktop's Chats

The current desktop starts or attaches to the persistent daemon using its Electron userData profile. The mobile bridge can attach to that same daemon, so both clients see the same saved Chats and provider sessions. First launch the current desktop, then use its actual profile path below. The path can differ between development, packaged and explicitly configured launches; the host's `daemon:status` response identifies it. Do not point `mobile:host` at an already owned desktop profile: that command starts its own daemon.

```sh
# Replace this with the profile used by the running current desktop.
MILAGRE_DESKTOP_PROFILE="/absolute/path/to/desktop/userData"
npm run daemon -- status --data-dir "$MILAGRE_DESKTOP_PROFILE"

# Attach only the HTTP bridge. The connection file must not exist yet.
npm run daemon -- bridge --data-dir "$MILAGRE_DESKTOP_PROFILE" --connection-file /tmp/milagre-desktop-mobile-connection.json
```

In another terminal, run `npm run mobile`, choose the simulator with Shift+i, and enter `http://127.0.0.1:8787` plus the token from that connection file. Open the same absolute Project path as desktop. Closing desktop leaves its daemon running; Ctrl+C in the bridge terminal disconnects mobile without stopping the daemon. If the daemon stops or an update restarts it, restart the bridge and pair using a new connection file.

This attaches clients without copying or migrating state. A desktop from before the shared-daemon change still owns an embedded runtime: close that older app cleanly before launching the current build with its existing profile. No command here replaces a running app or steals its locks. See [daemon recovery](development.md#local-daemon) if ownership fails.

### Separate daemon and bridge processes

For an isolated trial, close the chosen Project in other Milagre hosts first, or use a temporary Project. The separate daemon has its own profile and cannot open a Project already owned by desktop.

Run each command in a separate terminal, from this repository root:

```sh
# Terminal 1: use a separate profile, not desktop userData.
npm run daemon -- serve --data-dir /tmp/milagre-local-profile

# Terminal 2: connection-file must be a new file.
npm run daemon -- bridge --data-dir /tmp/milagre-local-profile --connection-file /tmp/milagre-local-connection.json

# Terminal 3: start the mobile app without demo defaults.
npm run mobile
```

Press Shift+i and choose your simulator. Enter `http://127.0.0.1:8787` and the token from `/tmp/milagre-local-connection.json`. Open an absolute Git Project folder on your Mac. Start a Chat with your installed, logged-in Codex or Claude provider; the model menu uses the provider's reported models and capabilities. Permissions default to **Ask approval**.

Stop Metro and the bridge with Ctrl+C. Stop the daemon cleanly with:

```sh
npm run daemon -- stop --data-dir /tmp/milagre-local-profile
```

The connection token is regenerated on each bridge launch. Use a new connection-file path or remove the old file after its bridge has stopped. With Remember this computer selected, the mobile app keeps the token in platform secure storage. Turn it off for a connection held only in memory. Failed sends retain the draft and are never automatically retried; check the Chat after reconnecting before sending again.

## Connect from any network (Cloudflare)

A named Cloudflare tunnel gives the Mac a fixed HTTPS address, and Cloudflare Access drops every request that lacks the phone's service token before it reaches the Mac. The bridge still checks its own token on top.

One-time setup, with a domain whose DNS is on Cloudflare and Zero Trust enabled on the account (the Free plan is enough):

1. Create an API token (My Profile → API Tokens → Custom token) with Account → Cloudflare Tunnel: Edit, Access: Apps and Policies: Edit, Access: Service Tokens: Edit, and Zone → DNS: Edit for that domain.
2. Run `CLOUDFLARE_API_TOKEN=... npm run mobile:cloudflare -- --domain example.com`. It creates `mac.example.com`, the tunnel pointing at `127.0.0.1:8797`, the Access app and its service token, and saves them to `~/.milagre-mobile/cloudflare.json` (0600). Running it again reuses everything; `--name` picks another subdomain for a second Mac.

Then start the host with `npm run mobile:host -- --cloudflare --desktop` and scan the QR code. `--desktop` shares the Milagre app's daemon, so the phone lists the app's recent Projects and its running Chats; without it the host runs its own profile in `--data-dir`. Use `--desktop` only with a Milagre app new enough to run the daemon, never next to an older build that runs Projects in its own process. The pairing link carries the Access service token, which the app keeps in secure storage with the bridge token. Anyone holding the QR code can reach the Mac, so treat it like a password. To revoke every paired phone, delete the service token in Zero Trust → Access → Service credentials and run `mobile:cloudflare` again.

**From the app.** Settings › Phone & sharing runs the same bridge inside the daemon, so no `mobile:host` is needed: turn on "Allow devices to connect" and scan the QR code. If `cloudflare.json` exists in the app's data directory (`mobile:cloudflare --data-dir <userData>`), the daemon also runs the named tunnel; otherwise the daemon reaches the phone through the public relay (`relay.milagre.cloud`) and the QR carries the relay address, this Mac's id and public key. New phones can pair for 10 minutes after the QR is shown (Settings shows the countdown and offers "Allow pairing again"), and each waits for Allow under **Waiting for approval** with the code it shows; a phone that already paired is not affected. A phone paired over the tunnel alone has no device key on this Mac, so it stays on the tunnel: the relay and LAN routes take a pairing through the relay or the LAN, which asks for Allow. The bridge itself still listens on `127.0.0.1:8797` only. "Reset access" makes a new token and forgets every relay phone, so paired phones scan again. The setting lives in `mobile.json` in the data directory and survives restarts; the commands `phone:status`, `phone:set-enabled`, `phone:reset` and `phone:open-pairing` are not available through the bridge itself. Settings › Phone & sharing also lists each phone that paired through the relay or the local network, with its name and when it was last seen, and removes one; a removed phone can pair again only once the code is shown again. `devices:list` and `devices:remove` are not available through the bridge either.

`npm run mobile:host -- --tunnel` opens a temporary Cloudflare Quick Tunnel instead: no account, a random `trycloudflare.com` address that changes on every start, and no Access in front.

For a named Cloudflare tunnel, TLS ends at Cloudflare's edge and Cloudflare can see the traffic. The default public relay forwards encrypted frames and cannot read Chat traffic.

Webhook Routines are the exception: their payloads are not end-to-end encrypted. A webhook Routine's URL (`https://relay.milagre.cloud/hook/<secret>`) is public so services such as Sentry can POST to it. The relay stores each delivery (body, headers and query, up to 256 KiB) before it answers 202, forwards it over the Mac's relay connection, and deletes it once the Mac acknowledges it. A Mac that is offline gets the delivery when it reconnects; the relay holds it for up to 24 hours, then deletes it unread. The relay never sees the optional signing secret: the Mac checks signatures. On the Mac, a payload waits in `routine-hooks.json` (readable only by you) until its Run's first message is sent, and goes at once when its Routine is gone, its signature doesn't match, or it is a repeat of one already handled. One whose Run fails goes too; anything left over is deleted after 48 hours. While any webhook Routine is on, the daemon keeps its relay connection open even with phone access off. Rotating the URL in the Routines form stops the old one at once. After Reset access, the Mac keeps the old relay identity only to collect the webhook deliveries the relay still holds for it, whether phone access is on or off, and drops it once that room is empty or after 25 hours.

## Connect through your own HTTPS endpoint

Use an HTTPS endpoint from your own reverse proxy, VPN or configured tunnel. It must forward to the loopback bridge and rewrite the Host header to that bridge's address. For an already configured ngrok account:

```sh
ngrok http http://127.0.0.1:8787 --host-header=rewrite --inspect=false
```

Enter the HTTPS endpoint and the host's connection token in the app. `--public-url https://your-endpoint` makes `mobile:host` write that address into its connection file. The token is still required for every request. Browser Origins are rejected. Remote plaintext HTTP and redirected endpoints are rejected by the client; use the endpoint's direct HTTPS origin.

TLS terminates at the proxy or tunnel provider, which can see traffic. This is not Paseo's encrypted relay. Keep HTTP request inspection off so connection tokens and Chat content are not recorded there. No remote endpoint starts automatically. Stop a test tunnel with Ctrl+C. Physical devices also need an installed build or access to the development bundler; the standalone simulator build does not need Metro.

### Temporary HTTPS test without an account

A [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) can test the same path using only a temporary Project:

```sh
cloudflared tunnel --url http://127.0.0.1:8787 --http-host-header 127.0.0.1:8787 --loglevel info --no-autoupdate
```

Use the printed HTTPS origin in the app. Keep logging at info or higher; debug logging can include request headers. The random URL lasts only while that process runs. Stop it with Ctrl+C. The same TLS-provider trust boundary applies. For regular remote use, configure a stable private endpoint; the test does not install a background tunnel service.

## Standalone iOS simulator build

With Xcode 26.4 or newer and its simulator runtime installed:

```sh
cd apps/mobile
CI=1 npx expo prebuild --platform ios --clean
CI=1 npx expo run:ios --configuration Release --device generic --output /tmp/milagre-mobile-release --no-bundler
```

The clean prebuild regenerates only the ignored iOS project. Expo 58 generates the `SceneDelegate` that Xcode 27 builds need to launch on iOS 27, so app config no longer opts into it. Keep native configuration in app config so it survives regeneration.

This generates the ignored native project and produces `/tmp/milagre-mobile-release/MilagreLocal.app`. Install that app on the chosen iOS simulator and launch **Milagre Local**. Metro and Expo Go are not needed. Run `mobile:host`, enter its connection, and keep that host running. A physical-device build needs signing and a reachable HTTPS host; this simulator artifact cannot be installed on a phone.

## Boundaries

- The HTTP bridge binds only to `127.0.0.1`. Every request needs its token; browser Origins and unexpected Hosts are rejected. Only the mobile command allowlist is available. RPC bodies are capped at 1 MiB and concurrent requests at 16. File uploads use a separate authenticated 7 MiB envelope for at most 5 MiB of decoded content.
- A live WebSocket signals snapshot changes. While it is unavailable, foreground snapshots poll every second during activity and every four seconds while idle. PR status refreshes every 30 seconds on the focused, foreground screen with at most two requests in flight. Chat renders Markdown, expandable tool output, live activity, agent counts and PR blockers. The composer opens native model/effort/permission controls and Photo Library/Files pickers and **Paste image**. With the native image-paste module installed, copying a screenshot and choosing Paste in the message field attaches it without using the + menu. Text paste keeps its normal behavior. Up to four attachments fit per message; photos are resized to 1024 pixels and capped at 160 KiB each, files at 5 MiB each. Persisted and agent-generated images are fetched through the bridge (see Images below). Chat initially mounts its newest 40 messages. Scrolling up loads older history while keeping the same message in view; **Show earlier messages** remains available, with Retry when a read fails.
- A phone or paired computer attaches only files inside the Chat's Worktrees (a Link Chat's too, on `link:send`), its `.milagre/images` folder or the host profile's `mobile-attachments` folder (resolved through symlinks, `remote-reach.cjs`); anything else is uploaded first. The Chat keeps each file's resolved path, and a preview of an attached file inside an open Worktree reads it only while it still resolves inside the open Worktrees (`attachment-preview.cjs`), so a link or folder pointed elsewhere after the send can't carry the grant out. A retry of a `chat:send` or `link:send` the same device already got accepted (same `clientMessageId` or `operationId`) goes on as accepted without a new check, so it still answers after a file is gone; any other device's, or a new send, is checked. Files dragged in on the computer itself may come from anywhere. At most 64 uploads are under way at once on a computer, 16 per device: a paired computer counts by its key, a phone on the sealed channel by the key the channel stamps in `X-Milagre-Phone`, and phones through a tunnel or proxy share one count.
- Uploaded files stay in the host profile for Chat history. Failed sends preserve drafts. Completed file uploads are verified and reused on retry for the same Computer, Project, filename and bytes. Reconnecting or restarting the host also reuses matching content; a lost upload response may transfer the bytes again but creates no duplicate file. Missing or changed remote files upload afresh. An unknown message-delivery outcome is checked against its settled receipt, without automatically resending an unconfirmed message. New managed uploads unused for 30 days are removed during startup and daily cleanup; a file submitted to a Chat is retained permanently, including archived Chats. Legacy uploads, originals, symlinks, unexpected directory contents and unreadable records are left alone.
- Local simulator and direct HTTPS host access are supported. Optional mobile push notifications use Expo Push Service (see below). The default encrypted relay is implemented; desktop startup does not install a login service.
- iOS works in Expo Go and a standalone simulator Release build. Android uses the same client; its host address is `http://10.0.2.2:8787`. Android runtime behavior still needs emulator validation.
- Demo connection defaults are injected into a local development bundle. Never publish that bundle or use this mechanism for a real remote token. The real workflow enters the token in the app.

## Push notifications

On an installed phone build, open **Settings > Notifications > Enable notifications** and allow notifications. Open Settings with the gear button on Computers. Waiting alerts cover approvals and questions; finished alerts cover completed and failed turns. Each has its own toggle. Notifications register for remembered computers, and the daemon sends them even when the mobile app and desktop window are closed. The Mac must be awake, online and running the daemon. Tapping an alert reconnects to its saved computer and opens the current Chat state. Alerts for the Chat being viewed are suppressed; a 15-second focus lease expires after the phone stops reporting activity.

Expo Go and simulator push registration are unsupported. They can still use the rest of the app and adjust notification preferences. Push requires an installed native build configured for notifications. Native changes and new builds require approval under [the mobile release rules](../apps/mobile/AGENTS.md). The existing EAS project ID is used. Configure iOS APNs credentials with `npx eas-cli@latest credentials --platform ios` (or during EAS Build), and configure Android FCM v1 credentials plus the matching `google-services.json` in a private build environment. If configuring that file, set its path with `android.googleServicesFile` in the app config. Never commit private credentials. Build with the existing `testflight` profile for iOS; Android needs its own signed development or release build profile. See [Expo setup](https://docs.expo.dev/push-notifications/push-notifications-setup/) and [sending/receipts](https://docs.expo.dev/push-notifications/sending-notifications/).

Delivery is best effort. The daemon caps its outgoing queue at 256 notices and its pending receipt registry at 1000. Requests time out after 10 seconds; transient errors retry after 1 and 3 seconds. Expo tickets and receipts remove tokens reported as `DeviceNotRegistered`. The first receipt check runs after 15 minutes; missing receipts get two more checks. Alerts expire after 5 minutes. Logs report generic delivery/configuration failures without push tokens or notification content. If enhanced push security is enabled in the EAS dashboard, provide `EXPO_PUSH_ACCESS_TOKEN` in the daemon's launch environment (including the Electron-launched daemon), never in mobile app config.

Chat titles, previews and navigation identifiers pass through Expo and Apple or Google; push is not end-to-end encrypted. No bridge token or Cloudflare Access credentials are included in notification payloads. Registrations live in `mobile-push.json` in the daemon's profile, written atomically with mode 0600. Turning off desktop Phone access or resetting access clears registrations. Turning off mobile notifications or forgetting a computer unregisters that device. When that computer is offline, the app keeps a private unregister retry in secure storage, including the credentials needed for removal. Those credentials are deleted after the removal succeeds. The forgotten computer is immediately excluded from notification navigation. Reopen Milagre while the computer is online to finish removal; until then, it can still send alerts.

Simulator notification injection bypasses Expo/APNs transport. Live APNs/FCM delivery and Android runtime behavior require signed physical-device validation.

## Home Screen and Lock Screen widgets (iOS)

The widget extension that draws the Live Activity also holds six widgets: **Running now** (small), **Worktrees** (medium), **Overview** (large), **Usage** (small, medium and large), a Lock Screen accessory (circular and rectangular) and **Call Angelo** (small). Long-press a widget and choose Edit Widget to pick the computer and, for Worktrees, which ones it lists; left unset, it follows the most recently active computer and its three most recent Worktrees. Usage has **Show**: Cost and Tokens open on Analytics and take one computer, Accounts opens on Accounts and takes the accounts to list, with Computers filtering that list. With one computer there is nothing to pick, so Worktrees and Usage hide the computer field: a hidden parameter whose default is set only when there are several decides it, because iOS can't read the computer count in a `parameterSummary`. A summary that ends up with no field at all makes iOS list every parameter, the hidden one too, so each keeps at least one field. iOS clears the picked accounts whenever Computers changes, which is why one field takes every computer instead of picking from one at a time. iOS gives widgets no swipe, so someone with more accounts than fit stacks two Usage widgets that each list other ones.

The phone app builds a `WidgetSnapshot` (`@milagre/shared/widget-snapshot`) from every remembered computer it reads: per computer its name, online state and when it was last seen, then the Projects, Worktrees and the Chats that are running or wait for you, each with a `milagre://` link. It carries titles, Project names, branches and line counts only: no tokens and no Chat text. The app writes it to `widget-snapshot.json` in the App Group `group.<bundle id>` a second after it changes (and once a minute while open), then reloads the widget timelines; answering a Live Activity question reloads them too. Widgets never reach a computer themselves, so they say when the data was last updated and show an offline computer muted with its last state.

The **Accounts** page of Usage shows a computer's accounts as agent logos, each in a ring of the limit it has used most: default accounts with a limit first, then other accounts with one, then accounts without, which keep an empty ring. Small shows four rings, medium adds each one's percentage and name, and large lists six with the limit's name, when it resets and the next limit. An account's own label shows only when its computer has another account of the same agent, and its computer's name only when the widget lists accounts of several. While it is open, the app asks each online computer for its saved usage every five minutes and for a new check once that is a quarter of an hour old, so an open phone adds at most four provider checks an hour. The limits travel in the snapshot's `accounts`, which an older widget ignores and an older app leaves out, so the snapshot stays version 1. A reading turns grey when it is an hour old, its last check failed, its computer is offline or every limit in it has reset since. The last readings are also kept in the app's documents, so a launch away from the computer doesn't empty the widget. Tapping opens `milagre://plan-usage?computer=<id>`, Usage on that computer. `ProviderLogo.swift` repeats the paths of `@milagre/shared/provider-logos`; a unit test keeps them equal.

The **Analytics** page redraws the cards of Usage › Analytics for one computer: small shows the past 7 days and how the agents split them, medium the past 90 days as a calendar, and large both with the three models used most. Show picks cost at API prices or tokens; a computer whose models have no price shows tokens either way. The host answers with its last report while it scans again, so the app waits for the finished scan and keeps the older reading if none comes. A reading turns grey when it is an hour old. Tapping opens `milagre://plan-usage?computer=<id>&show=tokens`.

Tapping the title of a Usage widget switches between the two pages in place. iOS doesn't tell an intent which widget was tapped, so the page is kept in the App Group under the widget's Show, size and picks: two widgets alike in all three switch together, and one that is resized or edited starts on the page Show names. Pages of widgets that are no longer placed are dropped when a timeline is built. iOS reuses the timeline it stored for a choice someone goes back to, without asking the extension, so such a widget can come back on the page it was last on; the title names the page it opens rather than toggling, so one tap still works.

The snapshot also carries the app's theme: its colors in light and dark, and whether the owner chose System, Light or Dark. Every Home Screen widget draws with those, so a widget stays dark when Milagre does, and the app writes it again when the theme changes. A snapshot without a theme draws in Milagre Blue. The Lock Screen, tinted Home Screens and the Live Activity keep their own colors.

**Settings › Notifications › Hide Chat titles in widgets** leaves titles out of the snapshot; widgets show the Project and branch instead.

The Overview buttons (New Chat, Needs you, Dictate) and Call Angelo are App Intents that only open the app: the intent saves its route in the App Group for a minute, and the app takes it once it is in front, whether it was closed, in the background or already open. `milagre://new-chat?computer=<id>&project=<path>[&worktree=<id>][&voice=1]` opens the composer, starting dictation with `voice=1`. Nothing a widget does stops, approves or sends anything.

**Call Angelo** opens Angelo and starts a voice call from the small widget, a control for Control Center, the Lock Screen and the Action button (iOS 18), Siri and Shortcuts, all through one `CallAngeloIntent`. The app draws the owner's mascot and writes it with Angelo's name and color to `widget-angelo.json` in the App Group once per launch and after a change, because the extension can't render its SVG. Only a route taken from the App Group starts the call: `milagre://call-angelo` is also a plain link that any app or web page can open, so as a link it opens Angelo and never turns the microphone on. A call waits up to 30 seconds for the computer to answer, and a tap during a call returns to it. It has no Lock Screen circle because tapping one didn't start a call on a real iPhone (#1684).

App Intents need the `com.apple.linkd` service, which `simslim` turns off: on a slim simulator, buttons, the control and Shortcuts do nothing, and a widget with an Edit Widget choice (all but Call Angelo) stays on its placeholder. Links still work there. To test those, slim the simulator with `--keep com.apple.linkd`.

The App Group is a new capability: the App ID and the widget extension's App ID need it in the Apple Developer portal before a signed build (EAS syncs it from the entitlements).

## Home Screen widgets (Android)

Android has **Usage** and **Call Angelo**, in the local module `apps/mobile/modules/home-widgets` and drawn with Glance. They show the same snapshot and mascot picture as on iPhone: `widgets.tsx` writes both through `widgets-native.ts`, which is the Live Activity module on iPhone and `MilagreHomeWidgets` on Android. The files stay in the app's no-backup folder. The other iPhone widgets have no Android version, and neither shows a Chat title, so Settings › Notifications leaves **Hide Chat titles in widgets** out there.

**Usage** picks its layout from its size in dp: up to 230 wide is the iPhone's small one, up to 270 tall the medium, anything larger the large. Its settings (Android 12 opens them from a long press, older versions when the widget is added) offer the same choices as Edit Widget, and the computer only when there are several. Android says which widget was tapped, so the title switches that widget alone, and saving its settings returns it to the page Show names. Between writes the phone redraws it every 30 minutes, the shortest Android allows, so an age or a reset can run that late.

The launcher switches between light and dark without asking the app. Rings and the calendar are therefore white pictures that Glance tints with a light and a dark color, never pictures with the color drawn in; before Android 12 they change at the next redraw.

The provider logos and the picker previews live in `apps/mobile/assets/android/widgets`, which the module's Gradle file adds as a resource folder.

**Call Angelo** starts `CallAngeloActivity`, which saves the route and opens the app. The activity isn't exported, so no other app can start a call.

Test a change to the widgets in a minified build (`./gradlew app:assembleRelease`), because a debug build hides what R8 strips. Glance, WorkManager and Room create classes by name, and their own rules keep those classes without their constructors, which crashed the app on every launch. `consumer-rules.pro` in the module keeps the constructors.

Anything that removes a permission in `app.json` removes it from the whole Android app. `expo-image-picker` with `microphonePermission: false` took `RECORD_AUDIO` away from calls and dictation, so it names the same reason as `expo-audio` instead.

## Images

`GET /media?projectPath=<abs>&path=<abs>` streams an image file to the paired app through the same authenticated bridge (token, Host and Origin rules). It serves only png, jpeg, gif, webp and heic files (checked by extension and file header) up to 15 MiB, and only from inside the Project's Worktrees, the Project's `.milagre/images` folder, the host profile's `mobile-attachments` folder and the folders where agents save generated images. Paths are resolved through symlinks first. Anything else returns 403, a non-image returns 415 and a relative path returns 400.

## Development checks

```sh
npm run typecheck:mobile
npm run lint --workspace @milagre/mobile
npm test -- --workspace mobile
npm test -- --workspace daemon
npm run export:ios --workspace @milagre/mobile
```

`apps/mobile` uses Expo Router and the default Expo monorepo Metro configuration. `scripts/start-mobile.cjs` selects IPv4-first DNS for Metro because Expo advertises `127.0.0.1`, while Node can otherwise bind only `::1` for localhost on macOS. Desktop React and mobile React resolve independently; existing desktop dependency versions are retained. The native UI's scrolling and choice controls live in `apps/mobile/src/ui.tsx`.

### Opt-in real-provider check

```sh
node scripts/check-mobile-providers.cjs --run
```

This uses the installed Codex and Claude accounts for one short no-tool prompt each in an isolated temporary Project. It checks the full mobile HTTP/socket/core path, restarts the host and verifies the token, saved Chats, provider session IDs and replies. It is excluded from normal tests and CI because it consumes provider quota. The saved temporary Project path is printed for inspection.

### Android capture packaging

`npm run build` prepares the pinned scrcpy 4.0 server used by Expo Device Hub 0.18.0. It verifies SHA-256 `84924bd564a1eb6089c872c7521f968058977f91f5ff02514a8c74aff3210f3a` before packaging. The helper package and server remain outside ASAR so the installed app does not download into its signed bundle. A clean desktop build needs GitHub access once; later builds reuse the verified artifact. Run `node scripts/prepare-simulator-helper.cjs` before invoking electron-builder directly.

Android has a separate helper process per viewed device. Closing the last viewer for one emulator ends that capture without affecting another emulator or shutting either emulator down. Current viewers use the relayed H.264 described above. Older viewers use WebRTC, which serve-emu still answers beside websocket video, with its default STUN server: the TURN settings above apply only to iOS simulators. Typed input and signaling still use the authenticated Milagre connection, and offers never carry ICE servers from a viewer.
