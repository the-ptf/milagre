//! A Project heading in a grouped list (`ScopeHeader.tsx`): the Project's avatar, which turns into the fold
//! chevron on hover, its name (ink and medium while it holds the open Chat), an orange dot while a Chat in another
//! copy waits for an answer, and on hover the More menu and New chat. More offers Reveal in Finder (a copy on this
//! computer), Copy path, Copy name and Remove Project, which asks first (`RemoveProjectDialog.tsx`). The Chats
//! heading has no menu, and its New chat starts a Chat without a Project.

use rune::{El, Tx, el, row, text};
use rune_kit::{Button, ButtonVariant, Dialog, Kit, Menu, MenuItem, Placement};

use super::list::GroupHead;
use crate::app::State;
use crate::data::HostWrite;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_13, weight};
use crate::ui::motion::Press;

/// The heading (`mx-2 h-8`), the toggle's left padding (`pl-2`) and its gap (`gap-1.5`).
pub const SCOPE_ROW: f32 = 32.0;
pub const SCOPE_INSET: f32 = 8.0;
pub const SCOPE_PAD: f32 = 8.0;
pub const SCOPE_GAP: f32 = 6.0;
/// The avatar and the chevron in its place (`size-5`, the chevron 14).
pub const SCOPE_ICON: f32 = 20.0;
/// More and New chat (`IconButton size={24}`, glyph 14), `right-1 gap-0.5`.
pub const SCOPE_BUTTON: f32 = 24.0;
pub const SCOPE_BUTTONS_RIGHT: f32 = 4.0;
pub const SCOPE_BUTTONS_GAP: f32 = 2.0;
/// The attention dot (`size-2 right-3`), and how far it moves left on hover: past both buttons, or New chat only.
pub const ATTENTION_DOT: f32 = 8.0;
pub const ATTENTION_RIGHT: f32 = 12.0;
pub const ATTENTION_SHIFT_MENU: f32 = 52.0;
pub const ATTENTION_SHIFT: f32 = 26.0;
/// The toggle's right padding while the dot shows (`pr-6`).
pub const ATTENTION_ROOM: f32 = 24.0;
/// The More menu (`Popover width={224}`, 6 points under its button).
pub const SCOPE_MENU: &str = "sidebar/scope-menu";
pub const SCOPE_MENU_WIDTH: f32 = 224.0;
pub const SCOPE_MENU_GAP: f32 = 6.0;
/// The Remove Project dialog.
pub const REMOVE_DIALOG: &str = "sidebar/remove-project";
pub const REMOVE_WIDTH: f32 = 440.0;
pub const REMOVE_COPY: &str = "This removes the Project from the list on your computer and paired phones. Files, Worktrees and saved Chats stay on disk. Add the Project again to bring it back. Running Chats keep running.";
/// Reveal's name on a Mac (`projectMenuActions`).
pub const REVEAL: &str = "Reveal in Finder";

/// A Project the Remove dialog asks about.
#[derive(Clone, Debug, PartialEq)]
pub struct Removing {
    pub scope: String,
    pub name: String,
}

impl State {
    /// The heading whose id this is.
    pub fn sidebar_group(&self, id: &str) -> Option<&GroupHead> {
        self.sidebar.lists.entries.iter().find_map(|entry| entry.group().filter(|group| group.id == id))
    }

    /// Whether the heading holds the open Chat.
    pub fn sidebar_group_current(&self, group: &GroupHead) -> bool {
        let open = self.open.as_deref().and_then(|key| key.rsplit_once('#')).map(|(scope, _)| scope);
        open.is_some_and(|open| group.copies.iter().any(|(scope, _)| scope == open))
    }

    /// Whether a Chat in a copy other than the open Chat's waits for an answer.
    pub fn sidebar_group_attention(&self, group: &GroupHead) -> bool {
        let open = self.open.as_deref().and_then(|key| key.rsplit_once('#')).map(|(scope, _)| scope);
        group.copies.iter().any(|(scope, asking)| *asking && Some(scope.as_str()) != open)
    }

    pub fn sidebar_toggle_scope_menu(&mut self, id: &str) {
        self.sidebar.menu = None;
        self.sidebar.scope_menu = if self.sidebar.scope_menu.as_deref() == Some(id) { None } else { Some(id.to_owned()) };
    }

    pub fn sidebar_close_scope_menu(&mut self) {
        self.sidebar.scope_menu = None;
    }

    /// New chat on a heading: in the open Chat's Project, in this Project, or without one under Chats.
    pub fn sidebar_scope_new_chat(&mut self, id: &str) {
        let Some(group) = self.sidebar_group(id) else { return };
        let write = if group.home {
            HostWrite::NewChatIn { scope: None }
        } else if self.sidebar_group_current(group) {
            HostWrite::NewChat
        } else {
            HostWrite::NewChatIn { scope: Some(group.scope.clone()) }
        };
        self.sidebar_send(write);
    }

