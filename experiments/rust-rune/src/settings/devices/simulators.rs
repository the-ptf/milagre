//! Phone & sharing › Simulators: iPhones on a cable through Baguette (`BaguetteSettings.tsx`) and Simlock devices
//! (`SimlockSettings.tsx`), with its gateway, agent token, devices at once and lease length. The token goes to the host
//! and is never read back.

use rune::{El, Span, TextEdit, col, row, text, text_input};
use serde_json::{Map, Value, json};

use super::model::{MAX_LEASES, SimlockSettings, minutes_label};
use super::phone::link;
use crate::app::State;
use crate::data::LOCAL;
use crate::settings::rows::{check, select_w, setting};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_LG, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::overlay::Layer;

const BAGUETTE_URL: &str = "https://github.com/tddworks/baguette";
const SIMLOCK_URL: &str = "https://github.com/callstackincubator/simlock";
pub const BAGUETTE_DESCRIPTION: &str = "Chats list the paired iPhones on this computer's cable next to its simulators, to watch and touch. Through Baguette, which Milagre doesn't install.";
pub const SIMLOCK_DESCRIPTION: &str = "Agents lease a simulator or emulator of their own from a Simlock pool, watch it here and on the phone, and return it wiped. Simlock runs on your own Macs; Milagre doesn't install it.";
const TOKEN_COMMAND: &str = "simlock token create --role agent";

/// Simlock's settings and what its form holds.
#[derive(Clone, Debug, Default)]
pub struct Simlock {
    pub settings: Option<SimlockSettings>,
    pub gateway: TextEdit,
    /// Typed and sent once; cleared after a save.
    pub token: TextEdit,
    pub error: Option<String>,
    /// The last Save and check: whether it failed, and what it said.
    pub check: Option<(bool, String)>,
}

/// Reads Simlock's settings.
pub fn load(s: &mut State) {
    s.settings.pages.devices.simlock = Simlock::default();
    s.settings_request("simlock/read", LOCAL, "simlock:settings:read", json!([]), |s, answer| {
        let simlock = &mut s.settings.pages.devices.simlock;
        match answer {
            Ok(value) => {
                simlock.settings = SimlockSettings::read(&value);
                simlock.gateway = TextEdit::new(simlock.settings.as_ref().map(|st| st.saved_gateway_url.clone()).unwrap_or_default());
            }
            Err(error) => simlock.error = Some(error.to_string()),
        }
    });
}

/// `simlock:settings`: Simlock's settings again, keeping the address being typed.
pub fn follow(s: &mut State) {
    s.settings_request("simlock/read", LOCAL, "simlock:settings:read", json!([]), |s, answer| {
        if let Ok(value) = answer {
            s.settings.pages.devices.simlock.settings = SimlockSettings::read(&value);
        }
    });
}

/// The slot of a settings save, which holds Save and check (`saving`).
const SAVE: &str = "simlock/save";
/// The slot of Save and check's question to the gateway.
const CHECK: &str = "simlock/identity";

fn gateway(s: &mut State) -> &mut TextEdit {
    &mut s.settings.pages.devices.simlock.gateway
}

fn token(s: &mut State) -> &mut TextEdit {
    &mut s.settings.pages.devices.simlock.token
}

impl State {
    fn simlock_save(&mut self, patch: Value, then: impl FnOnce(&mut State, bool) + 'static) {
        self.settings.pages.devices.simlock.error = None;
        self.settings_request(SAVE, LOCAL, "simlock:settings:save", json!([patch]), |s, answer| {
            let simlock = &mut s.settings.pages.devices.simlock;
            let saved = match answer {
                Ok(value) => {
                    simlock.settings = SimlockSettings::read(&value);
                    true
                }
                Err(error) => {
                    simlock.error = Some(error.to_string());
                    false
                }
            };
            then(s, saved);
        });
    }

    /// Simlock devices.
    pub fn simlock_set_enabled(&mut self, enabled: bool) {
        self.simlock_save(json!({ "enabled": enabled }), |_, _| {});
    }

    /// Devices at once.
    pub fn simlock_set_max_leases(&mut self, count: u32) {
        self.simlock_save(json!({ "maxLeases": count }), |_, _| {});
    }

    /// Return a device after.
    pub fn simlock_set_lease_minutes(&mut self, minutes: u32) {
        self.simlock_save(json!({ "maxLeaseMinutes": minutes }), |_, _| {});
    }

