//! The issue pickers the palette opens: Start from a GitHub issue (`GithubIssuePicker.tsx`, over the new Chat tray:
//! a pick sends `Work on GitHub issue …` as its first message) and Link a Linear issue (`LinkIssueDialog.tsx`: a pick
//! links the Chat's Worktree to the issue, renaming its branch the first time). Both list what the Project's
//! computer answers for the typed query (asked 250 ms after the last keystroke, at once when it is cleared), re-read
//! on Refresh, and close on Escape or a press outside. The Linear one shows a tab per workspace when the host reads
//! more than one, and remembers them and the chosen one as main does in `localStorage`. Unlink runs at once from the
//! palette.

use rune::{El, TextEdit, Tx, col, row, text, text_input};

use crate::app::State;
use crate::data::{GithubIssueStart, ScopeKey};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide};
use crate::ui::choice::{Tab, tabs};
use crate::ui::overlay::Layer;
use crate::workspace::chat::composer::SendAction;
use crate::workspace::panel::changes::kit::spinner_ring;

pub const ISSUES: &str = "issues";
pub const SEARCH: &str = "issues/search";
const WIDTH: f32 = 420.0;
const LIST_MAX_HEIGHT: f32 = 256.0;
pub const GITHUB_TITLE: &str = "Start from a GitHub issue";
const GITHUB_PLACEHOLDER: &str = "Search issues or paste a link";
const LINEAR_TITLE: &str = "Link a Linear issue";
const UPDATE_GITHUB: &str = "Update Milagre on this Project's computer to start Chats from GitHub issues.";
/// How long the picker waits after a keystroke before it asks (`text ? 250 : 0`).
pub const DEBOUNCE: f64 = 0.25;
const TIMER: &str = "issues/query";
pub const WORKSPACES: &str = "issues/workspaces";
const TABS_KEY: &str = "milagre.linear.workspaces";
const CHOSEN_KEY: &str = "milagre.linear.workspace";

/// Where a pick goes: a new Chat's first message, or a Chat's Worktree.
#[derive(Clone, Debug, PartialEq)]
pub enum IssueTarget {
    Github { computer: String, project: String },
    Linear { computer: String, project: String, worktree: u64 },
}

/// A Linear workspace tab: its id and name.
pub type WorkspaceTab = (String, String);

/// A GitHub issue's repository, number, title and URL.
#[derive(Clone, Debug, PartialEq)]
pub struct GithubPick {
    pub repo: String,
    pub number: u64,
    pub title: String,
    pub url: String,
}

impl GithubPick {
    /// `githubIssueKey`: `owner/repo#n`.
    pub fn key(&self) -> String {
        format!("{}#{}", self.repo, self.number)
    }
}

/// One issue as the picker shows it.
#[derive(Clone, Debug, PartialEq)]
pub struct Issue {
    pub label: String,
    pub description: String,
    pub github: Option<GithubPick>,
    /// Linear: the key and workspace.
    pub linear: Option<(String, Option<String>)>,
}

/// The listed issues, the repository they come from and why none came.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct IssueList {
    pub issues: Vec<Issue>,
    pub repo: Option<String>,
    pub error: Option<String>,
}

/// A picker while it is open.
#[derive(Debug)]
pub struct IssuePicker {
    pub target: IssueTarget,
    pub query: TextEdit,
    /// The query last asked for.
    pub asked: Option<String>,
    pub list: Option<IssueList>,
    pub refreshing: bool,
    /// The query the debounce timer will ask for.
    pub waiting: Option<String>,
    /// Linear: the workspaces the host last named (id, name), the one asked for and the one listed.
    pub tabs: Vec<WorkspaceTab>,
    pub workspace: Option<String>,
    pub listed: Option<String>,
}

impl IssuePicker {
    fn new(target: IssueTarget) -> IssuePicker {
        let mut query = TextEdit::default();
        query.focused = true;
        let (tabs, workspace) = if matches!(target, IssueTarget::Linear { .. }) { load_linear() } else { (Vec::new(), None) };
        IssuePicker { target, query, asked: None, list: None, refreshing: false, waiting: None, tabs, listed: workspace.clone(), workspace }
    }

    fn blank() -> IssuePicker {
        IssuePicker::new(IssueTarget::Github { computer: String::new(), project: String::new() })
    }

    fn github(&self) -> bool {
        matches!(self.target, IssueTarget::Github { .. })
    }
}

fn github_state(issue: &serde_json::Value) -> &'static str {
    match (issue["state"].as_str(), issue["closedAs"].as_str()) {
        (Some("closed"), Some("not_planned")) => "Closed as not planned",
        (Some("closed"), _) => "Closed",
        _ => "Open",
    }
}

