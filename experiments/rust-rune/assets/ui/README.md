Hand-drawn shapes that are not Hugeicons, copied from `experiments/rust-gpui/assets/ui`:

- `spinner-track` and `spinner-arc`: the desktop's `SpinnerRing` (radius `(size - stroke) / 2`, the arc 28% of the
  circle).
- `running-leg-left`, `running-leg-right` and `running-star`: the three paths of the desktop's `ThinkingIndicator.tsx`
  `RunningLogo`. The star's viewBox is re-centred on the star (the desktop turns it about `50% 32.3%`), so it sits
  2.8 px above the legs' box.
- `splash-star`: the same star on the legs' viewBox, as `StartupSplash.tsx`'s `LoadingMark` draws the whole mark.
- `sim-*`: the Simulator viewer's control glyphs from `simulator-receiver.mjs` and `simulator-typing.mjs` (home, back,
  rotate, keyboard, more, take control, retry, send), on their 24 grid with a 1.6 stroke, drawn at 17 px.

Edit these by hand; `build.rs` turns each into a `static` in `src/icons` (`spinner-arc.svg` is `icons::UI_SPINNER_ARC`).