    fn sidebar_scope_action(&mut self, id: &str, tx: &mut Tx, act: ScopeAction) {
        self.sidebar.scope_menu = None;
        let Some(group) = self.sidebar_group(id).cloned() else { return };
        match act {
            ScopeAction::Reveal => {
                if let Err(error) = tx.reveal_path(&group.path) {
                    self.sidebar.error = Some(error.to_string());
                }
            }
            ScopeAction::CopyPath => crate::platform::clipboard::copy_rich_text(tx, &group.path, None),
            ScopeAction::CopyName => crate::platform::clipboard::copy_rich_text(tx, &group.label, None),
            ScopeAction::Designs => self.designs_page_for_scope(&group.scope),
            ScopeAction::Remove => self.sidebar.removing = Some(Removing { scope: group.scope, name: group.label }),
        }
    }

    pub fn sidebar_cancel_remove(&mut self) {
        self.sidebar.removing = None;
    }

    /// Remove Project in the dialog: the host forgets the Project; its files stay.
    pub fn sidebar_confirm_remove(&mut self) {
        let Some(removing) = self.sidebar.removing.take() else { return };
        self.sidebar_send(HostWrite::RemoveProject { scope: removing.scope });
    }
}

#[derive(Clone, Copy)]
enum ScopeAction {
    Reveal,
    CopyPath,
    CopyName,
    Designs,
    Remove,
}

fn avatar(look: Look, group: &GroupHead) -> El {
    let t = look.t;
    let inner = if group.home {
        icons::glyph(&icons::BUBBLE_CHAT, IconSize::S12, t.on_ink)
    } else {
        let letter = group.initial.trim().chars().next().map(|c| c.to_uppercase().to_string()).unwrap_or_else(|| "P".into());
        text(letter).font(look.ui(weight(TEXT_10.lh(SCOPE_ICON), SEMIBOLD))).color(t.on_ink)
    };
    el().size(SCOPE_ICON, SCOPE_ICON).radius(RADIUS_CHIP).fill(t.ink).center().child(inner)
}

fn button(look: Look, key: String, icon: &'static rune::Icon, label: String, tip: &str, expanded: Option<bool>) -> El {
    let t = look.t;
    let open = expanded == Some(true);
    let mut out = row()
        .key(key)
        .size(SCOPE_BUTTON, SCOPE_BUTTON)
        .center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .hover_alone()
        .role("button")
        .label(label)
        .help(tip)
        .child(rune::icon(icon, 14.0).color(if open { t.ink } else { t.ink3 }).hover(t.ink));
    if let Some(expanded) = expanded {
        out = out.expanded(expanded).has_popup(rune::HasPopup::Menu);
    }
    if open { out.fill(t.hover2) } else { out.group_opacity(0.0, 1.0) }
}

