//! Import from another app (`settings/ImportDialog.tsx`, `@milagre/shared/ade-import`): the Projects and threads T3
//! Code, Paseo and Orca left on this computer, picked and brought over by `import:run`.

use rune::{El, ScrollSpec, Tx, col, el, row, text};
use serde_json::{Value, json};

use super::cleanup::row_date;
use super::parts::tri_box;
use crate::app::State;
use crate::data::LOCAL;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Variant};
use crate::ui::choice::Check;
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};

pub const IMPORT_TITLE: &str = "Import from another app";
pub const IMPORT_INTRO: &str = "Bring Projects and ongoing Chats from T3 Code, Paseo or Orca. Imported Chats keep their history and pick up the same agent conversation.";
pub const IMPORT_NONE: &str = "Milagre didn't find T3 Code, Paseo or Orca data on this computer.";

fn unsupported_label(why: &str) -> &'static str {
    match why {
        "unsupported" => "Milagre doesn't support this agent, so it can't be imported",
        "no-session" => "It never started, so there's nothing to bring",
        _ => "Its conversation isn't on this computer. Import it on the computer where it ran",
    }
}

/// The picked Projects (by `source:path`) and threads (by id).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Selection {
    pub projects: Vec<String>,
    pub threads: Vec<String>,
}

/// The dialog while open: the scan, what is picked, and the result once it ran.
#[derive(Clone, Debug, Default)]
pub struct Import {
    pub scan: Option<Value>,
    pub error: Option<String>,
    pub selection: Selection,
    pub result: Option<Value>,
    pub now: i64,
}

fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}

fn list(v: &Value, key: &str) -> Vec<Value> {
    v[key].as_array().cloned().unwrap_or_default()
}

fn on(v: &Value, key: &str) -> bool {
    v[key].as_bool().unwrap_or(false)
}

