//! One service's setup inside Add connector (`ConnectorSetup.tsx`, `ConnectorFields.tsx`, `EmailFields.tsx`), and
//! the Edit sheet (`ConnectorEditSheet.tsx`). Tokens, secrets and passwords are typed into masked fields.

use rune::{El, TextEdit, Tx, col, row, text};

use super::catalog::{self, Preset};
use super::copy::*;
use super::fields::{hint, labelled, line, secret};
use super::{Pair, Setup};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::browser::parts::{inline_error, mono};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::choice::{SegmentSize, segmented};
use crate::ui::field::{FieldLook, text_area};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};
use crate::ui::scroll::scroll_area;

fn setup(s: &mut State) -> &mut Setup {
    &mut s.settings.pages.connectors.setup
}

fn link(look: Look, key: &str, words: &str, url: &str) -> El {
    let url = url.to_string();
    text(words).key(key).role("link").font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.accent_ink).on_press_tx(
        move |_: &mut State, tx: &mut Tx| {
            let _ = tx.open_url(&url);
        },
    )
}

fn redirect_url(look: Look, f: &Setup) -> El {
    let t = look.t;
    let url = catalog::callback_url();
    labelled(
        look,
        "Redirect URL",
        row()
            .w_full()
            .gap(8.0)
            .center_y()
            .child(
                row()
                    .grow(1.0)
                    .min_w(0.0)
                    .h(34.0)
                    .px(12.0)
                    .center_y()
                    .radius(RADIUS_CONTROL)
                    .border(1.0, t.line_strong)
                    .child(text(url).font(mono(look, 12.0)).color(t.ink2).truncate()),
            )
            .child(
                IconButton::new(
                    "settings/connectors/copy-redirect",
                    if f.copied { &icons::TICK_02 } else { &icons::COPY_01 },
                    "Copy redirect URL",
                )
                .size(IconSide::S32)
                .on_press(move |s: &mut State, tx: &mut Tx| {
                    tx.copy(url);
                    setup(s).copied = true;
                })
                .build(look),
            ),
    )
}

fn client_fields(look: Look, f: &Setup) -> Vec<El> {
    vec![
        labelled(
            look,
            "Client ID",
            line(look, "settings/connectors/client-id", &f.client_id, "Client ID", "", |s| &mut setup(s).client_id),
        ),
        labelled(
            look,
            "Client Secret",
            secret(look, "settings/connectors/client-secret", &f.client_secret, "Client Secret", "", |s| &mut setup(s).client_secret),
        ),
    ]
}

fn preset_fields(look: Look, p: &Preset, f: &Setup) -> Vec<El> {
    let t = look.t;
    match p.auth.as_str() {
        "token" => {
            let mut out = vec![labelled(
                look,
                "Access token",
                secret(look, "settings/connectors/token", &f.token, "Access token", "", |s| &mut setup(s).token),
            )];
            if let Some(url) = &p.token_url {
                out.push(link(look, "settings/connectors/token-link", &format!("Create a token on {}", p.name), url));
            }
            out
        }
        "app" => {
            let mut out: Vec<El> = Vec::new();
            if let Some(steps) = &p.app_steps {
                out.push(text(steps).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).w_full().wrap());
            }
            if let Some(url) = &p.app_url {
                let words = p.app_link.clone().unwrap_or_else(|| format!("Create a {} app", p.name));
                out.push(link(look, "settings/connectors/create-app", &words, url));
            }
            if p.app_redirect != Some(false) {
                out.push(redirect_url(look, f));
            }
            out.extend(client_fields(look, f));
            out
        }
        _ if p.command.is_some() => {
            let command = p.command.as_ref().map(|c| {
                (
                    c.env.clone(),
                    c.note.clone(),
                    std::iter::once(c.command.clone()).chain(c.args.iter().cloned()).collect::<Vec<_>>().join(" "),
                )
            });
            let (env, note, runs) = command.unwrap_or_default();
            let mut out: Vec<El> = env
                .iter()
                .enumerate()
                .map(|(i, field)| {
                    let value = f.env.get(i).map(|(_, v)| v.clone()).unwrap_or_default();
                    let key = format!("settings/connectors/env/{}", field.name);
                    let input = if field.secret {
                        secret(look, &key, &value, &field.label, "", env_at(i))
                    } else {
                        line(look, &key, &value, &field.label, field.placeholder.as_deref().unwrap_or_default(), env_at(i))
                    };
                    labelled(look, &field.label, input)
                })
                .collect();
            out.push(hint(look, &format!("{note} It runs {runs}.")));
            out
        }
        _ => vec![text(browser_sign_in(&p.name)).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).w_full().wrap()],
    }
}

