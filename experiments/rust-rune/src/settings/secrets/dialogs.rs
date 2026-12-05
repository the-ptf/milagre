//! The Secrets dialogs (`SecretDialogs.tsx`, `LoginDialogs.tsx`): add, replace, edit, delete, recent uses and the two
//! imports with their results.

use rune::{El, Tx, col, row, text};

use super::actions::ready;
use super::copy::*;
use super::fields::{block, line, opt_ins, remove_export, scope, source};
use super::{Dialog, Model, Use};
use crate::app::State;
use crate::settings::browser::now;
use crate::settings::browser::parts::{empty_compact, inline_error, mono};
use crate::settings::projects::general::ago;
use crate::settings::rows::list;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CHIP;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Variant};
use crate::ui::field::FieldLook;
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};

fn close(s: &mut State, _: &mut Tx) {
    s.secrets_close();
}

fn cancel(look: Look) -> El {
    Button::new("settings/secrets/cancel", "Cancel").variant(Variant::Secondary).on_press(close).build(look)
}

fn primary(look: Look, model: &Model, label: &str, busy: bool) -> El {
    Button::new("settings/secrets/save", label)
        .disabled(busy || !ready(model))
        .on_press(|s: &mut State, _: &mut Tx| s.secrets_save())
        .build(look)
}

fn done(look: Look) -> El {
    Button::new("settings/secrets/done", "Done").on_press(close).build(look)
}

fn form_buttons(look: Look, s: &State, model: &Model, label: &str) -> Vec<El> {
    vec![cancel(look), primary(look, model, label, s.settings_loading(super::actions::SAVE))]
}

fn muted(look: Look, words: &str) -> El {
    text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3).w_full().wrap()
}

fn error(look: Look, model: &Model) -> Option<El> {
    model.form.error.as_deref().map(|e| inline_error(look, e, 12.0))
}

/// The Projects with a Git origin a scope can name (`scopeChoices`), once each.
fn choices(s: &State) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    for project in s.settings_projects() {
        if let Some(origin) = project.origin.as_deref()
            && !out.iter().any(|(o, _)| o == origin)
        {
            out.push((origin.to_string(), project.name.to_string()));
        }
    }
    out
}

fn add(look: Look, s: &State, model: &Model) -> El {
    let f = &model.form;
    let name = f.name.text.trim();
    let problem = if name.is_empty() { None } else { name_problem(name) };
    let under = match (&problem, model.find(name)) {
        (Some(p), _) => Some(inline_error(look, p, 12.0)),
        (None, Some(_)) => Some(muted(look, &replaces(name))),
        _ => None,
    };
    let name_field = line(
        look,
        "settings/secrets/name",
        &f.name,
        FieldLook { label: NAME, placeholder: "NPM_TOKEN", invalid: problem.is_some() },
        |s: &mut State| &mut s.settings.pages.secrets.form.name,
    );
    col()
        .w_full()
        .gap(20.0)
        .child(block(look, NAME, std::iter::once(name_field).chain(under).collect()))
        .child(source(look, f, true, None))
        .child(note(look, model))
        .child(scope(look, f, &choices(s)))
        .child(opt_ins(look, f, f.file_mode, false))
        .children(error(look, model))
}

fn note(look: Look, model: &Model) -> El {
    let spec = FieldLook { label: NOTE, placeholder: "", invalid: false };
    block(
        look,
        NOTE,
        vec![line(look, "settings/secrets/note", &model.form.note, spec, |s: &mut State| &mut s.settings.pages.secrets.form.note)],
    )
}

