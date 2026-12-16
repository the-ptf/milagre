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

## Chromium Embedded Framework and Chromium

- Source: the `cef` crate 158.0.0 from crates.io (tauri-apps/cef-rs, bindings, Apache-2.0 OR MIT) and the CEF
  158.0.6 binary distribution its build downloads (Chromium 158), a dependency on macOS with the `cef` feature only,
  not copied code. Listed here because a bundle built with the feature ships the framework
  (`Contents/Frameworks/Chromium Embedded Framework.framework`), which the Browser panel and the web content host
  (`src/platform/webview/`) run on.
- Licence: CEF is BSD-3-Clause, Copyright (c) 2008-2020 Marshall A. Greenblatt; Chromium is BSD-3-Clause, Copyright
  2015 The Chromium Authors, and bundles third-party code under its own licences. CEF's text is `packaging/cef-LICENSE.txt`
  (the minimal distribution carries it only at the head of each header); Chromium's and its dependencies' are in the
  distribution's `CREDITS.html`. `scripts/cef-macos.sh assemble` copies both into the bundle's `Contents/Resources`
  (`cef-LICENSE.txt`, `chromium-credits.html`).
- Platform: macOS only. Default builds, tests and snapshots don't download or link it; the panel draws its stand-in.

## Simple Icons

- Source: the 24 × 24 service paths in `packages/shared/src/connector-catalog.ts`, which takes them from
  https://github.com/simple-icons/simple-icons.
- Here: `assets/logos/connector-*.svg`.
- Licence: CC0 1.0 (repository copy: `licenses/simple-icons-LICENSE.md`). The marks are their owners' trademarks, used to
  name each service.

## whisper.cpp and the speech models

- Source: whisper.cpp (ggml-org/whisper.cpp), built from source by the `whisper-rs-sys` crate 0.15 that `whisper-rs`
  0.16 wraps, a dependency with the `whisper` feature only (on with `live`), not copied code. Listed here because a
  bundle built with it links whisper.cpp and ggml into the binary, which transcribes dictation
  (`src/platform/speech/engine.rs`).
- Licence: MIT, Copyright (c) 2023-2026 The ggml authors.
- Models: never shipped or copied. Settings › Speech model downloads them on request into the profile's `dictation/`
  folder, the same files main's desktop app uses: Whisper weights in ggml form from
  `huggingface.co/ggerganov/whisper.cpp` (OpenAI Whisper, MIT, Copyright (c) 2022 OpenAI), and Parakeet TDT 0.6B v3
  from `huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8` (NVIDIA, CC-BY-4.0).
- Platform: the microphone (`src/platform/audio.rs`, through `cpal`) and transcription run on macOS only. Default
  builds, tests and snapshots don't compile whisper.cpp; the fixture scripts each take.