/// A Project heading.
pub fn head(s: &State, look: Look, group: &GroupHead) -> El {
    let t = look.t;
    let current = s.sidebar_group_current(group);
    let attention = s.sidebar_group_attention(group);
    let has_menu = !group.home;
    let open = !group.folded;
    let menu_open = s.sidebar.scope_menu.as_deref() == Some(group.id.as_str());
    let toggle_id = group.id.clone();
    let chevron = if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 };
    let icon = el().size(SCOPE_ICON, SCOPE_ICON).child(avatar(look, group).group_opacity(1.0, 0.0)).child(
        row()
            .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
            .center()
            .group_opacity(0.0, 1.0)
            .child(rune::icon(chevron, 14.0).color(t.ink3)),
    );
    let name = text(group.label.clone())
        .key("sidebar/scope-name")
        .font(look.sidebar(weight(TEXT_13, if current { MEDIUM } else { REGULAR })))
        .color(if current { t.ink } else { t.ink2 })
        .truncate()
        .grow(1.0)
        .shrink()
        .min_w(0.0);
    let toggle = row()
        .key(format!("sidebar/scope-toggle/{}", group.id))
        .h(SCOPE_ROW)
        .grow(1.0)
        .min_w(0.0)
        .pl(SCOPE_PAD)
        .pr(if attention { ATTENTION_ROOM } else { SCOPE_PAD })
        .gap(SCOPE_GAP)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .press_now(t.hover2)
        .role("button")
        .label(format!("{} {}", if open { "Collapse" } else { "Expand" }, group.label))
        .expanded(open)
        .on_press(move |s: &mut State| s.sidebar_toggle_group(&toggle_id))
        .child(icon)
        .child(name);
    let mut heading = row()
        .key(format!("sidebar/group/{}", group.id))
        .h(SCOPE_ROW)
        .mx(SCOPE_INSET)
        .items_center()
        .hover_group_pointer()
        .opacity(if group.offline { 0.6 } else { 1.0 })
        .child(toggle);
    if attention {
        let shift = if has_menu { ATTENTION_SHIFT_MENU } else { ATTENTION_SHIFT };
        let dot = |right: f32, rest: f32, hovered: f32| {
            el().pin(None, Some((SCOPE_ROW - ATTENTION_DOT) / 2.0), Some(right), None)
                .size(ATTENTION_DOT, ATTENTION_DOT)
                .radius(ATTENTION_DOT / 2.0)
                .fill(t.orange)
                .group_opacity(rest, hovered)
        };
        heading = heading
            .child(
                dot(ATTENTION_RIGHT, 1.0, 0.0)
                    .key("sidebar/scope-attention")
                    .role("img")
                    .label("Needs attention")
                    .help("A chat here waits for you"),
            )
            .child(dot(ATTENTION_RIGHT + shift, 0.0, 1.0));
    }
    let mut buttons =
        row().pin(None, Some((SCOPE_ROW - SCOPE_BUTTON) / 2.0), Some(SCOPE_BUTTONS_RIGHT), None).gap(SCOPE_BUTTONS_GAP).items_center();
    if has_menu {
        let id = group.id.clone();
        let more = button(
            look,
            format!("sidebar/scope-more/{}", group.id),
            &icons::MORE_VERTICAL,
            format!("{} actions", group.label),
            "More",
            Some(menu_open),
        )
        .on_press(move |s: &mut State| s.sidebar_toggle_scope_menu(&id));
        let trigger_key = if menu_open { format!("{SCOPE_MENU}-trigger") } else { format!("sidebar/scope-more-slot/{}", group.id) };
        buttons = buttons.child(row().key(trigger_key).child(more));
    }
    let id = group.id.clone();
    let label = if current || group.home { "New chat".to_owned() } else { format!("New chat in {}", group.label) };
    buttons = buttons.child(
        button(look, format!("sidebar/scope-new/{}", group.id), &icons::ADD_01, label, "New chat", None)
            .on_press(move |s: &mut State| s.sidebar_scope_new_chat(&id)),
    );
    heading.child(buttons)
}

/// The open More menu and the Remove Project dialog, for the window's overlay layer.
pub fn overlay(s: &State, kit: &Kit, layer: &mut Vec<El>) {
    if let Some(group) = s.sidebar.scope_menu.as_deref().and_then(|id| s.sidebar_group(id)) {
        let id = group.id.clone();
        let item = |label: &str, key: &str, icon: &'static rune::Icon, act: ScopeAction| {
            let id = id.clone();
            MenuItem::new(label)
                .key(format!("scope-menu/{key}"))
                .icon(icon)
                .on_select_tx(move |s: &mut State, tx| s.sidebar_scope_action(&id, tx, act))
        };
        let mut menu = Menu::new(SCOPE_MENU)
            .open(true)
            .label(format!("{} actions", group.label))
            .placement(Placement::BottomEnd)
            .gutter(SCOPE_MENU_GAP)
            .min_width(SCOPE_MENU_WIDTH)
            .on_close(|s: &mut State| s.sidebar_close_scope_menu());
        if !group.remote {
            menu = menu.item(item(REVEAL, "reveal", &icons::FOLDER_OPEN, ScopeAction::Reveal));
        }
        menu = menu
            .item(item("Copy path", "copy-path", &icons::COPY_01, ScopeAction::CopyPath))
            .item(item("Copy name", "copy-name", &icons::COPY_01, ScopeAction::CopyName))
            .item(item("Designs", "designs", &icons::LIBRARY, ScopeAction::Designs))
            .separator()
            .item(item("Remove Project", "remove", &icons::CANCEL_01, ScopeAction::Remove).danger(true));
        let _ = menu.build(kit, layer);
    }
    if let Some(removing) = &s.sidebar.removing {
        let actions = row()
            .w_full()
            .justify_end()
            .gap(8.0)
            .pt(20.0)
            .child(
                Button::new("Cancel")
                    .variant(ButtonVariant::Ghost)
                    .on_press(|s: &mut State| s.sidebar_cancel_remove())
                    .build(kit)
                    .key("sidebar/remove-cancel"),
            )
            .child(
                Button::new("Remove Project")
                    .variant(ButtonVariant::Danger)
                    .on_press(|s: &mut State| s.sidebar_confirm_remove())
                    .build(kit)
                    .key("sidebar/remove-confirm"),
            );
        Dialog::new(REMOVE_DIALOG, format!("Remove {}?", removing.name))
            .description(REMOVE_COPY)
            .open(true)
            .fit()
            .width(REMOVE_WIDTH)
            .child(actions)
            .on_close(|s: &mut State| s.sidebar_cancel_remove())
            .build(kit, layer);
    }
}