/// `github:issues`' answer as the picker lists it.
pub fn github_list(answer: &serde_json::Value) -> IssueList {
    if let Some(error) = answer["error"].as_str() {
        return IssueList { error: Some(error.to_owned()), ..IssueList::default() };
    }
    let repo = answer["repo"].as_str().map(str::to_owned);
    let issues = answer["issues"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|issue| {
            let number = issue["number"].as_u64()?;
            let from = issue["repo"].as_str().unwrap_or_default();
            let title = issue["title"].as_str().unwrap_or_default();
            let key = format!("{from}#{number}");
            let shown = if Some(from) == repo.as_deref() { format!("#{number}") } else { key.clone() };
            let labels = issue["labels"].as_array().into_iter().flatten().filter_map(|label| label.as_str());
            let description = std::iter::once(github_state(issue)).chain(labels).collect::<Vec<_>>().join(" · ");
            let url = issue["url"].as_str().unwrap_or_default().to_owned();
            let pick = GithubPick { repo: from.to_owned(), number, title: title.to_owned(), url };
            Some(Issue { label: format!("{shown} {title}"), description, github: Some(pick), linear: None })
        })
        .collect();
    IssueList { issues, repo, error: None }
}

/// `linear:issues`' answer as the picker lists it.
pub fn linear_list(answer: &serde_json::Value) -> IssueList {
    if let Some(error) = answer["error"].as_str() {
        return IssueList { error: Some(error.to_owned()), ..IssueList::default() };
    }
    let issues = answer["issues"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|issue| {
            let key = issue["key"].as_str()?.to_owned();
            let title = issue["title"].as_str().unwrap_or_default();
            let state = issue["state"]["name"].as_str().unwrap_or_default().to_owned();
            let workspace = issue["workspace"].as_str().map(str::to_owned);
            Some(Issue { label: format!("{key} {title}"), description: state, github: None, linear: Some((key, workspace)) })
        })
        .collect();
    IssueList { issues, repo: None, error: None }
}

/// The workspaces `linear:issues` named (id, name) and the one it listed; `None` when it named none.
pub fn linear_workspaces(answer: &serde_json::Value) -> Option<(Vec<WorkspaceTab>, Option<String>)> {
    let named = answer["workspaces"].as_array()?;
    let tabs = named.iter().filter_map(|tab| Some((tab["id"].as_str()?.to_owned(), tab["name"].as_str()?.to_owned()))).collect();
    Some((tabs, answer["workspace"].as_str().map(str::to_owned)))
}

fn linear_file() -> Option<std::path::PathBuf> {
    if cfg!(test) {
        return None;
    }
    crate::platform::state_dir().map(|dir| dir.join("linear.json"))
}

fn linear_saved() -> serde_json::Map<String, serde_json::Value> {
    linear_file().and_then(|file| std::fs::read_to_string(file).ok()).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

/// The workspace tabs and the chosen workspace a Linear picker opens with (`readTabs`, `milagre.linear.workspace`).
fn load_linear() -> (Vec<WorkspaceTab>, Option<String>) {
    let saved = linear_saved();
    let tabs = saved
        .get(TABS_KEY)
        .and_then(|value| value.as_str())
        .and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok())
        .map(|value| linear_workspaces(&serde_json::json!({ "workspaces": value })).map(|(tabs, _)| tabs).unwrap_or_default())
        .unwrap_or_default();
    (tabs, saved.get(CHOSEN_KEY).and_then(|value| value.as_str()).map(str::to_owned))
}

fn save_linear(key: &str, value: String) {
    let Some(file) = linear_file() else { return };
    let mut saved = linear_saved();
    saved.insert(key.to_owned(), value.into());
    if let Err(error) = crate::platform::write_json(&file, &serde_json::Value::Object(saved)) {
        eprintln!("linear workspaces: {error}");
    }
}

/// The first message a GitHub issue starts a Chat with (`githubIssueFirstMessage`).
pub fn github_first_message(key: &str, title: &str, url: &str, typed: &str) -> String {
    let typed = typed.trim();
    let tail = if typed.is_empty() { String::new() } else { format!("\n\n{typed}") };
    format!("Work on GitHub issue {key}: {title}\n\n{url}{tail}")
}

fn chat_target(s: &State, key: &str) -> Option<(String, String, u64)> {
    let (scope, _) = key.rsplit_once('#')?;
    let computer = ScopeKey(scope.into()).computer().to_owned();
    let path = scope.split_once('|').map_or(scope, |(_, path)| path).to_owned();
    let worktree = s.sidebar.data.chat(key)?.worktree_id;
    Some((computer, path, worktree))
}

