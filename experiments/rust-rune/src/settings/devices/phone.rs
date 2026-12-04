//! The device access groups of Phone & sharing (`DevicesSettings`): Allow devices to connect and on local network,
//! the pairing code, the paired computers and phones, and Reset access.

use rune::{El, ImageFilter, Span, Tx, col, el, row, text};

use super::model::{self, PairedDevice, PhoneStatus, by_kind, cloudflare_phones_note, pairing_window, phone_lan_line, phone_status_line};
use super::qr;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::about::{PRIVACY_URL, SUPPORT_URL};
use crate::settings::rows::{check, group, row_key, select, setting};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL, ROW_TWO_LINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::overlay::Layer;

/// The code's side, in points.
pub const QR_SIDE: f32 = 176.0;

/// A paragraph inside a group's card, `px-4 py-3`.
pub fn card_note(look: Look, key: &str, words: &str, red: bool) -> El {
    let t = look.t;
    col().key(key.to_string()).w_full().px(16.0).py(12.0).child(
        text(words.to_string())
            .font(look.ui(weight(TEXT_12, REGULAR)))
            .color(if red { t.red_ink } else { t.ink3 })
            .w_full()
            .wrap()
            .role(if red { "alert" } else { "status" }),
    )
}

/// A link that opens `url` in the browser, underlined when `underlined`.
pub fn link(look: Look, key: &str, label: &str, url: &'static str, underlined: bool) -> El {
    let t = look.t;
    let ink = if underlined { t.ink } else { t.ink2 };
    let mut words = text(label.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(ink).nowrap();
    if underlined {
        words = words.spans(vec![Span::new(0, label.len()).underline(ink)]);
    }
    row().key(key.to_string()).role("link").label(label.to_string()).focusable(true).no_window_drag().child(words).on_press_tx(
        move |_: &mut State, tx: &mut Tx| {
            if !crate::platform::background()
                && let Err(error) = tx.open_url(url)
            {
                eprintln!("settings: {error}");
            }
        },
    )
}

fn access(look: Look, s: &State) -> El {
    let page = &s.settings.pages.devices;
    let status = page.status.as_ref();
    let description = page.load_error.clone().unwrap_or_else(|| phone_status_line(status));
    let mut rows = vec![check(look, s, "Allow devices to connect", Some(&description), status.is_some_and(|st| st.enabled), |s, on| {
        s.devices_set_enabled(on)
    })];
    if let Some(status) = status.filter(|st| st.enabled && st.lan.is_some()) {
        let line = phone_lan_line(status).unwrap_or_default();
        let on = status.lan.as_ref().is_some_and(|lan| lan.enabled);
        rows.push(check(look, s, "Allow on local network", Some(&line), on, |s, on| s.devices_set_lan(on)));
    }
    if let Some(status) = status {
        if status.state == "on" && status.remote == "none" {
            let mac = model::this_computer();
            let words = format!(
                "Only a phone simulator on {mac} can connect. Set up a Cloudflare tunnel with npm run mobile:cloudflare to reach {mac} from any network."
            );
            rows.push(card_note(look, "settings/devices/local-only", &words, false));
        }
        if status.state == "error"
            && let Some(error) = status.error.as_deref().filter(|e| !e.is_empty())
        {
            rows.push(card_note(look, "settings/devices/phone-error", error, true));
        }
    }
    if let Some(error) = &page.error {
        rows.push(card_note(look, "settings/devices/action-error", &format!("Couldn't change device access: {error}"), true));
    }
    group(look, s, None, None, rows)
}

fn code(look: Look, link: Option<&str>) -> El {
    let t = look.t;
    let frame = el()
        .key("settings/devices/qr")
        .role("img")
        .label("QR code to pair your phone")
        .size(QR_SIDE, QR_SIDE)
        .radius(RADIUS_CARD)
        .fill(t.paper)
        .clip_rounded(RADIUS_CARD);
    match link.and_then(qr::pixels) {
        Some(pixels) => frame.pixels(&pixels).image_filter(ImageFilter::Nearest),
        None => frame,
    }
}

fn window_line(look: Look, page: &super::Model) -> Option<El> {
    let t = look.t;
    let (open, minutes) = pairing_window(page.status.as_ref(), page.now)?;
    let words = if open {
        format!("New devices can pair for {minutes} more {}", if minutes == 1 { "minute" } else { "minutes" })
    } else {
        "Pairing is closed to new devices.".into()
    };
    let again = (!open).then(|| {
        Button::new(row_key("Allow pairing again"), "Allow pairing again")
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .on_press(|s: &mut State, _| s.devices_allow_pairing())
            .build(look)
    });
    Some(
        row()
            .key(format!("settings/devices/pairing/{}", if open { "open" } else { "closed" }))
            .gap(12.0)
            .center_y()
            .wrap()
            .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).role("status"))
            .children(again),
    )
}