    /// Save and check: asks the gateway who the typed (or saved) token is, then saves the gateway and the token.
    pub fn simlock_connect(&mut self) {
        let simlock = &self.settings.pages.devices.simlock;
        let typed = simlock.gateway.text.trim().to_owned();
        let secret = simlock.token.text.trim().to_owned();
        let mut ask = Map::new();
        if !typed.is_empty() {
            ask.insert("gatewayUrl".into(), json!(typed));
        }
        if !secret.is_empty() {
            ask.insert("agentToken".into(), json!(secret));
        }
        self.settings.pages.devices.simlock.check = Some((false, "Checking the gateway...".into()));
        self.settings_request(CHECK, LOCAL, "simlock:identity", json!([Value::Object(ask)]), move |s, answer| {
            let who = match answer {
                Ok(who) => who,
                Err(error) => {
                    s.settings.pages.devices.simlock.check = Some((true, error.to_string()));
                    return;
                }
            };
            let mut patch = Map::new();
            patch.insert("gatewayUrl".into(), json!(typed));
            if !secret.is_empty() {
                patch.insert("agentToken".into(), json!(secret));
            }
            s.simlock_save(Value::Object(patch), move |s, saved| {
                if saved {
                    s.settings.pages.devices.simlock.token = TextEdit::default();
                }
                let field = |key: &str| who.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
                let said = format!("Connected to {} as {} ({}).", field("gatewayUrl"), field("name"), field("role"));
                s.settings.pages.devices.simlock.check = Some((false, said));
            });
        });
    }

    /// Forget token.
    pub fn simlock_forget_token(&mut self) {
        self.simlock_save(json!({ "agentToken": "" }), |_, _| {});
        self.settings.pages.devices.simlock.check = None;
    }
}

fn baguette(look: Look, s: &State) -> Option<El> {
    let t = look.t;
    let status = s.settings.pages.devices.baguette.as_ref()?;
    let about = link(look, "settings/devices/baguette-about", "About Baguette", BAGUETTE_URL, false);
    let line = status.line();
    let mut words = line.clone();
    let mut spans = Vec::new();
    if let Some(path) = &status.path {
        words.push(' ');
        spans.push(Span::new(words.len(), words.len() + path.len()).mono().color(t.ink3));
        words.push_str(path);
    }
    let said = text(words)
        .key("settings/devices/baguette-status")
        .role("status")
        .font(look.ui(weight(TEXT_12, REGULAR)))
        .color(if status.supported { t.ink2 } else { t.ink3 })
        .spans(spans)
        .w_full()
        .wrap();
    Some(
        col()
            .w_full()
            .child(setting(look, s, "iPhones on a cable", Some(BAGUETTE_DESCRIPTION), about))
            .child(col().w_full().px(16.0).pb(12.0).child(said)),
    )
}

