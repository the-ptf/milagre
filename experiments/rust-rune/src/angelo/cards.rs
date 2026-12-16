//! The board's task cards (`TaskCards.tsx`): the status mark, the time, and a card for each kind of task: a Chat
//! (title, why it waits or what it does, Project and model, role, In sidebar and computer badges, its time or Done
//! countdown, and Move or delete on hover or a secondary press), a task without a Project (Pick a Project, Dismiss),
//! one asking before it starts (its options, Cancel), one that failed to start (Re-route, Dismiss), and one still
//! being placed.

use rune::{DragPayload, El, Tx, col, el, row, text};
use rune_kit::{Menu, MenuItem};

use super::tasks::{Card, Column, Kind, Mark, PrIcon, Tone, since_label};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_10, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::theme::{Look, Theme};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::overlay::menu::{icon_action, menu};
use crate::ui::overlay::{Access, Layer, Spot};

/// What a card's drag carries: its task's id.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TaskDrag {
    pub id: String,
}

fn tone(t: &Theme, tone: Tone) -> rune::Color {
    match tone {
        Tone::Ink3 => t.ink3,
        Tone::Green => t.green,
        Tone::Orange => t.orange,
        Tone::Red => t.red,
        Tone::Purple => t.purple,
    }
}

fn pr_glyph(icon: PrIcon) -> &'static rune::Icon {
    match icon {
        PrIcon::Merged => &icons::GIT_MERGE,
        PrIcon::Closed => &icons::GIT_PULL_REQUEST_CLOSED,
        PrIcon::Draft => &icons::GIT_PULL_REQUEST_DRAFT,
        PrIcon::Failed | PrIcon::Checking | PrIcon::Passed | PrIcon::Open => &icons::GIT_PULL_REQUEST,
    }
}

/// `StatusMark`: a 14px spinner, an 8px dot, a PR glyph or a tick.
pub fn status_mark(look: Look, mark: &Mark) -> El {
    let t = look.t;
    let slot = el().w(14.0).h(14.0).center();
    let glyph = |icon, color, label: &str| slot.clone().role("img").label(label).child(icons::glyph(icon, IconSize::S14, color));
    match mark {
        Mark::Spinner => slot.child(crate::workspace::panel::changes::kit::spinner_ring(look, 14.0, t.ink3)),
        Mark::Waiting => slot.child(el().size(8.0, 8.0).radius(4.0).fill(t.orange)),
        Mark::Failed => slot.child(el().size(8.0, 8.0).radius(4.0).fill(t.red)),
        Mark::Pr(pr) => glyph(pr_glyph(pr.icon), tone(t, pr.tone), &pr.label),
        Mark::Open => glyph(&icons::GIT_PULL_REQUEST, t.green, "Pull request open"),
        Mark::Merged => glyph(&icons::GIT_MERGE, t.purple_ink, "Pull request merged"),
        Mark::Done => slot.child(icons::glyph(&icons::CHECKMARK_CIRCLE_02, IconSize::S14, t.ink3)),
    }
}

/// `CardTime`: when it was sent, or on Done the time left before its Chat is archived.
pub fn card_time(look: Look, card: &Card, now: crate::data::Millis) -> El {
    let t = look.t;
    let font = look.ui(weight(TEXT_11, REGULAR));
    match &card.countdown {
        Some(left) => row()
            .key(format!("angelo/card/{}/countdown", card.id))
            .label(format!("Time left before it is archived: {left}"))
            .gap(4.0)
            .center_y()
            .child(icons::glyph(&icons::HOURGLASS, IconSize::S12, t.ink3))
            .child(text(left.clone()).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3)),
        None => text(since_label(card.created_at, now)).font(font).color(t.ink3),
    }
}

fn title(look: Look, card: &Card) -> El {
    let t = look.t;
    let mut line = row()
        .gap(8.0)
        .pr(28.0)
        .child(el().mt(2.0).child(status_mark(look, &card.mark)))
        .child(text(card.title.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).wrap().grow(1.0).min_w(0.0));
    if card.task.images > 0 {
        let n = card.task.images;
        line = line.child(
            row()
                .mt(2.0)
                .gap(2.0)
                .center_y()
                .role("img")
                .label(if n == 1 { "1 image".to_string() } else { format!("{n} images") })
                .child(icons::glyph(&icons::IMAGE_01, IconSize::S12, t.ink3))
                .child(text(n.to_string()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3)),
        );
    }
    line
}

