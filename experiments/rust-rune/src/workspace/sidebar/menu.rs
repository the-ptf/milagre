//! A Chat row's context menu (`ChatMenu` in `components/sidebar/ChatRow.tsx`): the entries are a pure function of
//! [`MenuContext`], so the order and the conditions are testable without a window; [`overlay`] draws them with
//! rune-kit's `Menu` at the pointer, which flips to stay inside the window and closes on Escape or a press outside.
//!
//! Groups, divided: Pin and Mark Done (Reopen when Done); Rename, Reload Chat, the Links and Detach; Copy and Open
//! in (a Chat in Git); Delete, which only a Done Chat offers.

use rune::El;
use rune_kit::{Kit, MenuEntry, MenuItem, context_menu};

use super::links::{Anchor, PickMode};
use super::state::OpenMenu;
use crate::app::State;
use crate::icons;

/// The menu's width.
pub const MENU_WIDTH: f32 = 240.0;

/// What the menu's conditions read, built from the row and the Links.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MenuContext {
    pub key: String,
    pub path: Option<String>,
    pub branch: Option<String>,
    pub pinned: bool,
    pub done: bool,
    pub has_parent: bool,
    /// A Chats home or a folder outside Git: no path, branch, Finder or editor.
    pub gitless: bool,
    /// On another computer: no Finder or editor.
    pub remote: bool,
    /// Its Worktree can take part in a Link.
    pub linkable: bool,
    /// A Link reaches its Worktree.
    pub linked: bool,
    /// A Link's Chat: Delete is offered before it is Done (`allowDeleteBeforeDone`).
    pub delete_early: bool,
    /// Asleep: "Snoozed until …", for Wake's hint.
    pub snoozed_until: Option<String>,
    /// What Snooze offers now: label, when it wakes, and the time to show.
    pub snooze: Vec<SnoozeOption>,
}

/// One Snooze choice in the menu.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SnoozeOption {
    pub id: String,
    pub label: String,
    pub until: i64,
    pub when: String,
}

/// What an item does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MenuAction {
    Pin,
    Unpin,
    Done,
    Reopen,
    Rename,
    Reload,
    LinkWith,
    RemoveLink,
    Detach,
    CopyPath,
    CopyBranch,
    Reveal,
    /// The `n`th editor found on this computer; Open in offers the first.
    Editor(usize),
    Delete,
    Wake,
    Snooze(i64),
}

impl MenuAction {
    /// The item's key: `menu/<id>`.
    pub fn id(self) -> String {
        let id = match self {
            MenuAction::Pin => "pin",
            MenuAction::Unpin => "unpin",
            MenuAction::Done => "done",
            MenuAction::Reopen => "reopen",
            MenuAction::Rename => "rename",
            MenuAction::Reload => "reload",
            MenuAction::LinkWith => "link-with",
            MenuAction::RemoveLink => "remove-link",
            MenuAction::Detach => "detach",
            MenuAction::CopyPath => "copy-path",
            MenuAction::CopyBranch => "copy-branch",
            MenuAction::Reveal => "reveal",
            MenuAction::Editor(at) => return format!("menu/editor-{at}"),
            MenuAction::Snooze(until) => return format!("menu/snooze-{until}"),
            MenuAction::Wake => "wake",
            MenuAction::Delete => "delete",
        };
        format!("menu/{id}")
    }
}

/// One menu line.
#[derive(Clone, Debug)]
pub enum Line {
    Item {
        action: MenuAction,
        label: String,
        icon: Option<&'static rune::Icon>,
        danger: bool,
        hint: Option<String>,
    },
    /// A submenu: its key, label, icon and lines.
    Sub {
        id: &'static str,
        label: &'static str,
        icon: &'static rune::Icon,
        lines: Vec<Line>,
    },
    Divider,
}

fn item(action: MenuAction, label: &str, icon: &'static rune::Icon) -> Line {
    Line::Item { action, label: label.to_owned(), icon: Some(icon), danger: false, hint: None }
}

fn bare(action: MenuAction, label: &str) -> Line {
    Line::Item { action, label: label.to_owned(), icon: None, danger: false, hint: None }
}

/// The file manager Open in names (`fileManager`).
pub const FILE_MANAGER: &str = "Finder";