fn pairing(look: Look, s: &State, status: &PhoneStatus, layer: &mut Layer) -> El {
    let t = look.t;
    let page = &s.settings.pages.devices;
    let mut rows = Vec::new();
    if status.pairing_options.len() > 1 {
        let labels: Vec<&str> = status.pairing_options.iter().map(|o| o.label.as_str()).collect();
        let chosen = status.option(&page.pairing_route).map(|o| o.id.clone()).unwrap_or_default();
        let selected = status.pairing_options.iter().position(|o| o.id == chosen).unwrap_or(0);
        let ids: Vec<String> = status.pairing_options.iter().map(|o| o.id.clone()).collect();
        let picker = select(look, s, "settings/devices/route", "Pairing connection", &labels, selected, layer, move |s, i, _| {
            if let Some(id) = ids.get(i) {
                s.settings.pages.devices.pairing_route = id.clone();
            }
        });
        rows.push(setting(
            look,
            s,
            "Connect through",
            Some("Automatic tries LAN and Tailscale before the remote connection. Private pairing needs both devices on the same network or tailnet."),
            picker,
        ));
    }
    let copy = Button::new(row_key("Copy link"), if page.copied { "Copied" } else { "Copy link" })
        .variant(Variant::Secondary)
        .size(Size::Sm)
        .on_press(|s: &mut State, tx| s.devices_copy_link(tx));
    let scan = col()
        .key(row_key("Scan with the Milagre app"))
        .gap(2.0)
        .child(text("Scan with the Milagre app").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
        .child(
            text("Open the app on your phone and point its camera at this code.")
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink3)
                .wrap(),
        );
    let words = col()
        .grow(1.0)
        .min_w(0.0)
        .gap(12.0)
        .child(scan)
        .child(row().child(copy.build(look)))
        .child(
            text("This code gives access to your agents. Don't share it or post a screenshot of it.")
                .key("settings/devices/warning")
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink2)
                .w_full()
                .wrap(),
        )
        .child(row().gap(16.0).child(link(look, "settings/devices/privacy", "Privacy policy", PRIVACY_URL, true)).child(link(
            look,
            "settings/devices/support",
            "Support",
            SUPPORT_URL,
            true,
        )))
        .children(window_line(look, page));
    let link = status.code_link(&page.pairing_route);
    rows.push(row().w_full().px(16.0).py(16.0).gap(20.0).child(code(look, link.as_deref())).child(words));
    group(look, s, None, None, rows)
}

fn tile(look: Look, device: &PairedDevice) -> El {
    let t = look.t;
    let icon = if device.computer { &icons::LAPTOP } else { &icons::SMARTPHONE };
    let dot = el()
        .size(8.0, 8.0)
        .radius(4.0)
        .fill(if device.route.is_some() { t.green } else { t.ink3 })
        .border(2.0, t.surface)
        .absolute(20.0, 20.0)
        .a11y_hidden();
    el().size(28.0, 28.0).radius(RADIUS_CONTROL).fill(t.hover).center().child(icons::glyph(icon, IconSize::S14, t.ink2)).child(dot)
}

