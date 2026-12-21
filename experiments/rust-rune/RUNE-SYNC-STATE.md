# Rune sync with main: state on 2026-12-15

Goal: a Milagre Rune app to use daily beside Milagre by Friday 2026-12-18, attached to the running Milagre and its real
Chats, with what main gained since 2026-12-04 (7be6999e1): Chat features, Angelo, comments, computers and accounts, and
main's layout fixes. The Rust backend waits until after Friday.

## On this branch (`milagre/migrate-milagre-backend-to-rune-l1am`)

- Main merged up to efe630e0d (#1683). Main has moved since (at least #1690, #1691, #1694, #1695): merge it again, then
  refresh `experiments/rust-daemon-client/src/renderer_commands.rs` from `apps/desktop/electron/preload.cjs`.
- Real-Chat fixes: messages read on their own lane with a 15 s timeout, loading mark and "Could not load this Chat" with
  Try again, Show earlier messages and ⌘F on the daemon, wakes coalesced to 33 ms (idle CPU 51–87% → 2–9%).
- Removed from Rune only: TLDR writing, Device notes, Floating inbox, Show Chat activity, Chats on the canvas.
- Headless `--snap` uses the fixture unless `MILAGRE_RUNE_SOURCE` or `MILAGRE_RUNE_PROFILE` names a daemon.
- Ported: Angelo ideas, done-when checks, Angelo's question in the conversation and the new Angelo settings pages;
  Documents on a Chat and the `/btw` stop fix; Settings › Accounts (list + detail, rename, usage limits); main's layout
  fixes (sidebar top inset, second-line clipping, New Chat ledge, Terminal drawer, PR checks spinner); comments on
  Browser pages and the simulator, the simulator viewer and Browser panel changes.
- Checks: 1,730 lib tests, clippy and fmt passed before the comments merge. After it, only `cargo check --features live
  --all-targets` ran (clean). Run the full `cargo test --features live --lib` and clippy (`live`, `live,cef`) and the
  `live_daemon` test next.
- Installed app: `~/Applications/Milagre Rune.app` built from c1b784b7b (before the comments merge). Memory moved between
  about 150 and 550 MB with no steady growth over an hour.

## Unfinished work, one branch each (WIP commits, may not compile)

| Branch | Scope | State |
| --- | --- | --- |
| `milagre/rune-sync-angelo-2` | Angelo Today (#1670), compact routing row (#1535), question keys 1–9, pill/Board layout (#1533, #1636, #1635, #1679) | Today in progress, uncommitted work saved as WIP |
| `milagre/rune-sync-chat-2` | Model picker with effort (#1561), effort in Settings › Models (#1643), babysit tray (#1573) and its settings | Picker in progress, WIP |
| `milagre/rune-sync-chat-3` | #1628, #1432, #1506, #1468, #1585/#1590, Documents offer squeezing pills + focus on close, suggestion tray (#1536), Angelo videos (#1543, #1545) | 5 commits + WIP |
| `milagre/rune-sync-fleet` | Fleet (#1471, #1602, #1610, #1566) | 1 commit + WIP |
| `milagre/rune-sync-updates` | Provider sign-in card (#1441), Link new Chat (#1492), outside-press closes suggestions (#1445), #1458, #1619, #1642, updates across computers (#1563, #1422, #1637) never touching this computer's Electron update | Sign-in card in progress, WIP |
| `milagre/rune-sync-sidebar` | One List view (#1479), PR status badge (#1522), faded `+N` diff, right-click layout (#1478), Free order + drag (#1518, #1649), Snooze with Subchats (#1517, #1521, #1694), rail Subchats (#1641) | 2 commits + WIP |

Each agent stopped mid-task when the account hit its usage limit. To continue, check out the branch, rebase or merge
the Rune branch, make it compile, then finish the scope above. The shared brief the agents followed (rules, checks,
snapshot practice) is reproduced in short here:

- Change only `experiments/rust-rune` (and `experiments/rust-daemon-client`); main's TS/CSS is the spec; no decorative motion.
- Data through `DataSource`/`settings_call`, live and fixture both; made-up names only in fixtures.
- Never start, stop or connect to Milagre, Milagre Rune, Electron or a daemon from an agent; snapshots with
  `MILAGRE_RUNE_SOURCE=fixture`, looked at dark and light.
- `cargo fmt --check`, `cargo clippy --features live --all-targets -- -D warnings`, `cargo test --features live --lib`;
  commits with `LEFTHOOK=0` (see CONVENTIONS.md), no AI attribution.

## Known gaps after that

Documents on a Named Link (#1476), page/simulator comment cards in the transcript, Designs/Artifact comment drafts sent
together (#1473), Duo folding preview, window-level `swipe` events, ⌘W with no page in front closing the window,
design-pick options in the composer (#1553, #1559). `MIGRATION-STATUS.md` holds the full per-feature list.

## Rebuild and install

From `experiments/rust-rune`:
`CARGO_TARGET_DIR=$HOME/.cache/milagre-rune-bundle/target CEF_PATH=$HOME/.cache/milagre-rune-cef scripts/bundle-macos.sh --live --install --out <folder>`.
A running copy asks "Quit Milagre?" before the install can replace it.