/// The menu's lines for this Chat, in `ChatMenu`'s order. `editor` names the editor Open in offers.
pub fn lines(ctx: &MenuContext, editor: Option<&str>) -> Vec<Line> {
    use MenuAction as A;
    let mut groups: Vec<Vec<Line>> = Vec::new();
    groups.push(vec![if ctx.pinned { item(A::Unpin, "Unpin", &icons::PIN_OFF) } else { item(A::Pin, "Pin", &icons::PIN) }]);
    if ctx.done {
        groups[0].push(item(A::Reopen, "Reopen", &icons::UNDO_02));
    } else {
        if let Some(until) = &ctx.snoozed_until {
            let wake = item(A::Wake, "Wake", &icons::ALARM_CLOCK_OFF);
            groups[0].push(match wake {
                Line::Item { action, label, icon, danger, .. } => {
                    Line::Item { action, label, icon, danger, hint: Some(format!("Snoozed until {until}")) }
                }
                other => other,
            });
        }
        groups[0].push(item(A::Done, "Mark Done", &icons::TICK_02));
        if ctx.snoozed_until.is_none() && !ctx.snooze.is_empty() {
            let lines = ctx
                .snooze
                .iter()
                .map(|option| Line::Item {
                    action: A::Snooze(option.until),
                    label: option.label.clone(),
                    icon: None,
                    danger: false,
                    hint: Some(option.when.clone()),
                })
                .collect();
            groups[0].push(Line::Sub { id: "snooze", label: "Snooze", icon: &icons::ALARM_CLOCK, lines });
        }
    }
    let mut chat = Vec::new();
    if !ctx.done && ctx.snoozed_until.is_none() {
        chat.push(item(A::Rename, "Rename", &icons::PENCIL_EDIT_02));
    }
    chat.push(item(A::Reload, "Reload Chat", &icons::REFRESH_01));
    if ctx.linkable && ctx.path.is_some() {
        chat.push(item(A::LinkWith, "Link with…", &icons::LINK_04));
    }
    if ctx.linked {
        chat.push(item(A::RemoveLink, "Remove Link with…", &icons::UNLINK_04));
    }
    if ctx.has_parent {
        chat.push(item(A::Detach, "Detach from parent", &icons::UNLINK_04));
    }
    groups.push(chat);
    if !ctx.gitless {
        let mut folder = Vec::new();
        let mut copies = Vec::new();
        if ctx.path.is_some() {
            copies.push(bare(A::CopyPath, "Path"));
        }
        if ctx.branch.is_some() {
            copies.push(bare(A::CopyBranch, "Branch name"));
        }
        if !copies.is_empty() {
            folder.push(Line::Sub { id: "copy", label: "Copy", icon: &icons::COPY_01, lines: copies });
        }
        let local = !ctx.remote && ctx.path.is_some();
        let mut opens = Vec::new();
        if local {
            opens.push(bare(A::Reveal, FILE_MANAGER));
            if let Some(editor) = editor {
                opens.push(bare(A::Editor(0), editor));
            }
        }
        if !opens.is_empty() {
            folder.push(Line::Sub { id: "open-in", label: "Open in", icon: &icons::FOLDER_OPEN, lines: opens });
        }
        groups.push(folder);
    }
    if ctx.done || ctx.delete_early {
        groups.push(vec![Line::Item {
            action: A::Delete,
            label: "Delete".into(),
            icon: Some(&icons::DELETE_02),
            danger: true,
            hint: None,
        }]);
    }
    let mut out = Vec::new();
    for group in groups.into_iter().filter(|group| !group.is_empty()) {
        if !out.is_empty() {
            out.push(Line::Divider);
        }
        out.extend(group);
    }
    out
}

impl State {
    /// The menu context of a row.
    pub fn sidebar_menu_context(&self, key: &str) -> Option<MenuContext> {
        let row = self.sidebar.row(key)?;
        let linkable = self.sidebar_link_end(key).is_some();
        Some(MenuContext {
            key: key.to_owned(),
            path: row.path.clone(),
            branch: row.branch.clone(),
            pinned: self.sidebar.pin_of(key).is_some(),
            done: row.done(),
            has_parent: row.parent.is_some(),
            gitless: row.gitless,
            remote: row.remote,
            linkable,
            linked: linkable && !self.sidebar_linked_ends(key).is_empty(),
            snoozed_until: row.snoozed_until.map(|until| {
                crate::settings::snooze::with_clock_at(self, self.sidebar_clock(), |clock| crate::settings::snooze::time_of(until, clock))
            }),
            delete_early: key.rsplit_once('#').is_some_and(|(scope, _)| crate::logic::identity::scopes::is_link_scope_key(scope)),
            snooze: if row.done() { Vec::new() } else { self.sidebar_snooze_options() },
        })
    }

