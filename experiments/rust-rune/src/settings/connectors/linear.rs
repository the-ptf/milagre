//! The Linear drawer's settings (`LinearSettings.tsx`): the switch, each signed-in workspace, moving issues to In
//! Progress, and Add workspace.

use rune::{El, Tx, col, row, text};
use serde_json::{Value, json};

use super::copy::*;
use super::request;
use crate::app::State;
use crate::settings::browser::parts::inline_error;
use crate::settings::rows::{check_box, lit, row_key};
use crate::theme::Look;
use crate::theme::metrics::ROW_TWO_LINE;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};

/// One connected workspace.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Workspace {
    pub id: String,
    pub organization: String,
    pub viewer: String,
    pub can_write: Option<bool>,
}

/// What the drawer's Linear rows show.
#[derive(Clone, Debug, Default)]
pub struct Model {
    pub enabled: Option<bool>,
    pub move_to_started: Option<bool>,
    pub connected: Option<bool>,
    pub workspaces: Vec<Workspace>,
    /// `Some(true)` while its own sign-in window waits, `Some(false)` while the browser does.
    pub connecting: Option<bool>,
    pub error: Option<String>,
}

fn status(model: &mut Model, v: &Value) {
    let connected = v.get("connected").and_then(Value::as_bool).unwrap_or(false);
    let name = |v: &Value, k: &str| v.get(k).and_then(|o| o.get("name")).and_then(Value::as_str).unwrap_or_default().to_string();
    model.workspaces = match v.get("workspaces").and_then(Value::as_array) {
        Some(list) => list
            .iter()
            .map(|w| Workspace {
                id: w.get("id").and_then(Value::as_str).unwrap_or_default().into(),
                organization: name(w, "organization"),
                viewer: name(w, "viewer"),
                can_write: w.get("canWrite").and_then(Value::as_bool),
            })
            .collect(),
        None if connected => vec![Workspace {
            id: v.pointer("/organization/urlKey").and_then(Value::as_str).unwrap_or_default().to_lowercase(),
            organization: name(v, "organization"),
            viewer: name(v, "viewer"),
            can_write: None,
        }],
        None => Vec::new(),
    };
    model.connected = Some(connected);
}

/// `linear:enabled:read` and `linear:status`; an older host without them reads as off.
pub fn read(s: &mut State) {
    request(s, "linear/enabled", "linear:enabled:read", json!([]), |s, enabled| {
        let model = &mut s.settings.pages.connectors.linear;
        match enabled {
            Ok(v) => {
                model.enabled = Some(v.get("enabled").and_then(Value::as_bool) == Some(true));
                model.move_to_started = Some(v.get("moveToStarted").and_then(Value::as_bool) != Some(false));
            }
            Err(_) => model.enabled = Some(false),
        }
    });
    request(s, "linear/status", "linear:status", json!([]), |s, answer| {
        let model = &mut s.settings.pages.connectors.linear;
        match answer {
            Ok(v) => status(model, &v),
            Err(_) => model.connected = Some(false),
        }
    });
}

/// `linearStatusLine` on a computer.
pub fn status_line(model: &Model) -> String {
    match model.workspaces.as_slice() {
        [only] => format!("Connected as {} to {}", only.viewer, only.organization),
        [] => "Not connected".into(),
        many => format!("Connected to {} workspaces", many.len()),
    }
}

impl State {
    /// The switch flips at once and goes back when the save fails (`changeEnabled`).
    pub fn linear_set_enabled(&mut self, on: bool) {
        let model = &mut self.settings.pages.connectors.linear;
        model.error = None;
        model.enabled = Some(on);
        request(self, "linear/enabled/save", "linear:enabled:save", json!([on]), move |s, answer| {
            let model = &mut s.settings.pages.connectors.linear;
            match answer {
                Ok(v) => model.enabled = Some(v.get("enabled").and_then(Value::as_bool).unwrap_or(on)),
                Err(e) => {
                    model.enabled = Some(!on);
                    model.error = Some(e.to_string());
                }
            }
            super::read(s);
        });
    }

    /// The box ticks at once and goes back when the save fails (`changeMoveToStarted`).
    pub fn linear_set_move_to_started(&mut self, on: bool) {
        let model = &mut self.settings.pages.connectors.linear;
        model.error = None;
        model.move_to_started = Some(on);
        request(self, "linear/move/save", "linear:move-to-started:save", json!([on]), move |s, answer| {
            let model = &mut s.settings.pages.connectors.linear;
            match answer {
                Ok(v) => model.move_to_started = Some(v.get("moveToStarted").and_then(Value::as_bool).unwrap_or(on)),
                Err(e) => {
                    model.move_to_started = Some(!on);
                    model.error = Some(e.to_string());
                }
            }
        });
    }

