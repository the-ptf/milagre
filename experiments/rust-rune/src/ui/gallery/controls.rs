//! The gallery's controls page: three columns of primitives, and the triggers of every overlay.

use rune::{El, Tx, col, el, row, text};

use super::{Gallery, Page, State, gallery, surfaces};
use crate::icons;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Toggle, Variant};
use crate::ui::chip::{Chip, ChipKind, PillTone, PrState, badge, pr_state_pill, status_pill};
use crate::ui::choice::{Check, Checkbox, SegmentSize, Tab, radio_group, segmented, tabs};
use crate::ui::field::{FieldLook, FieldSize, field, text_area};
use crate::ui::overlay::menu::{Choice, action, context_menu, icon_action, menu, select};
use crate::ui::overlay::popover::{hover_card, popover};
use crate::ui::overlay::toast::ToastSpec;
use crate::ui::overlay::{Layer, Spot};
use crate::ui::scroll::scroll_area;
use crate::ui::slider::{Range, range_slider};

fn section(look: Look, title: &str, body: El) -> El {
    col().gap(10.0).w_full().child(text(title).font(look.ui(weight(TEXT_12, SEMIBOLD))).color(look.t.ink3)).child(body)
}

fn caption(look: Look, words: &str, width: f32) -> El {
    text(words).font(look.ui(TEXT_12)).color(look.t.ink3).w(width)
}

fn buttons(look: Look) -> El {
    let mut rows = col().gap(8.0);
    for variant in Variant::ALL {
        let mut r = row().gap(8.0).center_y().child(caption(look, variant.name(), 92.0));
        for size in Size::ALL {
            let key = format!("button/{}/{}", variant.name(), size.height());
            r = r.child(Button::new(key, "Archive").variant(variant).size(size).on_press(|_: &mut State, _: &mut Tx| {}).build(look));
        }
        let off = format!("button/{}/off", variant.name());
        rows = rows.child(r.child(Button::new(off, "Disabled").variant(variant).size(Size::Sm).disabled(true).build(look)));
    }
    rows.child(
        row()
            .gap(8.0)
            .center_y()
            .child(caption(look, "With icon", 92.0))
            .child(Button::new("button/icon", "New Chat").icon(&icons::PENCIL_EDIT_02).variant(Variant::Secondary).build(look)),
    )
}

fn icon_buttons(look: Look, g: &Gallery) -> El {
    let sizes = IconSide::ALL.into_iter().fold(row().gap(8.0).center_y().child(caption(look, "20 · 24 · 28 · 32", 120.0)), |r, size| {
        r.child(
            IconButton::new(format!("icon/{}", size.side()), &icons::SEARCH_01, "Search")
                .size(size)
                .on_press(|_: &mut State, _: &mut Tx| {})
                .build(look),
        )
    });
    let states = row()
        .gap(8.0)
        .center_y()
        .child(caption(look, "Off · on · armed · help", 120.0))
        .child(IconButton::new("icon/off", &icons::PIN, "Pin").toggle(Toggle::Off).on_press(|_: &mut State, _: &mut Tx| {}).build(look))
        .child(
            IconButton::new("icon/on", &icons::SIDEBAR_RIGHT_01, "Details")
                .toggle(if g.pinned { Toggle::On } else { Toggle::Off })
                .on_press(|s: &mut State, _: &mut Tx| gallery(s).pinned ^= true)
                .build(look),
        )
        .child(
            IconButton::new("icon/armed", &icons::COMMENT_01, "Comment mode")
                .toggle(Toggle::Armed)
                .on_press(|_: &mut State, _: &mut Tx| {})
                .build(look),
        )
        .child(
            IconButton::new("icon/help", &icons::COPY_01, "Copy link")
                .on_press(|_: &mut State, _: &mut Tx| {})
                .build(look)
                .help_open(g.tooltip),
        );
    col().gap(8.0).child(sizes).child(states)
}

fn column_one(look: Look, g: &Gallery) -> El {
    col().w(500.0).gap(28.0).child(section(look, "Buttons", buttons(look))).child(section(look, "Icon buttons", icon_buttons(look, g)))
}