impl State {
    /// Start from a GitHub issue: the new Chat tray, with the picker over it for the tray's Project.
    pub fn dialogs_github_issues(&mut self, tx: &mut Tx) {
        self.dialogs_show_github_issues();
        tx.focus(SEARCH, true);
    }

    /// The tray and its picker, without moving focus.
    pub fn dialogs_show_github_issues(&mut self) {
        self.composer_open_new_chat();
        let Some(project) = self.composer.new_chat.as_ref().and_then(|tray| tray.chosen()) else { return };
        let target = IssueTarget::Github { computer: project.computer.to_string(), project: project.path.to_string() };
        self.dialogs.issues = Some(IssuePicker::new(target));
    }

    /// Link Linear issue…: the picker for Chat `key`'s Worktree.
    pub fn dialogs_link_issue(&mut self, key: &str, tx: &mut Tx) {
        self.dialogs_show_link_issue(key);
        tx.focus(SEARCH, true);
    }

    /// The Linear picker without moving focus.
    pub fn dialogs_show_link_issue(&mut self, key: &str) {
        let Some((computer, project, worktree)) = chat_target(self, key) else { return };
        self.dialogs.issues = Some(IssuePicker::new(IssueTarget::Linear { computer, project, worktree }));
    }

    /// Unlink: Chat `key`'s Worktree from its issue, a notice when the host refuses.
    pub fn dialogs_unlink_issue(&mut self, key: &str) {
        let Some((computer, project, worktree)) = chat_target(self, key) else { return };
        let args = serde_json::json!([{ "projectPath": project, "worktreeId": worktree }]);
        self.settings_request("dialogs/unlink-issue", &computer, "worktree:unlink-issue", args, |s, answer| {
            let words = match answer {
                Ok(_) => {
                    s.sidebar.refresh();
                    return;
                }
                Err(error) => format!("Could not unlink issue: {error}"),
            };
            s.settings_effect(move |s, tx| s.notify(words, tx));
        });
    }

    /// Reads the open picker's issues for its query; `fresh` skips the host's cache.
    pub fn dialogs_issues_read(&mut self, fresh: bool) {
        self.timers.cancel(TIMER);
        let Some(picker) = self.dialogs.issues.as_mut() else { return };
        let query = picker.query.text.trim().to_owned();
        picker.asked = Some(query.clone());
        picker.waiting = None;
        picker.refreshing = fresh;
        let mut request = serde_json::json!({ "fresh": fresh });
        if !query.is_empty() {
            request["query"] = query.into();
        }
        let (computer, method) = match &picker.target {
            IssueTarget::Github { computer, project } => {
                request["projectPath"] = project.as_str().into();
                (computer.clone(), "github:issues")
            }
            IssueTarget::Linear { computer, .. } => {
                if let Some(workspace) = &picker.workspace {
                    request["workspace"] = workspace.as_str().into();
                }
                (computer.clone(), "linear:issues")
            }
        };
        let github = picker.github();
        self.settings_request("dialogs/issues", &computer, method, serde_json::json!([request]), move |s, answer| {
            let Some(picker) = s.dialogs.issues.as_mut() else { return };
            picker.refreshing = false;
            if let Some((tabs, listed)) = answer.as_ref().ok().filter(|_| !github).and_then(linear_workspaces) {
                if tabs != picker.tabs {
                    save_linear(
                        TABS_KEY,
                        serde_json::json!(tabs.iter().map(|(id, name)| serde_json::json!({ "id": id, "name": name })).collect::<Vec<_>>())
                            .to_string(),
                    );
                    picker.tabs = tabs;
                }
                if listed.is_some() {
                    picker.listed = listed;
                }
            }
            picker.list = Some(match answer {
                Ok(answer) if github => github_list(&answer),
                Ok(answer) => linear_list(&answer),
                Err(error) if github => IssueList { error: Some(github_failure(&error.to_string())), ..IssueList::default() },
                Err(error) => IssueList { error: Some(error.to_string()), ..IssueList::default() },
            });
        });
    }

    /// Lists Linear workspace `id`'s issues (`choose`): the list empties until they come.
    pub fn dialogs_issues_workspace(&mut self, id: &str) {
        let Some(picker) = self.dialogs.issues.as_mut() else { return };
        if picker.listed.as_deref() == Some(id) {
            return;
        }
        save_linear(CHOSEN_KEY, id.to_owned());
        picker.workspace = Some(id.to_owned());
        picker.listed = Some(id.to_owned());
        picker.list = None;
        self.dialogs_issues_read(false);
    }