    /// Connect, Add or Start again: Linear's own window, or the browser. Until it comes back the row says so; a newer
    /// attempt replaces an older one, whose answer is dropped.
    pub fn linear_connect(&mut self, in_window: bool) {
        self.settings.pages.connectors.linear.connecting = Some(in_window);
        self.settings.pages.connectors.linear.error = None;
        request(self, "linear/connect", "linear:connect", json!([{ "window": in_window }]), |s, answer| {
            let model = &mut s.settings.pages.connectors.linear;
            model.connecting = None;
            match answer {
                Ok(v) => status(model, &v),
                Err(e) if e.to_string().contains(LINEAR_SIGN_IN_REPLACED) => {}
                Err(e) => model.error = Some(e.to_string()),
            }
            super::read(s);
        });
    }

    pub fn linear_disconnect(&mut self, workspace: &str) {
        self.settings.pages.connectors.linear.error = None;
        let slot = format!("linear/disconnect/{workspace}");
        request(self, slot, "linear:disconnect", json!([{ "workspace": workspace }]), |s, answer| {
            let model = &mut s.settings.pages.connectors.linear;
            match answer {
                Ok(v) => status(model, &v),
                Err(e) => model.error = Some(e.to_string()),
            }
            super::read(s);
        });
    }
}

fn line(look: Look, s: &State, title: &str, key_title: &str, description: Option<&str>, control: El) -> El {
    let t = look.t;
    let r = row()
        .key(row_key(key_title))
        .role("group")
        .label(title)
        .min_h(ROW_TWO_LINE)
        .w_full()
        .px(20.0)
        .py(8.0)
        .gap(24.0)
        .center_y()
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).w_full().wrap())
                .children(description.map(|d| text(d).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).w_full().wrap())),
        )
        .child(control);
    if lit(s, key_title) { r.fill(t.hover2) } else { r }
}

fn toggle(look: Look, key: &str, label: &str, on: bool, then: fn(&mut State, bool)) -> El {
    row()
        .key(key)
        .role("checkbox")
        .label(label)
        .checked(on)
        .focusable(true)
        .no_window_drag()
        .on_press(move |s: &mut State| then(s, !on))
        .child(check_box(look, on))
}

fn secondary(look: Look, key: String, label: &str, f: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    Button::new(key, label).variant(Variant::Secondary).size(Size::Sm).on_press(f).build(look)
}

/// The rows, each divided by a line, as the drawer draws them edge to edge.
pub fn rows(look: Look, s: &State) -> El {
    let t = look.t;
    let model = &s.settings.pages.connectors.linear;
    let enabled = model.enabled == Some(true);
    let mut out: Vec<El> = vec![line(
        look,
        s,
        LINEAR_TITLE,
        LINEAR_TITLE,
        Some(LINEAR_HINT),
        toggle(look, "settings/linear/enabled", LINEAR_TITLE, enabled, State::linear_set_enabled),
    )];
    if enabled {
        let moving = model.move_to_started == Some(true);
        for w in &model.workspaces {
            let read_only = if moving && w.can_write == Some(false) { format!(". {}", linear_read_only()) } else { String::new() };
            let id = w.id.clone();
            out.push(line(
                look,
                s,
                &w.organization,
                &format!("linear-{}", w.id),
                Some(&format!("Signed in as {}{read_only}", w.viewer)),
                secondary(look, format!("settings/linear/workspace/{}", w.id), "Disconnect", move |s: &mut State, _| {
                    s.linear_disconnect(&id)
                }),
            ));
        }
        if model.connected == Some(true) && model.move_to_started.is_some() {
            out.push(line(
                look,
                s,
                LINEAR_MOVE_TO_STARTED_TITLE,
                LINEAR_MOVE_TO_STARTED_TITLE,
                Some(LINEAR_MOVE_TO_STARTED_HINT),
                toggle(look, "settings/linear/move-to-started", LINEAR_MOVE_TO_STARTED_TITLE, moving, State::linear_set_move_to_started),
            ));
        }
        if let Some(connected) = model.connected {
            let title = if connected { LINEAR_ADD_WORKSPACE.to_string() } else { status_line(model) };
            let description = match model.connecting {
                Some(true) => Some(LINEAR_CONNECTING_WINDOW),
                Some(false) => Some(LINEAR_CONNECTING),
                None => connected.then_some(LINEAR_ADD_WORKSPACE_HINT),
            };
            let again = model.connecting.unwrap_or(connected);
            let connect = secondary(
                look,
                "settings/linear/connect".into(),
                if model.connecting.is_some() {
                    "Start again"
                } else if connected {
                    "Add"
                } else {
                    "Connect"
                },
                move |s: &mut State, _| s.linear_connect(again),
            );
            let controls = row()
                .gap(8.0)
                .center_y()
                .children((model.connecting == Some(true)).then(|| {
                    secondary(look, "settings/linear/use-browser".into(), LINEAR_USE_BROWSER, |s: &mut State, _| s.linear_connect(false))
                }))
                .child(connect);
            out.push(line(look, s, &title, LINEAR_ADD_WORKSPACE, description, controls));
        }
    }
    let mut list = col().key("settings/linear").w_full();
    for (i, r) in out.into_iter().enumerate() {
        if i > 0 {
            list = list.child(rune::el().h(1.0).w_full().fill(t.line));
        }
        list = list.child(r);
    }
    list.children(model.error.as_ref().map(|e| inline_error(look, e, 12.0).px(20.0).pb(12.0)))
}