fn pair_rows(look: Look, heading: &str, name: &str, add: &str, pairs: &[Pair]) -> El {
    let t = look.t;
    let last = pairs.len().saturating_sub(1);
    let mut out = col().w_full().gap(4.0).child(text(heading).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2));
    for (i, pair) in pairs.iter().enumerate() {
        let key = row()
            .w(170.0)
            .child(line(look, &format!("settings/connectors/pair/{i}/key"), &pair.key, name, name, move |s| &mut setup(s).pairs[i].key));
        let value = row().grow(1.0).min_w(0.0).child(secret(
            look,
            &format!("settings/connectors/pair/{i}/value"),
            &pair.value,
            "Value",
            "Value",
            move |s| &mut setup(s).pairs[i].value,
        ));
        let plus = IconButton::new(format!("settings/connectors/pair/{i}/add"), &icons::PLUS_SIGN, add)
            .size(IconSide::S32)
            .on_press(|s: &mut State, _: &mut Tx| setup(s).pairs.push(Pair::empty()))
            .build(look);
        out = out.child(row().w_full().gap(8.0).child(key).child(value).child(if i == last { plus } else { plus.opacity(0.0) }));
    }
    out
}

fn custom_fields(look: Look, f: &Setup) -> Vec<El> {
    let t = look.t;
    let kind = segmented(
        look,
        "settings/connectors/kind",
        "Starts from",
        &["Address", "Command"],
        usize::from(f.command_kind),
        SegmentSize::Small,
        |s: &mut State, i, _| {
            let f = setup(s);
            f.command_kind = i == 1;
            f.pairs = vec![Pair::empty()];
            f.error = None;
        },
    );
    let mut out = vec![row().child(kind)];
    if f.command_kind {
        out.push(labelled(
            look,
            "Command",
            col()
                .w_full()
                .gap(6.0)
                .child(line(look, "settings/connectors/command", &f.command, "Command", "npx", |s| &mut setup(s).command))
                .child(hint(look, COMMAND_HINT)),
        ));
        out.push(labelled(
            look,
            "Arguments (optional)",
            col()
                .w_full()
                .gap(6.0)
                .child(text_area(
                    look,
                    "settings/connectors/args",
                    &f.args,
                    72.0,
                    FieldLook { label: "Arguments", placeholder: "-y\n@scope/server", invalid: false },
                    |s: &mut State| &mut setup(s).args,
                ))
                .child(hint(look, ARGS_HINT)),
        ));
        out.push(pair_rows(look, "Environment (optional)", "Variable", "Add a variable", &f.pairs));
    } else {
        out.push(labelled(look, "Address", line(look, "settings/connectors/url", &f.url, "Address", "https://", |s| &mut setup(s).url)));
        let open = f.extras_open;
        out.push(
            text(EXTRAS)
                .key("settings/connectors/extras")
                .role("button")
                .expanded(open)
                .font(look.ui(weight(TEXT_12, MEDIUM)))
                .color(t.ink2)
                .on_press(move |s: &mut State| setup(s).extras_open = !open),
        );
        if open {
            out.push(pair_rows(look, "Headers, for servers that take an API key", "Header", "Add a header", &f.pairs));
            out.push(hint(look, EXTRAS_APP));
            out.extend(client_fields(look, f));
        }
    }
    out
}