fn chips(look: Look, g: &Gallery) -> El {
    let first = row()
        .gap(6.0)
        .center_y()
        .child(
            Chip::new("chip/trigger", "This computer")
                .icon(&icons::COMPUTER)
                .menu(false)
                .on_press(|_: &mut State, _: &mut Tx| {})
                .build(look),
        )
        .child(Chip::new("chip/open", "Opus 4.5").menu(true).on_press(|_: &mut State, _: &mut Tx| {}).build(look))
        .child(
            Chip::new("chip/field", "main")
                .icon(&icons::GIT_BRANCH)
                .kind(ChipKind::Field)
                .on_press(|_: &mut State, _: &mut Tx| {})
                .build(look),
        );
    let second = row()
        .gap(6.0)
        .center_y()
        .child(
            Chip::new("chip/filter", "Unread")
                .kind(ChipKind::Filter)
                .checked(g.filter)
                .on_press(|s: &mut State, _: &mut Tx| gallery(s).filter ^= true)
                .build(look),
        )
        .child(
            Chip::new("chip/filter-off", "Mine").kind(ChipKind::Filter).checked(false).on_press(|_: &mut State, _: &mut Tx| {}).build(look),
        )
        .child(Chip::new("chip/static", "v0.232").kind(ChipKind::Static).build(look))
        .child(badge(look, "Recommended"));
    let pills = PrState::ALL.into_iter().fold(row().gap(6.0).center_y(), |r, state| r.child(pr_state_pill(look, state)));
    let status = PillTone::ALL
        .into_iter()
        .zip([
            ("Working", &icons::LOADING_03),
            ("Needs you", &icons::SHIELD_01),
            ("Merged", &icons::CHECKMARK_CIRCLE_02),
            ("Failed", &icons::ALERT_CIRCLE),
        ])
        .fold(row().gap(6.0).center_y(), |r, (tone, (label, icon))| {
            r.child(status_pill(look, &format!("status/{label}"), tone, Some(icon), label))
        });
    col().gap(10.0).child(first).child(second).child(pills).child(status)
}

const TABS: [Tab<'static>; 4] = [
    Tab { key: "tab/details", label: "Details", icon: None },
    Tab { key: "tab/pr", label: "PR #1427", icon: Some(&icons::GIT_PULL_REQUEST) },
    Tab { key: "tab/designs", label: "Designs", icon: None },
    Tab { key: "tab/artifact", label: "Artifact", icon: None },
];

fn choices(look: Look, g: &Gallery) -> El {
    let checks = ["Show stats", "Send with ⌘↩", "All Projects"].into_iter().enumerate().fold(col().gap(8.0), |c, (i, label)| {
        c.child(
            Checkbox::new(format!("check/{i}"), label, g.checks[i])
                .on_toggle(move |s: &mut State, _: &mut Tx| {
                    let g = gallery(s);
                    g.checks[i] = if g.checks[i] == Check::On { Check::Off } else { Check::On };
                })
                .build(look),
        )
    });
    let checks = checks.child(Checkbox::new("check/off", "Unavailable", Check::Off).disabled(true).build(look));
    col()
        .gap(12.0)
        .child(tabs(look, "tabs", "Panel", &TABS, g.tab, |s: &mut State, i, _: &mut Tx| gallery(s).tab = i))
        .child(
            row()
                .gap(12.0)
                .center_y()
                .child(segmented(
                    look,
                    "seg",
                    "Diff layout",
                    &["Unified", "Split"],
                    g.segment,
                    SegmentSize::Small,
                    |s: &mut State, i, _: &mut Tx| gallery(s).segment = i,
                ))
                .child(segmented(
                    look,
                    "seg-large",
                    "Theme",
                    &["System", "Light", "Dark"],
                    g.segment_large,
                    SegmentSize::Large,
                    |s: &mut State, i, _: &mut Tx| gallery(s).segment_large = i,
                )),
        )
        .child(row().gap(40.0).child(checks).child(radio_group(
            look,
            "radio",
            "Run on",
            &["This computer", "Studio", "MacBook Pro"],
            g.radio,
            |s: &mut State, i, _: &mut Tx| gallery(s).radio = i,
        )))
}

fn column_two(look: Look, g: &Gallery) -> El {
    col().w(440.0).gap(28.0).child(section(look, "Chips, badges and pills", chips(look, g))).child(section(
        look,
        "Tabs, segments, checkboxes, radios",
        choices(look, g),
    ))
}

