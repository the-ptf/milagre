# Computers

How a Chat on another computer reaches the device the person is using: its Browser pages, and messages queued while it is offline.

The Chat's computer always owns the Project, Worktrees, transcript and pages. The viewing device draws and queues; it never becomes a second owner.

## Fleet membership

Fleet is an opt-in experiment. Turn on Settings › Church › Fleet on each participating device. Turning it off pauses Fleet access on that device and keeps its membership for later. Independently paired devices keep their own access. Forgetting a direct pairing on a phone leaves that computer's Fleet access, so it stays listed through the Fleet. A phone opens on pairing only when it has no direct pairing and no Fleet membership with Fleet on.

A Fleet invitation pairs a device once. Settings on desktop, iPad and phone show one card per member and one line per permission. A computer in a Fleet shares every Project it has, including Projects added later, and publishes its relay route on its own, turning on Phone & sharing if needed. Settings › Fleet lists the Projects with a tick each; unticking one keeps it on that computer only (the local Fleet state stores these as `excluded`). A computer whose Projects are all excluded publishes no route. Fleet state saved before this default held an include list; it migrates to sharing everything. A phone can reach Studio while the Mac that approved it sleeps. The destination computer owns the encrypted connection and checks the device's transport public key.

The Fleet directory is a Durable Object served by the relay. It holds member names, public transport keys, advertised routes, access levels and pending requests. The client keeps a private directory credential separate from every computer's pairing token. A one-use QR or link expires after ten minutes. Both devices show a matching code before an approver selects the computers and access level. “All computers” includes computers added later. An approver can delegate only their own access. Administrators appoint approvers, change access and remove members. A second administrator can manage the Fleet when the first is unavailable.

Each sharing computer refreshes the directory independently and closes affected sessions when access changes. Its last successful check permits up to 24 hours of disconnected operation. The directory is required to accept new members. “Chats only” lets a device read and reply to existing Chats in shared Projects. Full access matches a direct pairing (Angelo, accounts, permission modes, terminals, Browser access, files, Chats outside a Project, links and ports), except for the Projects a computer keeps to itself. A local reset discards this device’s Fleet credentials. An administrator can remove its old membership from another device.

Existing pairings keep their previous scope. A computer can review its previously paired encrypted devices and move selected devices to Fleet permissions after they join; a moved device loses its direct pairing on that computer, and pairing again keeps it on Fleet. Separate tunnel credentials remain governed by the computer’s Phone & sharing settings.

For an isolated development directory, run Wrangler locally and point the daemon’s `MILAGRE_FLEET_DIRECTORY_URL` and the mobile development client’s `EXPO_PUBLIC_FLEET_DIRECTORY_URL` at its HTTP loopback origin.

## Computer map

Settings › This Mac and the phone's Computers screen show a Map beside the List (`@milagre/shared/computer-map` lays out both). Desktop puts the phones and computers that drive this Mac on the left, the ones it drives on the right; the phone stacks its computers under itself so the map fits the width without zooming.