fn add_login(look: Look, s: &State, model: &Model) -> El {
    let f = &model.form;
    let site = login_site(&f.site.text);
    let under = match &site {
        Err(problem) => Some(inline_error(look, problem, 12.0)),
        Ok(Some(origin)) if origin != f.site.text.trim() => Some(muted(look, &login_host(origin))),
        _ => None,
    };
    let site_field = line(
        look,
        "settings/secrets/site",
        &f.site,
        FieldLook { label: SITE, placeholder: SITE_PLACEHOLDER, invalid: site.is_err() },
        |s: &mut State| &mut s.settings.pages.secrets.form.site,
    );
    let user = line(
        look,
        "settings/secrets/username",
        &f.username,
        FieldLook { label: USERNAME, placeholder: "", invalid: false },
        |s: &mut State| &mut s.settings.pages.secrets.form.username,
    );
    col()
        .w_full()
        .gap(20.0)
        .child(block(look, SITE, std::iter::once(site_field).chain(under).collect()))
        .child(block(look, USERNAME, vec![user]))
        .child(source(look, f, false, Some(PASSWORD)))
        .child(note(look, model))
        .child(scope(look, f, &choices(s)))
        .child(opt_ins(look, f, false, true))
        .children(error(look, model))
}

fn chat_label(s: &State, chat_id: &str) -> String {
    let (project, id) = chat_id.rsplit_once('#').unwrap_or((chat_id, ""));
    let name = s
        .settings_projects()
        .into_iter()
        .find(|p| &*p.path == project)
        .map(|p| p.name.to_string())
        .unwrap_or_else(|| project.rsplit('/').find(|part| !part.is_empty()).unwrap_or(project).to_string());
    if id.parse::<u64>().is_ok() { format!("{name} · Chat {id}") } else { name }
}

fn uses_list(look: Look, s: &State, uses: &Option<Result<Vec<Use>, String>>) -> El {
    let t = look.t;
    match uses {
        None => super::view::skeleton(look, 2),
        Some(Err(e)) => inline_error(look, e, 12.0),
        Some(Ok(uses)) if uses.is_empty() => empty_compact(look, "settings/secrets/no-uses", NO_USES),
        Some(Ok(uses)) => {
            let at = now(s);
            list(
                look,
                uses.iter()
                    .map(|u| {
                        col()
                            .w_full()
                            .px(12.0)
                            .py(8.0)
                            .gap(2.0)
                            .child(
                                row()
                                    .w_full()
                                    .gap(12.0)
                                    .justify_between()
                                    .child(text(chat_label(s, &u.chat_id)).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).truncate())
                                    .child(text(ago(u.at, at)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap()),
                            )
                            .child(
                                row()
                                    .w_full()
                                    .gap(8.0)
                                    .child(
                                        text(u.command.as_deref().unwrap_or(AMBIENT.0))
                                            .font(mono(look, 12.0))
                                            .color(t.ink2)
                                            .grow(1.0)
                                            .min_w(0.0)
                                            .truncate(),
                                    )
                                    .child(text(&u.computer).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap()),
                            )
                    })
                    .collect(),
            )
        }
    }
}

fn skipped_list(look: Look, skipped: &[(String, String)]) -> Option<El> {
    let t = look.t;
    (!skipped.is_empty()).then(|| {
        col().w_full().gap(6.0).child(text(SKIPPED).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2)).child(list(
            look,
            skipped
                .iter()
                .map(|(name, reason)| {
                    col()
                        .w_full()
                        .px(12.0)
                        .py(8.0)
                        .gap(2.0)
                        .child(text(name).font(mono(look, 12.0)).color(t.ink).truncate())
                        .child(text(reason).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).w_full().wrap())
                })
                .collect(),
        ))
    })
}

fn chips(look: Look, names: &[String]) -> Option<El> {
    let t = look.t;
    (!names.is_empty()).then(|| {
        row().w_full().flex_wrap().gap(6.0).children(
            names
                .iter()
                .map(|name| row().px(8.0).py(2.0).radius(RADIUS_CHIP).fill(t.field).child(text(name).font(mono(look, 12.0)).color(t.ink2))),
        )
    })
}

fn spec<'a>(title: &'a str, description: Option<&'a str>, width: f32, bar: bool) -> DialogSpec<'a> {
    DialogSpec { key: "settings/secrets/dialog", title, description, width, bar }
}

