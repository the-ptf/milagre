Provider marks, copied from `experiments/rust-gpui/assets/logos`, which generates them from
`packages/shared/src/provider-logos.ts`, the shapes the desktop and phone apps draw. That file takes them from Lobe Icons
(`@lobehub/icons-static-svg` 1.95.1, MIT). The marks are their owners' trademarks, used to name each provider.

`build.rs` turns each file into a `static` in `src/icons` (`claude.svg` is `icons::LOGO_CLAUDE`). The coloured files
draw in their own colours; the `-mono` files are `currentColor` and take the element's colour.