- **Routes are the real ones.** A driven computer's line names the route in use (`ComputerView.route`): LAN, Tailscale when the LAN address is in 100.64.0.0/10, else the relay's host. A paired device's line uses `PairedDevice.route`; on the phone, the current `lanRoutes` route. Not connected is gray, offline dashed, refused red.
- **Two-way is joined by name.** A paired computer and a driven computer share no id (a device is keyed by its pairing key, a driven computer by this Mac's own id), so the map folds them into one two-way machine only when the name the device gave matches the driven computer's name. Renaming one side on this Mac splits them again. Phones never join.
- Worktree Links aren't drawn: they never span computers.

## Browser pages on another computer

A remote Chat's Browser panel pages open as webviews on the desktop being looked at, and every connection they make leaves from the Chat's computer. `localhost`, `127.0.0.1` and that computer's internal names resolve there, so a dev server bound to loopback works.

- **Network.** The host runs one SOCKS5 proxy per paired computer on a random loopback port. Each connection becomes a byte stream on the computer link (`peer-streams.cjs`) and the remote computer dials the target. The page's session uses the proxy with the `<-loopback>` bypass rule, so loopback goes through it too. A session is never attached before its proxy is set, so a page can't silently fall back to this computer's network. Chromium's SOCKS5 has no authentication; the loopback port is what keeps it local. Works the same on LAN, Tailscale and the relay.
- **Links.** A remote Chat's Ports and reply links open at the address the Chat wrote (`localhost:4317`), even where the link shows a LAN address.
- **Sessions.** All of one computer's Chats share one browser session here (`persist:milagre-browser-computer-<hash>`), as local Chats share `persist:milagre-browser`, so a sign-in carries across Chats and their agents can use it. The proxy is per session, so a session never spans two computers and sign-ins never leak between them. The CDP proxy refuses the `Network` cookie methods, so no client reads httpOnly cookies wholesale. Settings › Browser signs a session out on desktop and phone (`browser:sign-ins:clear`).
- **Ownership.** The desktop drawing the page registers it with the Chat's host (`browser:panel-pages` over the link). The host reaches it through a reverse stream to that desktop's DevTools proxy (`cdp-proxy.cjs`, via `panel-forwarders.cjs`); the desktop accepts reverse streams only to that port on 127.0.0.1. Opening a page in the panel is the ownership evidence, as process lineage is for agent browsers ([host.md](host.md#browser-pages)). Agent `browser_*` tools, the phone viewer and page comments all act on the one page the person sees. With several desktops, the most recently registered page wins; with none, the agent opens its own.
- **This desktop's files stay here.** The DevTools proxy gives the Chat's host on another computer its own token (`remotePrefix`, while this computer's own host keeps `prefix`). Through it `DOM.setFileInputFiles` takes only files that host sent with `PUT /files` (256 files and 8 GiB per app run), `Input.dispatchDragEvent` carries no files, `Page.navigate` opens only http, https and about pages (never `file:`), and `Page.setDownloadBehavior` is refused.
- Trap: `Page.reload` through a webview's debugger reloads Milagre's own window. The desktop reloads the guest itself instead.
- Only paired desktops get `peer-tcp-v1` and `peer-panel-pages-v1`. Agent-started and attached browsers still stream from their computer.

Rejected: streaming the computer's own webview (T3 Code's model, and ours before): size, quality and occlusion depend on a window nobody is looking at. Pointing the webview at the computer's IP (Paseo's model): fails over the relay and for loopback-bound servers unless the person runs their own proxy and DNS.

## Phone after time away

The first reads after the phone wakes or cold-launches often fail while its connection comes back, so a failure is not proof of offline.

- **Status.** A ping cut off by backgrounding counts as nothing. Offline needs every try (two, 1.5 s apart) to fail in the foreground, and once the app was away 60 s (`away-clock.ts`) an Offline it showed reads Checking until a ping settles it. While any computer isn't online, the Computers screen pings again every 15 s, so one that returns turns online without a refresh.
- **Chat.** While a saved Chat reopens, its composer chip reads "connecting…", not offline. A failed open asks the Project sync for a pull (`watchRetry`) even when the socket is already open, so the Chat loads as soon as the computer answers.
- **Angelo.** A seeded snapshot, or one older than 60 s away, is unconfirmed: until a read succeeds (retried with backoff), no Angelo question and no question or approval a task's Chat waits on is shown as current. They may have been answered on another device meanwhile.
- **Design viewer.** iOS reclaims a WebView's process while the app is away; the viewer starts it again (up to three times a minute) and resends its content. The open viewer is saved with the last Chat, and a cold launch reopens it over the Chat.

## Offline outbox

When a computer is offline, desktop and phone keep the composer usable and queue messages on the sending device. A queue item is not a transcript receipt.

Rejected and worth knowing: a disabled composer with nothing queued. That was the earlier policy; this outbox replaced it on purpose.

- **Saving.** Queue message saves the body, options, target, a stable `clientMessageId` and attachment bytes before clearing the draft; a storage failure keeps the draft. Desktop uses IndexedDB with strict durability, the phone versioned files moved into place. The latest committed revision rules: an unreadable one blocks delivery and is never overwritten, and a canceled message never returns from an older revision. No native dependency, so no fingerprint change.
- **Delivery** runs while desktop Milagre is open or the phone app is in the foreground, on a timer and on computer changes. Messages go in order per computer, owner and Chat; others proceed independently. The queue isn't synced across devices. Each New Chat submission makes its own Chat, and later messages wait for the computer to return its id. Desktop delivers only to a computer that is online, so it dials an offline one every minute, and at once when its window gains focus or its network changes; a computer that refused stays stopped until it is paired again. The phone opens a Project with `project:open`, whose answer is just its name, and reads its Chats from the chat list (no message bodies, subagents or tasks) only when there is no receipt: loading a big Project's whole snapshot on every attempt outlasted the request deadline forever. Links, and computers from before chat lists, still load the whole snapshot.
- **Task replies on older clients.** Version 1 clients retry the first unsent message in each conversation. Before dispatch, task replies are stored as failed in the `creating` phase so older clients can cancel but cannot retry. A pending reply holds its place. A failed redirect uses a separate conversation key so later messages can proceed. Once dispatch might have started, cancellation must stay disabled. Older clients check receipts by message ID and then resend if none exists. The tray keeps the real Chat ID in `sessionId`, but the saved request uses `-1`, which cannot name a Chat. This stops delivery before uploads even if the host also rolled back. Current clients restore the destination and queue state, check for a receipt, and verify task ownership before sending.
- **No duplicates.** Before any remote change, delivery reads `chat:send-status`. A saved receipt completes the item with no upload or send. Otherwise it sends with the original `clientMessageId` (and Link `operationId`), which the host already deduplicates. A computer without receipts fails visibly before any change.
- **Worktree creation** has no idempotency key. Its intent is saved before the request and its Chat id before any upload. An interrupted creation is never replayed: the user checks the computer and recovers to that Chat. Canceling the message doesn't delete a Worktree creation may have made.
- **States.** Queued on this device (Cancel removes it durably), Sending, Sent (the computer saved it, not that the agent finished). A lost acknowledgement keeps the id and shows Check delivery; cancel is unavailable once dispatch may have happened. Needs attention keeps body and attachments and offers retry, cancel, or recover to the open Chat of the same owner; a missing or archived target is never silently replaced. Re-pairing never retargets items.
- **Attachments** are copied into the record and uploaded only to the recorded computer. File mentions keep their remote paths. Retries may upload again but never start a second turn.
- **UI.** No outbox screen: waiting messages sit in a tray by the Chat's composer, the sidebar row counts them, and removing a computer discards its waiting messages after saying how many. This stays separate from the host's agent-turn queue.