    pub fn sidebar_open_menu(&mut self, key: &str, at: rune::PointerPress) {
        self.sidebar.drag = None;
        self.sidebar.links_open = None;
        self.sidebar.menu = Some(OpenMenu { key: key.to_owned(), at, submenu: None });
    }

    pub fn sidebar_close_menu(&mut self) {
        self.sidebar.menu = None;
    }

    /// Runs a menu item on the menu's Chat.
    pub fn sidebar_menu_action(&mut self, action: MenuAction, tx: &mut rune::Tx) {
        let Some(open) = self.sidebar.menu.clone() else { return };
        let key = open.key.as_str();
        match action {
            MenuAction::Pin => self.sidebar_pin(key),
            MenuAction::Unpin => self.sidebar_pin_at(key, None),
            MenuAction::Done => self.sidebar_row_done(key),
            MenuAction::Reopen => self.sidebar_reopen(key),
            MenuAction::Rename => self.sidebar_rename(key, tx),
            MenuAction::Reload => self.sidebar_reload(key),
            MenuAction::LinkWith => self.sidebar_pick_link_at(key, PickMode::Link, Anchor { left: open.at.x, top: open.at.y }),
            MenuAction::RemoveLink => self.sidebar_pick_link_at(key, PickMode::Remove, Anchor { left: open.at.x, top: open.at.y }),
            MenuAction::Detach => self.sidebar_detach(key),
            MenuAction::CopyPath => self.sidebar_copy(key, false, tx),
            MenuAction::CopyBranch => self.sidebar_copy(key, true, tx),
            MenuAction::Reveal => self.sidebar_reveal(key, tx),
            MenuAction::Editor(at) => self.sidebar_open_in_editor(key, at),
            MenuAction::Delete => self.sidebar_delete(key),
            MenuAction::Wake => self.sidebar_wake(key),
            MenuAction::Snooze(until) => self.sidebar_snooze(key, until),
        }
        self.sidebar.menu = None;
    }
}

fn entries(lines: Vec<Line>, submenu: Option<&'static str>) -> Vec<MenuEntry> {
    lines
        .into_iter()
        .map(|line| match line {
            Line::Divider => MenuEntry::Separator,
            Line::Item { action, label, icon, danger, hint } => {
                let mut item = MenuItem::new(label).key(action.id()).danger(danger);
                if let Some(hint) = hint {
                    item = item.shortcut(hint);
                }
                if let Some(icon) = icon {
                    item = item.icon(icon);
                }
                MenuEntry::item(item.on_select_tx(move |s: &mut State, tx| s.sidebar_menu_action(action, tx)))
            }
            Line::Sub { id, label, icon, lines } => MenuEntry::item(
                MenuItem::new(label).key(format!("menu/{id}")).icon(icon).submenu(entries(lines, None), submenu == Some(id)).on_submenu(
                    move |s: &mut State, open| {
                        if let Some(menu) = s.sidebar.menu.as_mut() {
                            menu.submenu = if open { Some(id) } else { menu.submenu.filter(|at| *at != id) };
                        }
                    },
                ),
            ),
        })
        .collect()
}

/// The open context menu, pushed onto the window's overlay layer.
pub fn overlay(s: &State, kit: &Kit, layer: &mut Vec<El>) {
    let Some(open) = &s.sidebar.menu else { return };
    let Some(ctx) = s.sidebar_menu_context(&open.key) else { return };
    let editor = s.sidebar.editors.first().map(|editor| editor.name);
    let mut menu = context_menu("sidebar/menu", rune::el().key("sidebar/menu-anchor").size(0.0, 0.0), Some(open.at))
        .label(format!("Actions for {}", s.sidebar.row(&open.key).map(|row| row.title.as_str()).unwrap_or_default()))
        .min_width(MENU_WIDTH)
        .on_close(|s: &mut State| s.sidebar_close_menu());
    for entry in entries(lines(&ctx, editor), open.submenu) {
        menu = match entry {
            MenuEntry::Separator => menu.separator(),
            MenuEntry::Item(item) => menu.item(*item),
            MenuEntry::Label(label) => menu.group_label(label),
        };
    }
    let anchor = menu.build(kit, layer);
    layer.push(anchor);
}
