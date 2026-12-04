# Third-party notices

Code and data copied into this crate from other projects, with its licence. Dependencies pulled from crates.io keep
their own licences in their packages and are not listed here.

`src/logic/` and `src/data/` are ported from `experiments/rust-gpui/src/logic/` and `experiments/rust-gpui/src/data/`.
Neither holds code from MonoCode (hardbeat920/monocode); its MIT notice stays with the GPUI crate's renderer patch
(`experiments/rust-gpui/THIRD_PARTY_NOTICES.md`) and is added here when a Rune module copies that code.

## Lucide icons

- Source: `designIcons` in `packages/shared/src/design-icons.mjs` (the Lucide icon set the Designs canvas draws),
  as the GPUI crate's `src/logic/design_layout/generate.mjs` wrote it to
  `src/workspace/panel/designs/data/lucide.json`.
- Here: `src/logic/design_ops/lucide.json`, unchanged.
- Licence: ISC, Copyright (c) 2026 Lucide Icons and Contributors. Full text: `src/logic/design_ops/LUCIDE-LICENSE.txt`.

## wry

- Source: the `wry` crate 0.57 from crates.io (tauri-apps/wry), a dependency on macOS only, not copied code. Listed
  here because the Browser panel and the web content host (`src/platform/webview/`) depend on it.
- Licence: Apache-2.0 OR MIT, Copyright (c) 2020-2023 Tauri Programme within The Commons Conservancy. The texts ship
  in the crate's package.
- Platform: on macOS it adds a WKWebView as a child NSView of the window's content view. A data store per computer
  (`with_data_store_identifier`) and the SOCKS5 proxy for another computer's pages use macOS 14 APIs; below 14 wry
  falls back to the default data store, so every computer's pages share one sign-in. Other platforms get no webview:
  the panel draws its stand-in.

## Simple Icons

- Source: the 24 × 24 service paths in `packages/shared/src/connector-catalog.ts`, which takes them from
  https://github.com/simple-icons/simple-icons.
- Here: `assets/logos/connector-*.svg`.
- Licence: CC0 1.0 (repository copy: `licenses/simple-icons-LICENSE.md`). The marks are their owners' trademarks, used to
  name each service.