fn frame(look: Look, card: &Card) -> El {
    let t = look.t;
    col()
        .key(format!("angelo/card/{}", card.id))
        .w_full()
        .gap(6.0)
        .px(12.0)
        .py(10.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .child(title(look, card))
}

/// The orange chip under a waiting card's title.
pub fn waiting_chip(look: Look, words: &str) -> El {
    let t = look.t;
    let chip = row()
        .px(8.0)
        .py(2.0)
        .min_w(0.0)
        .shrink()
        .radius(RADIUS_CHIP)
        .fill(t.orange_tint)
        .child(text(words.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.orange_ink).wrap().min_w(0.0).shrink());
    row().w_full().min_w(0.0).child(chip)
}

fn badge(look: Look, words: String, icon: Option<&'static rune::Icon>) -> El {
    let t = look.t;
    let mut chip = row().px(6.0).h(16.0).gap(4.0).center_y().min_w(0.0).shrink().radius(RADIUS_INLINE).fill(t.field);
    if let Some(icon) = icon {
        chip = chip.child(icons::glyph(icon, IconSize::S12, t.ink2));
    }
    chip.child(text(words).font(look.ui(weight(TEXT_10.lh(16.0), MEDIUM))).color(t.ink2).truncate().min_w(0.0).shrink())
}

/// `ProjectLabel · ModelLabel`.
fn meta(s: &State, look: Look, card: &Card) -> El {
    let t = look.t;
    let font = look.ui(weight(TEXT_12, REGULAR));
    let task = &card.task;
    let mut line = row()
        .gap(6.0)
        .center_y()
        .min_w(0.0)
        .child(text(card.project.clone().unwrap_or_default()).font(font).color(t.ink3).truncate().shrink());
    line = line.child(text("\u{b7}").font(font).color(t.ink3));
    if let Some(provider) = &task.provider {
        line = line.child(crate::workspace::chat::composer::catalog::logo(provider, 12.0, t.ink3));
    }
    line.child(text(super::route_label(s, task)).font(font).color(t.ink3).truncate().shrink())
}

const MENU: &str = "angelo/card-menu";

fn menu_rows(card: &Card, access: Access<State>, look: Look) -> impl FnOnce(Menu) -> Menu + use<> {
    let id = card.id.clone();
    let column = card.column;
    let in_sidebar = card.in_sidebar;
    move |mut m: Menu| {
        m = m.group_label("Move to");
        for target in Column::ALL {
            let id = id.clone();
            m = m.item(MenuItem::new(target.name()).key(format!("{MENU}/{}", target.id())).checked(target == column).on_select_tx(
                move |s: &mut State, _: &mut Tx| {
                    s.surfaces.close();
                    if target != column {
                        s.angelo_move(&id, target);
                    }
                },
            ));
        }
        let (sidebar_icon, sidebar_label) =
            if in_sidebar { (&icons::UNDO_02, "Keep it on the board only") } else { (&icons::PANEL_LEFT_OPEN, "Move to the sidebar") };
        let shown = id.clone();
        m = m.separator().item(icon_action(look, sidebar_label, sidebar_icon, access, move |s: &mut State, _| {
            s.angelo_show_in_sidebar(&shown, !in_sidebar)
        }));
        m.item(
            icon_action(look, "Delete task", &icons::DELETE_02, access, move |s: &mut State, _| s.angelo_delete(&id))
                .danger(true)
                .key(format!("{MENU}/delete")),
        )
        .min_width(220.0)
    }
}

/// `ChatCard`: opens its Chat; drags to another column; Move or delete on hover or a secondary press.
pub fn chat_card(s: &State, look: Look, card: &Card, layer: &mut Layer) -> El {
    let t = look.t;
    let mut body = frame(look, card);
    if card.column == Column::Needs {
        body = body.child(waiting_chip(look, &card.detail));
    }
    if card.column == Column::Running && !card.detail.is_empty() {
        body = body.child(
            text(card.detail.clone())
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(if card.failed() { t.red_ink } else { t.ink2 })
                .wrap()
                .max_lines(2),
        );
    }
    body = body.child(meta(s, look, card));
    let mut badges = row().gap(6.0).center_y().min_w(0.0).grow(1.0);
    if let Some(role) = s.angelo.snapshot.role(&card.task.role) {
        badges = badges.child(badge(look, role.name.clone(), None));
    }
    if card.in_sidebar {
        badges = badges.child(badge(look, "In sidebar".into(), None));
    }
    let here = s.sidebar.data.computers.name_of(crate::data::LOCAL).to_string();
    badges = badges.child(badge(look, card.computer.clone().unwrap_or(here), Some(&icons::COMPUTER)));
    body = body.child(row().gap(6.0).center_y().child(badges).child(card_time(look, card, s.angelo.now())));
    let access: Access<State> = |s| &mut s.surfaces;
    let key = format!("{MENU}/{}", card.id);
    let open = s.surfaces.is_open(&key);
    let more =
        IconButton::new(format!("angelo/card/{}/more", card.id), &icons::MORE_HORIZONTAL, "Move or delete").size(IconSide::S24).build(look);
    let spot = Spot::of(&s.surfaces, &key, "Task");
    let button_menu = el().pin(None, Some(6.0), Some(6.0), None).group_opacity(if open { 1.0 } else { 0.0 }, 1.0).child(menu(
        look,
        spot,
        more,
        menu_rows(card, access, look),
        access,
        layer,
    ));
    let chat = card.key.clone();
    let drag_id = card.id.clone();
    let target = body
        .role("button")
        .label(card.title.clone())
        .focusable(true)
        .hover_border(t.line_strong)
        .hover_group()
        .on_press(move |s: &mut State| {
            if let Some(key) = &chat {
                s.angelo_open_task(key);
            }
        })
        .drag_threshold(4.0)
        .drag_preview_label(card.title.clone())
        .on_drag_payload(move |_: &State| Some(DragPayload::new(TaskDrag { id: drag_id.clone() })))
        .child(button_menu);
    let context_key = format!("{MENU}/{}/context", card.id);
    let point = s.surfaces.point(&context_key);
    crate::ui::overlay::menu::context_menu(
        look,
        Spot::of(&s.surfaces, &context_key, "Task"),
        point,
        target,
        menu_rows(card, access, look),
        access,
        layer,
    )
}

/// `PickProjectCard`: a task the router couldn't place.
pub fn pick_project_card(s: &State, look: Look, card: &Card, layer: &mut Layer) -> El {
    let key = format!("angelo/card/{}/project", card.id);
    let open = s.surfaces.is_open(&key);
    let chip = crate::ui::chip::Chip::new(format!("{key}-value"), "Pick a Project").kind(crate::ui::chip::ChipKind::Field).menu(open);
    let access: Access<State> = |s| &mut s.surfaces;
    let projects = s.angelo.projects.clone();
    let id = card.id.clone();
    let rows = move |mut m: Menu| {
        for (i, (path, name)) in projects.into_iter().enumerate() {
            let id = id.clone();
            m = m.item(MenuItem::new(name).key(format!("angelo/pick/{i}")).on_select_tx(move |s: &mut State, _: &mut Tx| {
                s.surfaces.close();
                s.angelo_pick_project(&id, &path);
            }));
        }
        m.min_width(240.0)
    };
    let pick = menu(look, Spot::of(&s.surfaces, &key, "Project"), chip.build(look), rows, access, layer);
    let dismiss = card.id.clone();
    frame(look, card).child(waiting_chip(look, &card.detail)).child(
        row().gap(6.0).center_y().child(pick).child(el().grow(1.0)).child(
            Button::new(format!("angelo/card/{}/dismiss", card.id), "Dismiss")
                .variant(Variant::Quiet)
                .size(Size::Xs)
                .on_press(move |s: &mut State, _| s.angelo_dismiss(&dismiss))
                .build(look),
        ),
    )
}

/// `AnswerCard`: Angelo asks before it starts.
pub fn answer_card(look: Look, card: &Card) -> El {
    let mut options = row().gap(6.0).center_y().flex_wrap();
    for (i, option) in card.task.question.iter().flat_map(|question| question.options.iter()).enumerate() {
        let (id, label) = (card.id.clone(), option.label.clone());
        options = options.child(
            Button::new(format!("angelo/card/{}/option/{i}", card.id), option.label.clone())
                .variant(Variant::Secondary)
                .size(Size::Xs)
                .on_press(move |s: &mut State, _| s.angelo_answer(&id, &label))
                .build(look),
        );
    }
    let cancel = card.id.clone();
    options = options.child(el().grow(1.0)).child(
        Button::new(format!("angelo/card/{}/cancel", card.id), "Cancel")
            .variant(Variant::Quiet)
            .size(Size::Xs)
            .on_press(move |s: &mut State, _| s.angelo_cancel(&cancel))
            .build(look),
    );
    frame(look, card).child(waiting_chip(look, &card.detail)).child(options)
}

/// `FailedCard`: it couldn't start.
pub fn failed_card(look: Look, card: &Card) -> El {
    let (reroute, dismiss) = (card.id.clone(), card.id.clone());
    frame(look, card)
        .child(text(card.detail.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.red_ink).wrap().role("alert"))
        .child(
            row()
                .gap(6.0)
                .center_y()
                .child(
                    Button::new(format!("angelo/card/{}/reroute", card.id), "Re-route")
                        .variant(Variant::Secondary)
                        .size(Size::Xs)
                        .on_press(move |s: &mut State, _| s.angelo_reroute(&reroute))
                        .build(look),
                )
                .child(el().grow(1.0))
                .child(
                    Button::new(format!("angelo/card/{}/dismiss", card.id), "Dismiss")
                        .variant(Variant::Quiet)
                        .size(Size::Xs)
                        .on_press(move |s: &mut State, _| s.angelo_dismiss(&dismiss))
                        .build(look),
                ),
        )
}

/// `DecidingCard`: still being placed, or counting down to its start.
pub fn deciding_card(look: Look, card: &Card) -> El {
    let t = look.t;
    let words = if card.task.state == "waiting" { card.detail.clone() } else { "Picking where it runs\u{2026}".into() };
    frame(look, card).child(
        row()
            .gap(6.0)
            .center_y()
            .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate().grow(1.0).min_w(0.0))
            .child(text("now").font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3)),
    )
}

/// The card for `card`'s kind.
pub fn card(s: &State, look: Look, card: &Card, layer: &mut Layer) -> El {
    match card.kind {
        Kind::Deciding => deciding_card(look, card),
        Kind::PickProject => pick_project_card(s, look, card, layer),
        Kind::Answer => answer_card(look, card),
        Kind::Failed => failed_card(look, card),
        Kind::Chat => chat_card(s, look, card, layer),
    }
}