fn input(
    look: Look,
    key: &str,
    label: &str,
    edit: &TextEdit,
    placeholder: &str,
    secure: bool,
    on_edit: fn(&mut State) -> &mut TextEdit,
) -> El {
    let t = look.t;
    let mut field =
        text_input(edit, look.ui(weight(TEXT_12, REGULAR)).family(look.ap.mono_font.map_or(rune::Family::SystemMono, rune::Family::Named)))
            .key(key.to_string())
            .label(label.to_string())
            .placeholder(placeholder.to_string(), t.ink3)
            .caret(t.ink, t.accent.alpha(0.25))
            .color(t.ink)
            .single_line()
            .grow(1.0)
            .min_w(0.0)
            .on_edit(on_edit);
    if secure {
        field = field.secure();
    }
    row()
        .key(format!("{key}-box"))
        .w_full()
        .h(CONTROL_LG)
        .px(12.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .fill(t.surface)
        .child(field)
}

fn labelled(look: Look, title: &str, description: El, field: El) -> El {
    let t = look.t;
    col()
        .w_full()
        .gap(4.0)
        .child(text(title.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
        .child(description)
        .child(field)
}

fn form(look: Look, s: &State, settings: &SimlockSettings, layer: &mut Layer) -> El {
    let t = look.t;
    let simlock = &s.settings.pages.devices.simlock;
    let note = |words: String| text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).w_full().wrap();
    let placeholder = settings.detected.as_ref().map_or("https://gateway.example.ts.net:4700", |(url, _)| url.as_str());
    let gateway_field = labelled(
        look,
        "Gateway",
        note(settings.gateway_hint()),
        input(look, "settings/devices/simlock-gateway", "Gateway", &simlock.gateway, placeholder, false, gateway),
    );
    let token_words = format!("From {TOKEN_COMMAND}, one per Mac running Milagre. It stays on this Mac and goes only to its gateway.");
    let code = Span::new(5, 5 + TOKEN_COMMAND.len()).mono();
    let token_field = labelled(
        look,
        "Agent token",
        note(token_words).spans(vec![code]),
        input(look, "settings/devices/simlock-token", "Agent token", &simlock.token, settings.token_hint(), true, token),
    );
    let save = Button::new("settings/devices/simlock-save", "Save and check")
        .variant(Variant::Secondary)
        .size(Size::Sm)
        .disabled(s.settings_loading(CHECK) || s.settings_loading(SAVE))
        .on_press(|s: &mut State, _| s.simlock_connect());
    let forget = (settings.token_source.as_deref() == Some("settings")).then(|| {
        Button::new("settings/devices/simlock-forget", "Forget token")
            .variant(Variant::Quiet)
            .size(Size::Sm)
            .on_press(|s: &mut State, _| s.simlock_forget_token())
            .build(look)
    });
    let actions = row().w_full().gap(8.0).center_y().child(save.build(look)).children(forget).child(rune::el().grow(1.0)).child(link(
        look,
        "settings/devices/simlock-about",
        "About Simlock",
        SIMLOCK_URL,
        false,
    ));
    let checked = simlock.check.as_ref().map(|(failed, said)| {
        text(said.clone())
            .key("settings/devices/simlock-check")
            .role(if *failed { "alert" } else { "status" })
            .font(look.ui(weight(TEXT_12, REGULAR)))
            .color(if *failed { t.red_ink } else { t.ink2 })
            .w_full()
            .wrap()
    });
    let counts: Vec<String> = MAX_LEASES.iter().map(u32::to_string).collect();
    let count_labels: Vec<&str> = counts.iter().map(String::as_str).collect();
    let count = MAX_LEASES.iter().position(|n| *n == settings.max_leases).unwrap_or(0);
    let at_once = select_w(look, s, "settings/devices/simlock-leases", "Devices at once", &count_labels, count, 90.0, layer, |s, i, _| {
        s.simlock_set_max_leases(MAX_LEASES[i]);
    });
    let minutes = settings.lease_minutes();
    let minute_labels: Vec<String> = minutes.iter().map(|m| minutes_label(*m)).collect();
    let minute_refs: Vec<&str> = minute_labels.iter().map(String::as_str).collect();
    let chosen = minutes.iter().position(|m| *m == settings.max_lease_minutes).unwrap_or(0);
    let after = select_w(
        look,
        s,
        "settings/devices/simlock-minutes",
        "Return a device after",
        &minute_refs,
        chosen,
        120.0,
        layer,
        move |s, i, _| {
            s.simlock_set_lease_minutes(minutes[i]);
        },
    );
    col()
        .key("settings/devices/simlock-form")
        .ml(16.0)
        .pb(12.0)
        .gap(12.0)
        .border_sides([0.0, 0.0, 0.0, 1.0], t.line)
        .child(col().w_full().px(16.0).gap(12.0).child(gateway_field).child(token_field).child(actions).children(checked))
        .child(setting(
            look,
            s,
            "Devices at once",
            Some("Leases this Mac holds together. Simlock also caps leases per token (lease.maxPerRequester)."),
            at_once,
        ))
        .child(setting(
            look,
            s,
            "Return a device after",
            Some("A lease ends this long after it started, even while an agent uses it."),
            after,
        ))
}

fn simlock(look: Look, s: &State, layer: &mut Layer) -> Option<El> {
    let t = look.t;
    let simlock = &s.settings.pages.devices.simlock;
    let settings = simlock.settings.as_ref()?;
    let error = simlock.error.as_ref().map(|error| {
        col().w_full().px(16.0).pb(12.0).child(
            text(error.clone())
                .key("settings/devices/simlock-error")
                .role("alert")
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.red_ink)
                .w_full()
                .wrap(),
        )
    });
    Some(
        col()
            .w_full()
            .child(check(look, s, "Simlock devices", Some(SIMLOCK_DESCRIPTION), settings.enabled, |s, on| s.simlock_set_enabled(on)))
            .children(settings.enabled.then(|| form(look, s, settings, layer)))
            .children(error),
    )
}

/// The Simulators group's rows: Baguette's once its status reads, Simlock's once its settings read.
pub fn rows(look: Look, s: &State, layer: &mut Layer) -> Vec<El> {
    baguette(look, s).into_iter().chain(simlock(look, s, layer)).collect()
}