    /// Picks issue `i`: a GitHub issue starts the tray's Chat in a new Worktree named after it, with the typed draft
    /// as its note (`githubIssue`); a Linear one links the Worktree.
    pub fn dialogs_issue_pick(&mut self, i: usize) {
        let Some(picker) = self.dialogs.issues.take() else { return };
        let Some(issue) = picker.list.and_then(|list| list.issues.into_iter().nth(i)) else { return };
        match (picker.target, issue.github, issue.linear) {
            (IssueTarget::Github { .. }, Some(pick), _) => {
                let typed = self.composer.prompt();
                let Some(tray) = self.composer.new_chat.as_mut() else { return };
                let note = Some(typed.trim()).filter(|note| !note.is_empty()).map(Into::into);
                tray.issue = Some(GithubIssueStart { repo: pick.repo.as_str().into(), number: pick.number, note });
                let message = github_first_message(&pick.key(), &pick.title, &pick.url, &typed);
                self.composer.edit = TextEdit::new(message);
                self.composer_send(SendAction::Send);
            }
            (IssueTarget::Linear { computer, project, worktree }, _, Some((key, workspace))) => {
                let mut target = serde_json::json!({ "projectPath": project, "worktreeId": worktree, "key": key });
                if let Some(workspace) = workspace {
                    target["workspace"] = workspace.into();
                }
                self.settings_request(
                    "dialogs/link-issue",
                    &computer,
                    "worktree:link-issue",
                    serde_json::json!([target]),
                    move |s, answer| {
                        let words = match answer {
                            Ok(result) if result["mode"] == "renamed" => {
                                format!("Branch renamed to {}.", result["branch"].as_str().unwrap_or_default())
                            }
                            Ok(_) => format!("Issue linked. Add \"Fixes {key}\" to the PR description so Linear tracks it."),
                            Err(error) => format!("Could not link issue: {error}"),
                        };
                        s.sidebar.refresh();
                        s.settings_effect(move |s, tx| s.notify(words, tx));
                    },
                );
            }
            _ => {}
        }
    }
}

fn github_failure(message: &str) -> String {
    let text = message.trim();
    let lower = text.to_lowercase();
    if text.is_empty() || lower.contains("unknown command") || lower.contains("not available from mobile") {
        UPDATE_GITHUB.into()
    } else {
        text.into()
    }
}

/// Asks for the open picker's issues when its query changed: at once when it is empty, else [`DEBOUNCE`] after the
/// last keystroke. Whether it asked.
pub fn poll(s: &mut State) -> bool {
    let Some(picker) = s.dialogs.issues.as_mut() else {
        if s.timers.pending(TIMER) {
            s.timers.cancel(TIMER);
        }
        return false;
    };
    let query = picker.query.text.trim();
    if picker.asked.as_deref() == Some(query) {
        if picker.waiting.take().is_some() {
            s.timers.cancel(TIMER);
        }
        return false;
    }
    if query.is_empty() {
        s.dialogs_issues_read(false);
        return true;
    }
    if picker.waiting.as_deref() != Some(query) {
        picker.waiting = Some(query.to_owned());
        s.timers.after(TIMER, DEBOUNCE, |s| s.dialogs_issues_read(false));
    }
    false
}

fn issue_row(look: Look, i: usize, issue: &Issue, github: bool) -> El {
    let t = look.t;
    let icon = if github { &icons::GITHUB } else { &icons::LOGO_LINEAR_MONO };
    row()
        .key(format!("{ISSUES}/{i}"))
        .role("option")
        .label(issue.label.clone())
        .w_full()
        .px(8.0)
        .py(6.0)
        .gap(8.0)
        .radius(RADIUS_INLINE)
        .focusable(true)
        .hover_fill(t.hover2)
        .on_press(move |s: &mut State| s.dialogs_issue_pick(i))
        .child(col().pt(2.0).child(rune::icon(icon, 14.0).color(t.ink2)))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(text(issue.label.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).w_full().wrap())
                .child(text(issue.description.clone()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).truncate().min_w(0.0)),
        )
}

fn skeleton(look: Look) -> El {
    let t = look.t;
    let bar = |w: f32| rune::el().w(w).h(12.0).radius(4.0).fill(t.field);
    col()
        .key("issues/loading")
        .role("status")
        .label("Loading issues")
        .w_full()
        .gap(8.0)
        .padding(8.0)
        .children((0..4).map(|_| col().gap(6.0).child(bar(340.0)).child(bar(180.0))).collect::<Vec<_>>())
}