/// Draws the open dialog into `layer`.
pub fn draw(look: Look, s: &State, layer: &mut Layer) {
    let model = &s.settings.pages.secrets;
    let Some(open) = &model.dialog else { return };
    let secret = |name: &str| model.find(name).cloned().unwrap_or_default();
    match open {
        Dialog::Add => dialog(look, spec(ADD, None, 520.0, true), add(look, s, model), form_buttons(look, s, model, ADD), close, layer),
        Dialog::AddLogin => dialog(
            look,
            spec(ADD_LOGIN, None, 520.0, true),
            add_login(look, s, model),
            form_buttons(look, s, model, ADD_LOGIN),
            close,
            layer,
        ),
        Dialog::Replace(name) => {
            let secret = secret(name);
            let login = secret.is_login();
            let title = if login { REPLACE_PASSWORD } else { REPLACE };
            let label = login.then_some(PASSWORD);
            let body = col().w_full().gap(12.0).child(source(look, &model.form, !login, label)).children(error(look, model));
            dialog(look, spec(title, Some(&secret.title()), 480.0, false), body, form_buttons(look, s, model, title), close, layer);
        }
        Dialog::Edit(name) => {
            let secret = secret(name);
            let body = col()
                .w_full()
                .gap(20.0)
                .child(note(look, model))
                .child(scope(look, &model.form, &choices(s)))
                .child(opt_ins(look, &model.form, secret.kind == "file", secret.is_login()))
                .children(error(look, model));
            dialog(look, spec(EDIT, Some(&secret.title()), 520.0, true), body, form_buttons(look, s, model, "Save"), close, layer);
        }
        Dialog::Delete(name) => {
            let secret = secret(name);
            let confirm = match &secret.login {
                Some(login) => login_remove_confirm(&login_host(&login.origin), &login.username),
                None => remove_confirm(&secret.name),
            };
            let delete = Button::new("settings/secrets/delete-confirm", REMOVE)
                .disabled(s.settings_loading(super::actions::SAVE))
                .variant(Variant::Danger)
                .on_press(|s: &mut State, _: &mut Tx| s.secrets_save())
                .build(look);
            let body = col().w_full().children(error(look, model));
            dialog(look, spec(REMOVE, Some(&confirm), 420.0, false), body, vec![cancel(look), delete], close, layer);
        }
        Dialog::Log { name, uses } => {
            dialog(look, spec(LOG, Some(name), 560.0, false), uses_list(look, s, uses), Vec::new(), close, layer);
        }
        Dialog::Import(file) => {
            let body = col()
                .w_full()
                .gap(20.0)
                .child(scope(look, &model.form, &choices(s)))
                .child(opt_ins(look, &model.form, false, false))
                .children(error(look, model));
            dialog(look, spec(IMPORT_ENV, Some(&file.file_name), 520.0, true), body, form_buttons(look, s, model, IMPORT), close, layer);
        }
        Dialog::ImportLogins(file) => {
            let body = col()
                .w_full()
                .gap(20.0)
                .child(scope(look, &model.form, &choices(s)))
                .child(remove_export(look, &model.form))
                .children(error(look, model));
            let title = IMPORT_PASSWORDS;
            dialog(look, spec(title, Some(&file.file_name), 520.0, true), body, form_buttons(look, s, model, IMPORT), close, layer);
        }
        Dialog::Imported { file_name, imported: names, skipped } => {
            let body = col().w_full().gap(16.0).children(chips(look, names)).children(skipped_list(look, skipped));
            dialog(look, spec(&imported(names.len()), Some(file_name), 480.0, false), body, vec![done(look)], close, layer);
        }
        Dialog::LoginsImported { file_name, imported, skipped, removed } => {
            let body = col()
                .w_full()
                .gap(16.0)
                .children(skipped_list(look, skipped))
                .child(muted(look, if *removed { EXPORT_DELETED } else { DELETE_EXPORT }));
            let title = logins_imported(*imported);
            dialog(look, spec(&title, Some(file_name), 480.0, false), body, vec![done(look)], close, layer);
        }
    }
}