fn email_fields(look: Look, f: &Setup) -> Vec<El> {
    let t = look.t;
    let (guess, link_to) = email_provider(&f.address.text);
    let mut password_hint = row()
        .w_full()
        .flex_wrap()
        .gap(4.0)
        .child(text(EMAIL_APP_PASSWORD_HINT).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).w_full().wrap());
    if let Some((name, url)) = link_to {
        password_hint =
            password_hint.child(link(look, "settings/connectors/app-password", &format!("Create an app password at {name}"), url));
    }
    let mut out = vec![
        labelled(
            look,
            "Address",
            line(look, "settings/connectors/address", &f.address, "Address", "you@example.com", |s| &mut setup(s).address),
        ),
        row()
            .key("settings/connectors/configure")
            .w_full()
            .radius(RADIUS_CARD)
            .border(1.0, t.line)
            .px(16.0)
            .py(12.0)
            .gap(12.0)
            .center_y()
            .child(text(EMAIL_CONFIGURE_HINT).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).grow(1.0).min_w(0.0).wrap())
            .child(
                Button::new("settings/connectors/configure-start", EMAIL_CONFIGURE_LABEL)
                    .variant(Variant::Secondary)
                    .disabled(true)
                    .build(look),
            ),
        labelled(
            look,
            "App password",
            secret(look, "settings/connectors/password", &f.password, "App password", "", |s| &mut setup(s).password),
        ),
        password_hint,
    ];
    if f.server_open {
        out.push(
            row()
                .w_full()
                .gap(12.0)
                .child(col().grow(1.0).min_w(0.0).child(labelled(
                    look,
                    "IMAP server",
                    line(
                        look,
                        "settings/connectors/host",
                        &f.host,
                        "IMAP server",
                        if guess.is_empty() { "imap.example.com" } else { &guess },
                        |s| &mut setup(s).host,
                    ),
                )))
                .child(col().w(96.0).child(labelled(
                    look,
                    "Port",
                    line(look, "settings/connectors/port", &f.port, "Port", "993", |s| &mut setup(s).port),
                ))),
        );
    } else {
        let words = if guess.is_empty() { "Choose the IMAP server".to_string() } else { format!("Server: {guess}, port 993. Change") };
        out.push(
            text(words)
                .key("settings/connectors/server")
                .role("button")
                .font(look.ui(weight(TEXT_12, MEDIUM)))
                .color(t.ink2)
                .on_press(|s: &mut State| setup(s).server_open = true),
        );
    }
    out
}

/// The setup form for `preset`, or for a custom connector.
pub fn form(look: Look, s: &State, preset: Option<&'static Preset>) -> El {
    let t = look.t;
    let f = &s.settings.pages.connectors.setup;
    let email = preset.is_some_and(|p| p.auth == "email");
    let linear = preset.is_some_and(|p| p.id == "linear") && !f.linear_mcp;
    let back = row()
        .key("settings/connectors/back")
        .role("button")
        .label("All services")
        .focusable(true)
        .no_window_drag()
        .h(28.0)
        .px(8.0)
        .ml(-8.0)
        .gap(4.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .on_press(|s: &mut State| s.settings.pages.connectors.sheet = Some(super::Sheet::Gallery))
        .child(icons::glyph(&icons::ARROW_LEFT_01, IconSize::S14, t.ink2))
        .child(text("All services").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2));
    let heading = if email { ADD_MAILBOX.to_string() } else { preset.map_or_else(|| "Custom connector".into(), |p| p.name.clone()) };
    let head = row().w_full().gap(12.0).center_y().child(super::sheet::preset_tile(look, preset, true)).child(
        col().min_w(0.0).child(text(heading).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink)).child(
            text(preset.map_or(CUSTOM_DESCRIPTION, |p| p.description.as_str()))
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink2)
                .wrap(),
        ),
    );
    let mut body = col()
        .key(format!("settings/connectors/setup/{}", preset.map_or("custom", |p| p.id.as_str())))
        .w_full()
        .px(24.0)
        .pt(20.0)
        .pb(16.0)
        .gap(16.0)
        .child(back)
        .child(head);
    if email {
        body = body.children(email_fields(look, f));
    } else if linear {
        body = body.child(
            col().w_full().gap(8.0).child(text(LINEAR_SETUP).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).w_full().wrap()).child(
                text(LINEAR_MCP_INSTEAD)
                    .key("settings/connectors/linear-mcp")
                    .role("button")
                    .font(look.ui(weight(TEXT_12, MEDIUM)))
                    .color(t.accent_ink)
                    .on_press(|s: &mut State| {
                        let f = setup(s);
                        f.linear_mcp = true;
                        f.name = TextEdit::new("Linear MCP");
                    }),
            ),
        );
    } else {
        body = body.child(labelled(
            look,
            "Name",
            col()
                .w_full()
                .gap(6.0)
                .child(line(look, "settings/connectors/name", &f.name, "Name", "", |s| &mut setup(s).name))
                .child(hint(look, NAME_HINT)),
        ));
        if let Some(p) = preset.filter(|p| !p.regions.is_empty()) {
            let labels: Vec<&str> = p.regions.iter().map(|r| r.label.as_str()).collect();
            let selected = f.region.as_deref().and_then(|r| labels.iter().position(|l| *l == r)).unwrap_or(0);
            let owned: Vec<String> = labels.iter().map(|l| l.to_string()).collect();
            body = body.child(labelled(
                look,
                "Region",
                row().child(segmented(
                    look,
                    "settings/connectors/region",
                    "Region",
                    &labels,
                    selected,
                    SegmentSize::Small,
                    move |s: &mut State, i, _| {
                        setup(s).region = owned.get(i).cloned();
                    },
                )),
            ));
        }
        body = match preset {
            Some(p) if p.id == "linear" => {
                body.child(text(browser_sign_in(&p.name)).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).w_full().wrap())
            }
            Some(p) => body.children(preset_fields(look, p, f)),
            None => body.children(custom_fields(look, f)),
        };
    }
    body = body.children(f.error.as_ref().map(|e| inline_error(look, e, 12.0)));
    let busy = s.settings_loading(super::actions::SUBMIT);
    let buttons = row()
        .w_full()
        .justify_end()
        .gap(8.0)
        .px(24.0)
        .py(12.0)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(
            Button::new("settings/connectors/setup-cancel", "Cancel")
                .variant(Variant::Secondary)
                .disabled(busy)
                .on_press(|s: &mut State, _: &mut Tx| s.connectors_close_sheet())
                .build(look),
        )
        .child(
            Button::new(
                "settings/connectors/submit",
                match (busy, email) {
                    (true, true) => "Checking…",
                    (true, false) => "Adding…",
                    _ => submit_label(preset, f.command_kind, f.linear_mcp),
                },
            )
            .disabled(busy)
            .on_press(|s: &mut State, _: &mut Tx| s.connectors_submit())
            .build(look),
        );
    col().w_full().h_full().child(scroll_area(look, "settings/connectors/setup/scroll", body, 0.0).grow(1.0)).child(buttons)
}