fn search(look: Look, picker: &IssuePicker) -> El {
    let t = look.t;
    let placeholder = if picker.github() { GITHUB_PLACEHOLDER } else { "Search issues" };
    let input = text_input(&picker.query, look.ui(weight(TEXT_13, REGULAR)))
        .key(SEARCH)
        .label("Search")
        .single_line()
        .autofocus()
        .color(t.ink)
        .placeholder(placeholder, t.ink3)
        .grow(1.0)
        .on_edit(|s: &mut State| &mut s.dialogs.issues.get_or_insert_with(IssuePicker::blank).query)
        .on_key_preview(|s: &mut State, ev, _| {
            if ev.key == rune::Key::Enter
                && s.dialogs.issues.as_ref().and_then(|p| p.list.as_ref()).is_some_and(|list| !list.issues.is_empty())
            {
                s.dialogs_issue_pick(0);
                return true;
            }
            false
        });
    row().h(32.0).mt(4.0).pl(7.0).gap(8.0).items_center().child(icons::glyph(&icons::SEARCH_01, IconSize::S14, t.ink3)).child(input)
}

fn workspace_tabs(look: Look, picker: &IssuePicker) -> Option<El> {
    if picker.tabs.len() < 2 {
        return None;
    }
    let keys: Vec<String> = (0..picker.tabs.len()).map(|i| format!("{WORKSPACES}/{i}")).collect();
    let items: Vec<Tab> = picker.tabs.iter().zip(&keys).map(|((_, name), key)| Tab { key, label: name, icon: None }).collect();
    let selected = picker.listed.as_ref().and_then(|id| picker.tabs.iter().position(|(tab, _)| tab == id)).unwrap_or(0);
    let ids: Vec<String> = picker.tabs.iter().map(|(id, _)| id.clone()).collect();
    let strip = tabs(look, WORKSPACES, "Linear workspaces", &items, selected, move |s: &mut State, i, _| {
        if let Some(id) = ids.get(i) {
            s.dialogs_issues_workspace(id);
        }
    });
    Some(row().px(6.0).pb(6.0).child(strip))
}

/// The open picker, for the window's overlay layer.
pub fn overlay(s: &State, look: Look, layer: &mut Layer) {
    let Some(picker) = &s.dialogs.issues else { return };
    let t = look.t;
    let github = picker.github();
    let title = if github { GITHUB_TITLE } else { LINEAR_TITLE };
    let refresh = IconButton::new("issues/refresh", &icons::REFRESH, "Refresh issues")
        .size(IconSide::S24)
        .on_press(|s: &mut State, _: &mut Tx| s.dialogs_issues_read(true))
        .build(look);
    let refresh = if picker.refreshing { row().size(24.0, 24.0).center().child(spinner_ring(look, 12.0, t.ink3)) } else { refresh };
    let heading = row()
        .w_full()
        .px(8.0)
        .pt(4.0)
        .pb(8.0)
        .gap(8.0)
        .center_y()
        .child(text(title).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).grow(1.0))
        .child(refresh);
    let mut list =
        col().key("issues/list").role("listbox").label(title).w_full().max_h(LIST_MAX_HEIGHT).gap(1.0).scroll(rune::ScrollSpec::default());
    match &picker.list {
        None => list = list.child(skeleton(look)),
        Some(found) if found.issues.is_empty() => {
            let none = if github { "No open issues found." } else { "No issues found." };
            let words = found.error.clone().unwrap_or_else(|| none.into());
            list = list.child(
                text(words)
                    .key("issues/empty")
                    .font(look.ui(weight(TEXT_12, REGULAR)))
                    .color(t.ink3)
                    .px(8.0)
                    .py(20.0)
                    .w_full()
                    .align(rune::Align::Center)
                    .wrap(),
            );
        }
        Some(found) => {
            for (i, issue) in found.issues.iter().enumerate() {
                list = list.child(issue_row(look, i, issue, github));
            }
        }
    }
    let repo = picker.list.as_ref().and_then(|list| list.repo.clone()).filter(|_| github);
    let mut panel = col()
        .key(ISSUES)
        .role("dialog")
        .label(title)
        .w(WIDTH.min(s.window()[0] - 32.0))
        .padding(6.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .child(heading);
    if github {
        panel =
            panel.children(repo.map(|repo| {
                text(repo).key("issues/repo").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).px(8.0).pb(4.0).truncate()
            }));
    } else {
        panel = panel.children(workspace_tabs(look, picker));
    }
    panel = panel.child(list).child(search(look, picker));
    let panel = with_shadows(panel, shadow_raised(t)).modal_tx(true, |s: &mut State, _: &mut Tx| s.dialogs.issues = None);
    layer.push(col().absolute(0.0, 0.0).w_full().h_full().items_center().pt(64.0).child(panel));
}