fn list_of(names: &[String]) -> String {
    match names {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

/// `foundSources`: the apps this computer has data from.
pub fn found_sources(scan: Option<&Value>) -> Vec<Value> {
    scan.map(|scan| list(scan, "sources"))
        .unwrap_or_default()
        .into_iter()
        .filter(|source| on(source, "found") && !list(source, "projects").is_empty())
        .collect()
}

pub fn import_intro(scan: Option<&Value>) -> String {
    let names: Vec<String> = found_sources(scan).iter().map(|source| s(source, "label").to_string()).collect();
    if names.is_empty() {
        IMPORT_INTRO.into()
    } else {
        format!(
            "Bring Projects and ongoing Chats from {}. Imported Chats keep their history and pick up the same agent conversation.",
            list_of(&names)
        )
    }
}

pub fn project_key(source: &str, project: &Value) -> String {
    format!("{source}:{}", s(project, "path"))
}

pub fn importable(thread: &Value) -> bool {
    !on(thread, "imported") && thread["unsupported"].as_str().is_none()
}

/// `defaultSelection`: every Project not yet in Milagre and its importable threads that aren't archived.
pub fn default_selection(scan: &Value) -> Selection {
    let mut pick = Selection::default();
    for source in list(scan, "sources") {
        for project in list(&source, "projects") {
            if !on(&project, "exists") {
                continue;
            }
            let open: Vec<String> =
                list(&project, "threads").iter().filter(|t| importable(t) && !on(t, "archived")).map(|t| s(t, "id").to_string()).collect();
            if !on(&project, "registered") || !open.is_empty() {
                pick.projects.push(project_key(s(&source, "id"), &project));
            }
            pick.threads.extend(open);
        }
    }
    pick
}

fn count(n: usize, noun: &str) -> String {
    format!("{n} {noun}{}", if n == 1 { "" } else { "s" })
}

/// `importSummary`: the line after an import.
pub fn import_summary(result: &Value) -> String {
    let names = |projects: Vec<&Value>| {
        let mut seen: Vec<(String, String)> = Vec::new();
        for p in projects {
            if !seen.iter().any(|(path, _)| path == s(p, "path")) {
                seen.push((s(p, "path").to_string(), s(p, "name").to_string()));
            }
        }
        seen.into_iter().map(|(_, name)| name).collect::<Vec<_>>()
    };
    let projects = list(result, "projects");
    let touched = names(projects.iter().collect());
    let added = names(projects.iter().filter(|p| p["added"] != Value::Bool(false)).collect());
    let what = |names: &[String]| if names.len() == 1 { names[0].clone() } else { count(names.len(), "Project") };
    let chats = result["chats"].as_u64().unwrap_or(0) as usize;
    let lead = if chats > 0 {
        format!("Imported {} into {}.", count(chats, "Chat"), what(&touched))
    } else if !added.is_empty() {
        format!("Imported {}.", what(&added))
    } else {
        "Nothing new to import.".into()
    };
    let skipped = list(result, "skipped");
    let already = skipped.iter().filter(|item| s(item, "reason") == "already-imported").count();
    let other = skipped.len() - already;
    let mut parts = vec![lead];
    if already > 0 {
        parts.push(format!("{} already in Milagre.", count(already, "Chat")));
    }
    if other > 0 {
        parts.push(format!("{other} skipped."));
    }
    parts.join(" ")
}

fn agent_label(thread: &Value) -> String {
    let provider = thread["provider"].as_str().or_else(|| thread["sourceProvider"].as_str()).unwrap_or_default();
    match provider {
        "claude" | "claudeAgent" => "Claude".into(),
        "codex" => "Codex".into(),
        "cursor" => "Cursor".into(),
        "opencode" => "OpenCode".into(),
        _ => thread["sourceProvider"].as_str().unwrap_or("Unknown agent").to_string(),
    }
}

/// `threadDetail`: its agent, branch and why it can't come over.
pub fn thread_detail(thread: &Value) -> String {
    let state = if on(thread, "imported") {
        Some("Already in Milagre")
    } else if let Some(why) = thread["unsupported"].as_str() {
        Some(unsupported_label(why))
    } else if on(thread, "archived") {
        Some("Archived")
    } else {
        None
    };
    let mut parts = vec![agent_label(thread)];
    parts.extend(thread["branch"].as_str().filter(|b| !b.is_empty()).map(str::to_string));
    parts.extend(state.map(str::to_string));
    parts.join(" · ")
}

pub fn project_detail(project: &Value) -> String {
    if !on(project, "exists") {
        return "Its folder is no longer there. Restore it, then import again".into();
    }
    let threads = list(project, "threads");
    let open = threads.iter().filter(|t| importable(t)).count();
    let imported = threads.iter().filter(|t| on(t, "imported")).count();
    let chats = |n: usize| format!("{n} {}", if n == 1 { "Chat" } else { "Chats" });
    let mut parts = Vec::new();
    if on(project, "registered") {
        parts.push("Already in Milagre".to_string());
    }
    if let Some(n) = project["worktrees"].as_u64().filter(|n| *n > 0) {
        parts.push(format!("{n} {}", if n == 1 { "worktree" } else { "worktrees" }));
    }
    if open > 0 {
        parts.push(format!("{open} of {} can come over", chats(threads.len())));
    }
    if imported > 0 {
        parts.push(format!("{imported} of {} already in Milagre", chats(threads.len())));
    }
    if parts.is_empty() { s(project, "path").to_string() } else { parts.join(" · ") }
}

pub fn project_state(pick: &Selection, source: &str, project: &Value) -> Check {
    let key = project_key(source, project);
    let open: Vec<Value> = list(project, "threads").into_iter().filter(importable).collect();
    let picked = open.iter().filter(|t| pick.threads.iter().any(|id| id == s(t, "id"))).count();
    if !pick.projects.contains(&key) {
        return if picked > 0 { Check::Mixed } else { Check::Off };
    }
    if picked == open.len() { Check::On } else { Check::Mixed }
}

pub fn toggle_project(pick: &Selection, source: &str, project: &Value, turn_on: bool) -> Selection {
    let key = project_key(source, project);
    let ids: Vec<String> = list(project, "threads").iter().filter(|t| importable(t)).map(|t| s(t, "id").to_string()).collect();
    let mut threads: Vec<String> = pick.threads.iter().filter(|id| !ids.contains(id)).cloned().collect();
    let mut projects: Vec<String> = pick.projects.iter().filter(|item| **item != key).cloned().collect();
    if turn_on {
        projects.push(key);
        threads.extend(ids);
    }
    Selection { projects, threads }
}

pub fn toggle_thread(pick: &Selection, source: &str, project: &Value, thread: &Value, turn_on: bool) -> Selection {
    let key = project_key(source, project);
    let id = s(thread, "id").to_string();
    let mut threads: Vec<String> = pick.threads.iter().filter(|t| **t != id).cloned().collect();
    if !turn_on {
        return Selection { projects: pick.projects.clone(), threads };
    }
    let mut projects = pick.projects.clone();
    if !projects.contains(&key) {
        projects.push(key);
    }
    threads.push(id);
    Selection { projects, threads }
}

pub fn import_label(pick: &Selection) -> String {
    match (pick.threads.len(), pick.projects.len()) {
        (0, 0) => "Import".into(),
        (0, n) => format!("Import {n} {}", if n == 1 { "Project" } else { "Projects" }),
        (n, _) => format!("Import {n} {}", if n == 1 { "Chat" } else { "Chats" }),
    }
}

/// `stayedBehind`: everything that didn't come over, with why.
pub fn stayed_behind(result: &Value, scan: Option<&Value>) -> Vec<(String, String)> {
    let mut lines: Vec<(String, String)> = list(result, "skipped")
        .iter()
        .filter(|item| s(item, "reason") != "already-imported")
        .map(|item| (s(item, "title").to_string(), s(item, "message").to_string()))
        .collect();
    let seen: Vec<String> = lines.iter().map(|(title, _)| title.clone()).collect();
    for source in found_sources(scan) {
        for project in list(&source, "projects") {
            let exists = on(&project, "exists");
            if !exists && !seen.iter().any(|t| t == s(&project, "name")) {
                lines.push((s(&project, "name").to_string(), project_detail(&project)));
            }
            for thread in if exists { list(&project, "threads") } else { Vec::new() } {
                if let Some(why) = thread["unsupported"].as_str()
                    && !seen.iter().any(|t| t == s(&thread, "title"))
                {
                    lines.push((s(&thread, "title").to_string(), unsupported_label(why).to_string()));
                }
            }
        }
    }
    lines
}

fn import(s: &mut State) -> Option<&mut Import> {
    s.settings.pages.worktrees.import.as_mut()
}

impl State {
    /// Opens the dialog and scans, picking what `defaultSelection` picks.
    pub fn worktrees_open_import(&mut self) {
        self.settings.pages.worktrees.import = Some(Import { now: super::now(self), ..Import::default() });
        self.settings_request("import/scan", LOCAL, "import:scan", json!([]), |s, answer| {
            let Some(open) = import(s) else { return };
            match answer {
                Ok(scan) => {
                    open.selection = default_selection(&scan);
                    open.scan = Some(scan);
                }
                Err(error) => open.error = Some(error.to_string()),
            }
        });
    }

    pub fn worktrees_import_pick(&mut self, pick: impl FnOnce(&Selection) -> Selection) {
        if let Some(open) = import(self) {
            open.selection = pick(&open.selection);
        }
    }

    /// Runs the import; the dialog then shows what came over.
    pub fn worktrees_run_import(&mut self) {
        if self.settings_loading(RUN) {
            return;
        }
        let Some(pick) = self.settings.pages.worktrees.import.as_ref().map(|open| open.selection.clone()) else { return };
        let args = json!([{ "projects": pick.projects, "threads": pick.threads }]);
        self.settings_request(RUN, LOCAL, "import:run", args, |s, answer| {
            let Some(open) = import(s) else { return };
            match answer {
                Ok(result) => {
                    open.result = Some(result);
                    open.error = None;
                }
                Err(error) => open.error = Some(error.to_string()),
            }
        });
    }
}

/// The slot of the import itself, which reads "Importing…" and holds the dialog open while it runs.
pub const RUN: &str = "import/run";

fn close(s: &mut State, _: &mut Tx) {
    if s.settings_loading(RUN) {
        return;
    }
    s.settings.pages.worktrees.import = None;
}

#[allow(clippy::too_many_arguments)]
fn line(
    look: Look,
    key: String,
    state: Check,
    enabled: bool,
    title: &str,
    detail: String,
    date: Option<String>,
    indent: bool,
    press: impl Fn(&mut State) + 'static,
) -> El {
    let t = look.t;
    let mut r = row()
        .key(key)
        .role("checkbox")
        .label(title.to_string())
        .description(detail.clone())
        .w_full()
        .pl(if indent { 40.0 } else { 12.0 })
        .pr(12.0)
        .py(if indent { 6.0 } else { 8.0 })
        .gap(12.0)
        .center_y()
        .no_window_drag()
        .child(tri_box(look, state))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(
                    text(title.to_string())
                        .font(look.ui(weight(TEXT_13, if indent { crate::theme::typography::REGULAR } else { MEDIUM })))
                        .color(t.ink)
                        .truncate(),
                )
                .child(text(detail).font(look.ui(TEXT_12)).color(t.ink3).w_full().wrap()),
        )
        .children(date.map(|d| text(d).font(look.ui(TEXT_12)).color(t.ink3).nowrap()));
    r = match state {
        Check::Mixed => r.checked_mixed(),
        state => r.checked(state == Check::On),
    };
    if enabled { r.focusable(true).hover(t.hover.alpha(t.hover.a * 0.5)).on_press(press) } else { r.opacity(0.6).disabled(true) }
}

fn sources(look: Look, st: &State, open: &Import, found: &[Value]) -> El {
    let t = look.t;
    let mut c = col().w_full().role("list");
    for (i, source) in found.iter().enumerate() {
        let id = s(source, "id").to_string();
        let mut head = row()
            .px(12.0)
            .pt(12.0)
            .pb(4.0)
            .gap(8.0)
            .child(text(s(source, "label").to_string()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3).role("heading").level(3));
        if let Some(error) = source["error"].as_str() {
            head = head.child(text(format!("Couldn't read all of it: {error}")).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.orange_ink));
        }
        let mut section = col().key(format!("settings/import/source/{id}")).w_full().child(head);
        for project in list(source, "projects") {
            let exists = on(&project, "exists");
            let (source_id, p) = (id.clone(), project.clone());
            let state = project_state(&open.selection, &id, &project);
            section = section.child(line(
                look,
                format!("settings/import/project/{}", s(&project, "name")),
                state,
                exists,
                s(&project, "name"),
                project_detail(&project),
                None,
                false,
                move |st: &mut State| {
                    st.worktrees_import_pick(|pick| toggle_project(pick, &source_id, &p, state == Check::Off));
                },
            ));
            if !exists {
                continue;
            }
            let mut threads = col().w_full().pb(4.0);
            for thread in list(&project, "threads") {
                let picked = open.selection.threads.iter().any(|t| t == s(&thread, "id"));
                let date = thread["updatedAt"].as_i64().map(|at| row_date(st, at, open.now));
                let (source_id, p, th) = (id.clone(), project.clone(), thread.clone());
                threads = threads.child(line(
                    look,
                    format!("settings/import/thread/{}", s(&thread, "title")),
                    if picked { Check::On } else { Check::Off },
                    importable(&thread),
                    s(&thread, "title"),
                    thread_detail(&thread),
                    date,
                    true,
                    move |st: &mut State| {
                        st.worktrees_import_pick(|pick| toggle_thread(pick, &source_id, &p, &th, !picked));
                    },
                ));
            }
            section = section.child(threads);
        }
        if i > 0 {
            c = c.child(el().h(1.0).w_full().fill(t.line));
        }
        c = c.child(section);
    }
    col()
        .w_full()
        .max_h(400.0)
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .clip_rounded(RADIUS_CONTROL)
        .child(col().key("settings/import/list").w_full().max_h(400.0).scroll(ScrollSpec::default()).child(c))
}