fn fields(look: Look, g: &Gallery) -> El {
    let named = FieldLook { label: "Project name", placeholder: "Project name", invalid: false };
    col()
        .gap(8.0)
        .child(field(
            look,
            "field/sm",
            &g.search,
            FieldSize::Sm,
            FieldLook { label: "Search", placeholder: "Search Chats…", invalid: false },
            |s: &mut State| &mut gallery(s).search,
        ))
        .child(field(look, "field/md", &g.name, FieldSize::Md, named, |s: &mut State| &mut gallery(s).name))
        .child(field(
            look,
            "field/lg",
            &g.branch,
            FieldSize::Lg,
            FieldLook { label: "Branch", placeholder: "Branch name", invalid: true },
            |s: &mut State| &mut gallery(s).branch,
        ))
        .child(text_area(
            look,
            "field/note",
            &g.note,
            72.0,
            FieldLook { label: "Note", placeholder: "Add a note…", invalid: false },
            |s: &mut State| &mut gallery(s).note,
        ))
}

const MODELS: [Choice<'static>; 5] = [
    Choice { group: Some("Claude"), label: "Opus 4.5" },
    Choice { group: Some("Claude"), label: "Sonnet 4.5" },
    Choice { group: Some("Claude"), label: "Haiku 4.5" },
    Choice { group: Some("Codex"), label: "GPT-5.2" },
    Choice { group: Some("Codex"), label: "GPT-5.2 mini" },
];

fn chat_menu(look: Look, g: &Gallery, layer: &mut Layer) -> El {
    let trigger = IconButton::new("menu-button", &icons::MORE_HORIZONTAL, "Chat actions").expanded(g.surfaces.is_open("menu")).build(look);
    let rows = |m: rune_kit::Menu| {
        m.item(icon_action(look, "Rename", &icons::PENCIL_EDIT_02, surfaces, |_: &mut State, _: &mut Tx| {}).shortcut("⌘R"))
            .item(icon_action(look, "Pin", &icons::PIN, surfaces, |_: &mut State, _: &mut Tx| {}).checked(true))
            .item(icon_action(look, "Copy link", &icons::LINK_01, surfaces, |_: &mut State, _: &mut Tx| {}))
            .separator()
            .group_label("Move to")
            .item(action("Done", surfaces, |_: &mut State, _: &mut Tx| {}))
            .separator()
            .item(icon_action(look, "Archive", &icons::ARCHIVE_02, surfaces, |_: &mut State, _: &mut Tx| {}).danger(true).shortcut("⌘⌫"))
    };
    menu(look, Spot::of(&g.surfaces, "menu", "Chat actions"), trigger, rows, surfaces, layer)
}

fn filters(look: Look, g: &Gallery, layer: &mut Layer) -> El {
    let trigger = Button::new("filters-button", "Filters").icon(&icons::FILTER).variant(Variant::Secondary).size(Size::Sm).build(look);
    let body = col()
        .w(240.0)
        .padding(6.0)
        .gap(10.0)
        .child(text("Show").font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink3))
        .child(
            Checkbox::new("filter/unread", "Unread only", if g.filter { Check::On } else { Check::Off })
                .on_toggle(|s: &mut State, _: &mut Tx| gallery(s).filter ^= true)
                .build(look),
        )
        .child(Checkbox::new("filter/done", "Done Chats", Check::Off).on_toggle(|_: &mut State, _: &mut Tx| {}).build(look))
        .child(row().justify_end().child(
            Button::new("filters-apply", "Apply").size(Size::Sm).on_press(|s: &mut State, _: &mut Tx| surfaces(s).close()).build(look),
        ));
    popover(look, Spot::of(&g.surfaces, "filters", "Filters"), trigger, body, surfaces, layer)
}

