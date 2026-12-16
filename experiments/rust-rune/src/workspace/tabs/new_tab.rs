//! The New tab page (`NewTabPage`): over the Chat while a New tab is in front, a centred list of what the tab can
//! become. A pick with a tab of its own (Changes, a pull request) takes the New tab's place; the others close it and
//! open what they open. ↑ and ↓ move through the list and wrap; Return picks.

use rune::{El, Key, KeyEvent, Tx, col, el, row, text};

use super::set::Tab;
use super::view::new_tab_front;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::platform::commands::Command;
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, with_shadows};
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, weight};
use crate::workspace::chat::composer::NewChatProject;
use crate::workspace::panel::terminal;
use crate::workspace::{CHROME_HEIGHT, GUTTER, dock_room, main_left, shortcut};

/// The list's width, padding and row height.
pub const LIST_WIDTH: f32 = 380.0;
pub const LIST_PAD: f32 = 16.0;
pub const ROW_HEIGHT: f32 = 40.0;
/// The widest a row's trailing hint gets.
pub const DETAIL_WIDTH: f32 = 160.0;

/// What a New tab can become.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Launch {
    NewChat,
    NewLinkChat,
    Terminal,
    Browser,
    Changes,
    PullRequest(u32),
    Paradise,
}

impl Launch {
    pub fn label(self) -> String {
        match self {
            Launch::NewChat => "New Chat in this Worktree".into(),
            Launch::NewLinkChat => "New Chat in this Link".into(),
            Launch::Terminal => "Terminal".into(),
            Launch::Browser => "Browser".into(),
            Launch::Changes => "Changes".into(),
            Launch::PullRequest(number) => format!("Pull request #{number}"),
            Launch::Paradise => "Paradise".into(),
        }
    }

    fn icon(self) -> &'static rune::Icon {
        match self {
            Launch::NewChat | Launch::NewLinkChat => &icons::BUBBLE_CHAT,
            Launch::Terminal => &icons::COMPUTER_TERMINAL_01,
            Launch::Browser => &icons::GLOBE_02,
            Launch::Changes => &icons::FILE_DIFF,
            Launch::PullRequest(_) => &icons::GIT_PULL_REQUEST,
            Launch::Paradise => &icons::PAINT_BOARD,
        }
    }

    fn command(self) -> Option<Command> {
        match self {
            Launch::NewChat | Launch::NewLinkChat => Some(Command::NewChat),
            Launch::Terminal => Some(Command::ToggleTerminal),
            Launch::Browser => Some(Command::ToggleBrowser),
            Launch::Changes => Some(Command::ToggleChanges),
            Launch::PullRequest(_) | Launch::Paradise => None,
        }
    }
}

/// The launches the open Chat offers, in main's order.
pub fn launches(s: &State) -> Vec<Launch> {
    let chat = if s.link.open.is_some() { Launch::NewLinkChat } else { Launch::NewChat };
    let mut out = vec![chat, Launch::Terminal, Launch::Browser, Launch::Changes];
    if let Some(number) = s.review.target.prs.iter().find_map(|pr| pr.number) {
        out.push(Launch::PullRequest(number));
    }
    out.push(Launch::Paradise);
    out
}

fn row_key(index: usize) -> String {
    format!("tabs/new-tab/{index}")
}

impl State {
    pub(super) fn tabs_open_new_chat(&mut self) {
        let checkout = self.open.as_deref().and_then(|key| {
            let (at, id) = self.sidebar.data.locate(key)?;
            let scope = &self.sidebar.data.scopes[at];
            let worktree = scope.state.worktree_of(scope.state.chat(id)?)?;
            (worktree.path != scope.project.path).then(|| NewChatProject {
                computer: scope.project.scope().computer().into(),
                path: worktree.path.clone(),
                name: worktree.name.clone(),
            })
        });
        self.composer_open_new_chat();
        if let (Some(tray), Some(checkout)) = (&mut self.composer.new_chat, checkout) {
            let index = tray.projects.iter().position(|p| p.computer == checkout.computer && p.path == checkout.path);
            tray.project = index.unwrap_or_else(|| {
                let at = tray.projects.len();
                tray.projects.push(checkout);
                at
            });
        }
    }