fn result_view(look: Look, open: &Import, result: &Value) -> El {
    let t = look.t;
    let behind = stayed_behind(result, open.scan.as_ref());
    let mut c = col().key("settings/import/result").w_full().gap(8.0);
    if !behind.is_empty() {
        let items = behind.iter().fold(
            col().w_full().gap(4.0).padding(4.0).radius(RADIUS_CONTROL).border(1.0, t.line).role("list"),
            |list, (title, why)| {
                list.child(
                    col()
                        .key(format!("settings/import/skipped/{title}"))
                        .px(8.0)
                        .py(6.0)
                        .child(text(title.clone()).font(look.ui(TEXT_13)).color(t.ink).truncate())
                        .child(text(why.clone()).font(look.ui(TEXT_12)).color(t.ink3).w_full().wrap()),
                )
            },
        );
        c = c.child(text("Didn't come over").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3).role("heading").level(3)).child(items);
    }
    if result["chats"].as_u64().unwrap_or(0) > 0 {
        c = c.child(text("Your imported Chats are in the sidebar.").font(look.ui(TEXT_12)).color(t.ink3));
    }
    c
}

fn centered(look: Look, key: &str, words: &str) -> El {
    row()
        .key(key)
        .w_full()
        .py(24.0)
        .justify_center()
        .child(text(words.to_string()).font(look.ui(TEXT_13)).color(look.t.ink3).role("status").wrap())
}

