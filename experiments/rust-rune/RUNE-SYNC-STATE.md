# Rune sync with main: state on 2026-12-20

Goal: a Milagre Rune app to use daily beside Milagre by Friday 2026-12-18, attached to the running Milagre and its real
Chats, with what main gained since 2026-12-04 (7be6999e1): Chat features, Angelo, comments, computers and accounts, and
main's layout fixes. The Rust backend waits until after Friday.

## On this branch (`milagre/migrate-milagre-backend-to-rune-l1am`), 2026-12-20

- Main merged up to eb672568c (#1738). After the next merge, run the `rust-daemon-client` tests: they fail when
  `src/renderer_commands.rs` no longer matches `apps/desktop/electron/preload.cjs`.
- All six sync branches are merged: Angelo Today, routing and question keys; the model picker and babysit tray; Chat fixes
  and the suggestion tray; Fleet; updates across computers and the compact composer; the sidebar's List, Snooze and
  Free order.
- Removed from Rune only: TLDR writing, Device notes, Floating inbox, Show Chat activity, Chats on the canvas.
- Headless `--snap` uses the fixture unless `MILAGRE_RUNE_SOURCE` or `MILAGRE_RUNE_PROFILE` names a daemon.
- Checks: 1,968 lib tests, clippy (`live`, `live,cef`), fmt, `live_daemon` and the client's tests pass.
- Not tried on real Chats yet: everything merged on 2026-12-20, and comments on a real Browser page.

## Known gaps after that

Documents on a Named Link (#1476), page/simulator comment cards in the transcript, Designs/Artifact comment drafts sent
together (#1473), Duo folding preview, window-level `swipe` events, ⌘W with no page in front closing the window,
design-pick options in the composer (#1553, #1559). `MIGRATION-STATUS.md` holds the full per-feature list.

## Rebuild and install

From `experiments/rust-rune`:
`CARGO_TARGET_DIR=$HOME/.cache/milagre-rune-bundle/target CEF_PATH=$HOME/.cache/milagre-rune-cef scripts/bundle-macos.sh --live --install --out <folder>`.
A running copy asks "Quit Milagre?" before the install can replace it.