fn openers(look: Look, g: &Gallery, layer: &mut Layer) -> El {
    let context_target = row()
        .key("context-target")
        .h(36.0)
        .w_full()
        .px(10.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(look.t.field)
        .child(text("Right-click this row").font(look.ui(TEXT_13)).color(look.t.ink2));
    let context_rows = |m: rune_kit::Menu| {
        m.item(icon_action(look, "Open in new window", &icons::ARROW_UP_RIGHT_01, surfaces, |_: &mut State, _: &mut Tx| {}))
            .item(icon_action(look, "Copy path", &icons::COPY_01, surfaces, |_: &mut State, _: &mut Tx| {}).shortcut("⌥⌘C"))
            .separator()
            .item(icon_action(look, "Delete", &icons::DELETE_02, surfaces, |_: &mut State, _: &mut Tx| {}).danger(true))
    };
    let card = col()
        .gap(4.0)
        .child(text("Victor Lucas").font(look.ui(weight(TEXT_13, SEMIBOLD))).color(look.t.ink))
        .child(text("Reviewing #1427 · 3 Chats running").font(look.ui(TEXT_12)).color(look.t.ink3));
    let handle = text("@victor").key("hover-handle").font(look.ui(TEXT_13)).color(look.t.accent_ink);
    let model = select(
        look,
        Spot::of(&g.surfaces, "model", "Model"),
        &MODELS,
        g.model,
        surfaces,
        |s: &mut State, i, _: &mut Tx| gallery(s).model = i,
        layer,
    );
    col()
        .gap(10.0)
        .child(row().gap(8.0).center_y().child(model).child(chat_menu(look, g, layer)).child(filters(look, g, layer)))
        .child(context_menu(
            look,
            Spot::of(&g.surfaces, "context", "Row actions"),
            g.surfaces.point("context"),
            context_target,
            context_rows,
            surfaces,
            layer,
        ))
        .child(
            row()
                .gap(8.0)
                .center_y()
                .child(
                    Button::new("open-dialog", "Archive…")
                        .variant(Variant::DangerGhost)
                        .size(Size::Sm)
                        .on_press(|s: &mut State, _: &mut Tx| gallery(s).dialog = true)
                        .build(look),
                )
                .child(
                    Button::new("open-sheet", "Open sheet")
                        .variant(Variant::Secondary)
                        .size(Size::Sm)
                        .on_press(|s: &mut State, _: &mut Tx| gallery(s).sheet = true)
                        .build(look),
                )
                .child(
                    Button::new("show-toast", "Show toast")
                        .variant(Variant::Ghost)
                        .size(Size::Sm)
                        .on_press(|s: &mut State, tx: &mut Tx| {
                            gallery(s)
                                .toasts
                                .push(ToastSpec { icon: Some(&icons::COPY_01), title: "Copied link".into(), ..ToastSpec::default() }, tx);
                        })
                        .build(look),
                )
                .child(hover_card(
                    look,
                    Spot { key: "who", label: "Victor Lucas", open: g.card },
                    handle,
                    card,
                    |s: &mut State, on| gallery(s).card = on,
                    layer,
                )),
        )
        .child(
            Button::new("open-dock", "Dock gallery")
                .variant(Variant::Link)
                .size(Size::Sm)
                .on_press(|s: &mut State, _: &mut Tx| gallery(s).page = Page::Dock)
                .build(look),
        )
}

fn slider_and_list(look: Look, g: &Gallery) -> El {
    let range = Range { value: g.size, min: 12.0, max: 18.0, step: 1.0 };
    let slider = range_slider(look, "slider", "Chat text size", range, g.dragging, 360.0, |s: &mut State, v, held, _: &mut Tx| {
        let g = gallery(s);
        g.size = v;
        g.dragging = held;
    });
    let rows = (1..=24).fold(col().gap(2.0), |c, i| {
        c.child(
            row()
                .key(format!("scroll/{i}"))
                .h(28.0)
                .px(8.0)
                .center_y()
                .radius(4.0)
                .hover(look.t.hover)
                .child(text(format!("Chat {i}")).font(look.ui(TEXT_13)).color(look.t.ink)),
        )
    });
    col().gap(12.0).child(slider).child(el().h(160.0).w(360.0).child(scroll_area(look, "scroll", rows, 12.0).h_full().w_full()))
}

fn column_three(look: Look, g: &Gallery, layer: &mut Layer) -> El {
    col()
        .w(380.0)
        .gap(28.0)
        .child(section(look, "Fields", fields(look, g)))
        .child(section(look, "Overlays", openers(look, g, layer)))
        .child(section(look, "Slider and scroll area", slider_and_list(look, g)))
}

/// The controls page.
pub fn page(look: Look, g: &Gallery, layer: &mut Layer) -> El {
    let t = look.t;
    let columns = row()
        .gap(40.0)
        .padding(32.0)
        .items_start()
        .child(column_one(look, g))
        .child(column_two(look, g))
        .child(column_three(look, g, layer));
    col()
        .key("gallery")
        .w_full()
        .h_full()
        .fill(t.page)
        .child(
            row()
                .key("gallery-top")
                .h(46.0)
                .w_full()
                .pl(88.0)
                .center_y()
                .child(text("Milagre kit").font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink)),
        )
        .child(columns)
}