/// The dialog, while open.
pub fn modal(look: Look, st: &State, layer: &mut Layer) {
    let Some(open) = &st.settings.pages.worktrees.import else { return };
    let t = look.t;
    let found = found_sources(open.scan.as_ref());
    let description = open.result.as_ref().map_or_else(|| import_intro(open.scan.as_ref()), import_summary);
    let mut body = col().w_full().gap(12.0);
    if let Some(error) = &open.error {
        let lower = error.to_lowercase();
        let words = if ["unknown", "no handler", "not allowed", "doesn't know"].iter().any(|w| lower.contains(w)) {
            "This computer's Milagre can't import yet. Update it first.".to_string()
        } else {
            error.clone()
        };
        body = body.child(text(words).font(look.ui(TEXT_12)).color(t.red_ink).role("alert").w_full().wrap());
    }
    body = match (&open.result, &open.scan) {
        (Some(result), _) => body.child(result_view(look, open, result)),
        (None, None) if open.error.is_none() => {
            body.child(centered(look, "settings/import/loading", "Looking for T3 Code, Paseo and Orca…"))
        }
        (None, Some(_)) if found.is_empty() => body.child(centered(look, "settings/import/empty", IMPORT_NONE)),
        (None, Some(_)) => body.child(sources(look, st, open, &found)),
        (None, None) => body,
    };
    let buttons = if open.result.is_some() {
        vec![Button::new("settings/import/done", "Done").on_press(close).build(look)]
    } else {
        let nothing = open.selection.projects.is_empty() && open.selection.threads.is_empty();
        let busy = st.settings_loading(RUN);
        vec![
            Button::new("settings/import/cancel", "Cancel").variant(Variant::Ghost).disabled(busy).on_press(close).build(look),
            Button::new("settings/import/run", if busy { "Importing…".to_string() } else { import_label(&open.selection) })
                .disabled(busy || nothing || found.is_empty())
                .on_press(|s: &mut State, _: &mut Tx| s.worktrees_run_import())
                .build(look),
        ]
    };
    let spec = DialogSpec { key: "settings/import", title: IMPORT_TITLE, description: Some(&description), width: 620.0, bar: true };
    dialog(look, spec, body, buttons, close, layer);
}
