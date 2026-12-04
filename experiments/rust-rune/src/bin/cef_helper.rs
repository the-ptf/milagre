//! Chromium's helper processes (GPU, renderer, network, …) for the Browser panel: `scripts/cef-macos.sh` copies this
//! binary into each `milagre-rune Helper*.app` of the bundle.

fn main() {
    std::process::exit(milagre_rune::platform::webview::cef::helper_main());
}