fn device_row(look: Look, s: &State, device: &PairedDevice) -> El {
    let t = look.t;
    let page = &s.settings.pages.devices;
    let asking = page.confirming.as_deref() == Some(device.key.as_str());
    let key = device.key.clone();
    let new = page.fresh.contains(&device.key).then(|| {
        row()
            .key(format!("settings/devices/new/{}", device.key))
            .px(6.0)
            .radius(99.0)
            .fill(t.accent_tint)
            .help("Paired since you last looked")
            .child(text("New").font(look.ui(weight(TEXT_10, SEMIBOLD))).color(t.accent_ink))
    });
    let line = if asking { device.remove_question() } else { device.seen_line(page.now) };
    let action = if asking {
        let cancel = Button::new(format!("settings/devices/cancel/{}", device.key), "Cancel")
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .on_press(|s: &mut State, _| s.settings.pages.devices.confirming = None);
        let confirm = Button::new(format!("settings/devices/remove-confirm/{}", device.key), "Remove")
            .variant(Variant::Danger)
            .size(Size::Sm)
            .on_press(move |s: &mut State, _| s.devices_remove(&key));
        row().gap(8.0).child(cancel.build(look)).child(confirm.build(look))
    } else {
        Button::new(format!("settings/devices/remove/{}", device.key), "Remove")
            .variant(Variant::DangerGhost)
            .size(Size::Xs)
            .on_press(move |s: &mut State, _| s.settings.pages.devices.confirming = Some(key.clone()))
            .build(look)
    };
    row()
        .key(format!("settings/devices/device/{}", device.key))
        .role("group")
        .label(device.name())
        .min_h(ROW_TWO_LINE)
        .w_full()
        .px(16.0)
        .py(8.0)
        .gap(12.0)
        .center_y()
        .child(tile(look, device))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(
                    row()
                        .gap(6.0)
                        .center_y()
                        .min_w(0.0)
                        .child(text(device.name()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate())
                        .children(new),
                )
                .child(
                    text(line)
                        .key(format!("settings/devices/line/{}", device.key))
                        .font(look.ui(weight(TEXT_12, REGULAR)))
                        .color(t.ink3)
                        .wrap(),
                ),
        )
        .child(action)
}

fn device_group(look: Look, s: &State, devices: &[PairedDevice], phones: bool) -> El {
    let page = &s.settings.pages.devices;
    let mut rows = Vec::new();
    if phones {
        if let Some(error) = &page.devices_error {
            rows.push(card_note(look, "settings/devices/devices-error", error, true));
        } else if devices.is_empty() && page.devices.is_some() {
            rows.push(card_note(look, "settings/devices/empty", "No phones yet", false));
        }
    }
    rows.extend(devices.iter().map(|device| device_row(look, s, device)));
    if phones && let Some(note) = cloudflare_phones_note(page.status.as_ref()) {
        rows.push(card_note(look, "settings/devices/cloudflare-note", note, false));
    }
    group(look, s, None, None, rows).key(if phones { "settings/devices/phones" } else { "settings/devices/computers" })
}

fn reset(look: Look, s: &State, status: &PhoneStatus) -> El {
    let confirming = s.settings.pages.devices.confirm_reset;
    let description = if confirming {
        "Devices that already paired stop working and must pair again. This can't be undone."
    } else {
        "Make a new code. Devices that already paired pair again."
    };
    let control = if confirming {
        let cancel = Button::new("settings/devices/reset-cancel", "Cancel")
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .on_press(|s: &mut State, _| s.settings.pages.devices.confirm_reset = false);
        let confirm = Button::new("settings/devices/reset-confirm", "Reset and disconnect")
            .variant(Variant::Danger)
            .size(Size::Sm)
            .on_press(|s: &mut State, _| s.devices_reset());
        row().gap(8.0).child(cancel.build(look)).child(confirm.build(look))
    } else {
        Button::new("settings/devices/reset", "Reset access")
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .disabled(status.state == "starting")
            .on_press(|s: &mut State, _| s.settings.pages.devices.confirm_reset = true)
            .build(look)
    };
    group(look, s, None, None, vec![setting(look, s, "Reset access", Some(description), control)])
}

/// Every device access group, in main's order.
pub fn groups(look: Look, s: &State, layer: &mut Layer) -> Vec<El> {
    let t = look.t;
    let page = &s.settings.pages.devices;
    let intro = format!("Phones and other computers that can see and drive {}'s chats, and what you share.", model::this_computer());
    let mut out = vec![text(intro).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).mt(4.0).w_full().wrap(), access(look, s)];
    if let Some(status) = page.status.as_ref().filter(|status| status.showing_code()) {
        out.push(pairing(look, s, status, layer));
    }
    let (computers, phones) = by_kind(page.devices.as_deref().unwrap_or_default());
    if !computers.is_empty() {
        out.push(device_group(look, s, &computers, false));
    }
    out.push(device_group(look, s, &phones, true));
    if let Some(status) = page.status.as_ref().filter(|status| status.enabled) {
        out.push(reset(look, s, status));
    }
    out
}
