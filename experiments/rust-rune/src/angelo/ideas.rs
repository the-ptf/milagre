//! An idea as one of Angelo's messages (`IdeaMessage.tsx`): what it came after and ⋯ on top, the Project's icon beside
//! the work, the problem in one line, where it is and the brief its task would get, with Do it and Not now under it,
//! or what the owner said and Undo. Each answer is `orchestrator:idea:resolve [messageId, action]`.

use rune::{El, col, row, text};
use serde_json::json;

use super::disclosure::disclosure;
use super::snapshot::{Idea, Message};
use super::thread::{line, panel, replyable};
use super::{thread_tasks, view::COLUMN};
use crate::app::State;
use crate::data::LOCAL;
use crate::icons;
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, TEXT_12, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::overlay::menu::action;
use crate::ui::overlay::{Access, Layer, Spot};

/// `ideaLabel`: where the idea came from.
pub fn label(idea: &Idea) -> String {
    if idea.source == "scout" {
        return "Idea \u{b7} from the morning scout".into();
    }
    match &idea.after {
        Some(after) => format!("Idea \u{b7} after {after}"),
        None => "Idea".into(),
    }
}

/// `SETTLED`: what the owner said to an idea that isn't open.
pub fn settled(status: &str) -> &'static str {
    match status {
        "accepted" => "Doing it",
        "dismissed" => "Not now",
        "later" => "I'll ask again tomorrow",
        "never" => "Won't suggest this again",
        _ => "",
    }
}

impl State {
    /// `resolveIdea`: Do it, Not now, Ask me tomorrow, Don't suggest like this, or Undo. A refusal shows as a toast.
    pub fn angelo_resolve_idea(&mut self, message: &str, action: &'static str) {
        if !self.angelo.idea_busy.insert(message.to_owned()) {
            return;
        }
        let id = message.to_owned();
        self.settings_request(
            format!("angelo/idea/{message}"),
            LOCAL,
            "orchestrator:idea:resolve",
            json!([message, action]),
            move |s, answer| {
                s.angelo.idea_busy.remove(&id);
                if let Err(error) = answer {
                    s.sidebar.book.history.notify(&error.to_string(), None);
                }
                s.angelo_read();
            },
        );
    }
}

fn more_menu(s: &State, look: Look, key: &str, id: &str, busy: bool, layer: &mut Layer) -> El {
    let access: Access<State> = |s| &mut s.surfaces;
    let menu_key = format!("{key}/more-menu");
    let button = IconButton::new(format!("{key}/more"), &icons::MORE_HORIZONTAL, "More").size(IconSide::S24).disabled(busy).build(look);
    crate::ui::overlay::menu::menu(
        look,
        Spot::of(&s.surfaces, &menu_key, "More"),
        button,
        |menu| {
            let menu_key = menu_key.clone();
            let later = id.to_owned();
            let never = id.to_owned();
            menu.item(
                action("Ask me tomorrow", access, move |s: &mut State, _| s.angelo_resolve_idea(&later, "later"))
                    .key(format!("{menu_key}/later")),
            )
            .item(
                action("Don't suggest like this", access, move |s: &mut State, _| s.angelo_resolve_idea(&never, "never"))
                    .key(format!("{menu_key}/never")),
            )
            .min_width(220.0)
        },
        access,
        layer,
    )
}

fn actions(s: &State, look: Look, key: &str, message: &Message, idea: &Idea) -> El {
    let busy = s.angelo.idea_busy.contains(&message.id);
    let id = message.id.clone();
    let button = |name: &str, label: &str, variant: Variant, action: &'static str| {
        let id = id.clone();
        Button::new(format!("{key}/{name}"), label)
            .size(Size::Xs)
            .variant(variant)
            .disabled(busy)
            .on_press(move |s: &mut State, _| s.angelo_resolve_idea(&id, action))
            .build(look)
    };
    let body = row().key(format!("{key}/actions")).max_w(COLUMN * 0.85).gap(6.0).center_y();
    if idea.status == "open" {
        body.child(button("accept", "Do it", Variant::Primary, "accept")).child(button("dismiss", "Not now", Variant::Secondary, "dismiss"))
    } else {
        body.child(line(look, settled(&idea.status))).child(button("undo", "Undo", Variant::Ghost, "undo"))
    }
}

pub(super) fn idea_message(s: &State, look: Look, key: &str, message: &Message, idea: &Idea, quote: Option<El>, layer: &mut Layer) -> El {
    let t = look.t;
    let open = idea.status == "open";
    let faded = !open && idea.status != "accepted";
    let project = s.angelo_project_name(idea.project.as_deref());
    let place = [project.as_str(), idea.detail.as_deref().unwrap_or_default()]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" \u{b7} ");
    let font = look.ui(look.ap.chat());
    let ink = if faded { t.ink3 } else { t.ink };
    let ink2 = if faded { t.ink3 } else { t.ink2 };
    let top = row()
        .w_full()
        .gap(8.0)
        .center_y()
        .child(line(look, label(idea)).truncate().grow(1.0).min_w(0.0))
        .children(open.then(|| more_menu(s, look, key, &message.id, s.angelo.idea_busy.contains(&message.id), layer)));
    let work = col()
        .min_w(0.0)
        .grow(1.0)
        .child(text(idea.title.clone()).font(look.ui(weight(look.ap.chat(), MEDIUM))).color(ink).wrap())
        .child(text(message.text.clone()).font(font).color(ink2).wrap())
        .children((!place.is_empty()).then(|| text(place).font(look.ui(TEXT_12)).color(t.ink3).truncate().mt(2.0)))
        .child(disclosure(s, look, &format!("{key}/prompt"), "brief", &idea.brief));
    let card = panel(look, COLUMN * 0.85)
        .key(format!("{key}/idea"))
        .px(16.0)
        .pt(10.0)
        .pb(12.0)
        .gap(6.0)
        .children(quote)
        .child(top)
        .child(row().gap(10.0).items_start().child(thread_tasks::project_icon(look).mt(2.0)).child(work));
    col().w_full().gap(6.0).child(replyable(look, key, message, card, false)).child(actions(s, look, key, message, idea))
}