fn edit_form(s: &mut State) -> &mut super::Edit {
    s.settings.pages.connectors.edit.get_or_insert_with(super::Edit::default)
}

/// Draws the Edit sheet: its name, and its OAuth app or the command it runs.
pub fn draw_edit(look: Look, s: &State, layer: &mut Layer) {
    let model = &s.settings.pages.connectors;
    let Some(edit) = &model.edit else { return };
    let Some(c) = model.find(&edit.id) else { return };
    let mut body = col().w_full().gap(16.0).child(labelled(
        look,
        "Name",
        line(look, "settings/connectors/edit/name", &edit.name, "Name", "", |s| &mut edit_form(s).name),
    ));
    if c.kind == "command" {
        body = body
            .child(labelled(
                look,
                "Command",
                line(look, "settings/connectors/edit/command", &edit.command, "Command", "npx", |s| &mut edit_form(s).command),
            ))
            .child(labelled(
                look,
                "Arguments (optional)",
                text_area(
                    look,
                    "settings/connectors/edit/args",
                    &edit.args,
                    72.0,
                    FieldLook { label: "Arguments", placeholder: "", invalid: false },
                    |s: &mut State| &mut edit_form(s).args,
                ),
            ));
    } else {
        body = body
            .child(hint(look, EXTRAS_APP))
            .child(labelled(
                look,
                "Client ID",
                line(look, "settings/connectors/edit/client-id", &edit.client_id, "Client ID", "", |s| &mut edit_form(s).client_id),
            ))
            .child(labelled(
                look,
                "Client Secret",
                secret(look, "settings/connectors/edit/client-secret", &edit.client_secret, "Client Secret", "", |s| {
                    &mut edit_form(s).client_secret
                }),
            ));
    }
    body = body.children(edit.error.as_ref().map(|e| inline_error(look, e, 12.0)));
    let busy = s.settings_loading(super::actions::EDIT);
    let buttons = vec![
        Button::new("settings/connectors/edit/cancel", "Cancel")
            .variant(Variant::Secondary)
            .disabled(busy)
            .on_press(|s: &mut State, _: &mut Tx| s.connectors_close_edit())
            .build(look),
        Button::new("settings/connectors/edit/save", if busy { "Saving…" } else { "Save" })
            .size(Size::Md)
            .disabled(busy)
            .on_press(|s: &mut State, _: &mut Tx| s.connectors_save_edit())
            .build(look),
    ];
    let title = format!("Edit {}", c.name);
    dialog(
        look,
        DialogSpec { key: "settings/connectors/edit", title: &title, description: None, width: 480.0, bar: true },
        body,
        buttons,
        |s: &mut State, _| s.connectors_close_edit(),
        layer,
    );
}

fn env_at(i: usize) -> impl for<'a> Fn(&'a mut State) -> &'a mut TextEdit + 'static {
    move |s| {
        let env = &mut setup(s).env;
        while env.len() <= i {
            env.push((String::new(), TextEdit::default()));
        }
        &mut env[i].1
    }
}