    /// A launch picked on the New tab `id`.
    pub fn tabs_launch(&mut self, id: &str, launch: Launch, tx: &mut Tx) {
        match launch {
            Launch::Changes => self.tabs_replace(id, Tab::Diff),
            Launch::PullRequest(number) => self.tabs_replace(id, Tab::Pr { number: u64::from(number) }),
            Launch::Paradise => {
                if let Some(chat) = super::stage::open_chat_id(self) {
                    self.tabs_replace(id, Tab::Designs { chat, page: "canvas".into() });
                }
            }
            Launch::Terminal => {
                self.tabs_edit(|_, set| set.close(id));
                terminal::show_or_open(self);
            }
            Launch::Browser => {
                self.tabs_close(id);
                self.tabs_new_page();
            }
            Launch::NewChat => {
                self.tabs_edit(|_, set| set.close(id));
                self.tabs_open_new_chat();
                tx.focus(crate::workspace::chat::composer::INPUT, true);
            }
            Launch::NewLinkChat => {
                self.tabs_edit(|_, set| set.close(id));
                self.link_pick(None);
            }
        }
    }
}

/// ↑, ↓ and Return on the New tab page.
pub fn on_key(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    let Some(id) = new_tab_front(s) else { return false };
    if tx.text_focused() || s.tabs.confirm.is_some() || crate::workspace::panel::browser::covered(s) {
        return false;
    }
    let count = launches(s).len();
    let step = match key.key {
        Key::Up => count - 1,
        Key::Down => 1,
        Key::Enter => {
            let launch = launches(s)[s.tabs.launch.min(count - 1)];
            s.tabs_launch(&id, launch, tx);
            return true;
        }
        _ => return false,
    };
    s.tabs.launch = (s.tabs.launch + step) % count;
    tx.focus(row_key(s.tabs.launch), true);
    true
}

fn launch_row(s: &State, look: Look, id: &str, index: usize, launch: Launch) -> El {
    let t = look.t;
    let selected = s.tabs.launch == index;
    let detail = launch.command().and_then(|command| shortcut(s, command));
    let id = id.to_owned();
    let mut e = row()
        .key(row_key(index))
        .h(ROW_HEIGHT)
        .w_full()
        .px(12.0)
        .gap(10.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover_fill(t.hover)
        .role("menuitem")
        .label(launch.label())
        .focusable(true)
        .press_on_return()
        .on_press_tx(move |s: &mut State, tx: &mut Tx| s.tabs_launch(&id, launch, tx))
        .child(icons::glyph(launch.icon(), IconSize::S16, t.ink2))
        .child(text(launch.label()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().grow(1.0).min_w(0.0))
        .children(detail.map(|keys| text(keys).font(look.ui(TEXT_12)).color(t.ink3).truncate().max_w(DETAIL_WIDTH)));
    if selected {
        e = e.fill(t.hover);
    }
    e
}

/// The page over the Chat area, while a New tab is in front.
pub fn view(s: &State, look: Look) -> Option<El> {
    let id = new_tab_front(s)?;
    let t = look.t;
    let height = (s.window()[1] - CHROME_HEIGHT - GUTTER).max(0.0);
    let mut list = col().key("tabs/new-tab/list").role("menu").label(super::NEW_TAB_LABEL).w(LIST_WIDTH).px(LIST_PAD).gap(2.0);
    for (index, launch) in launches(s).into_iter().enumerate() {
        list = list.child(launch_row(s, look, &id, index, launch));
    }
    let page = el()
        .key("tabs/new-tab")
        .absolute(main_left(s), CHROME_HEIGHT)
        .w(dock_room(s))
        .h(height)
        .radius(RADIUS_WINDOW)
        .fill(t.surface)
        .center()
        .child(list);
    Some(with_shadows(page, shadow_card(t)))
}
