//! Angelo's mascot, its Look and shortcut group (name, avatar, colour, the open shortcut) and Voice calls.

use rune::{El, Icon, Key, KeyEvent, TextEdit, Tx, el, row, text, text_input};
use serde_json::json;

use super::model::{CALL_LANGUAGES, CALL_SPEEDS, CALL_VOICES_EN, CALL_VOICES_PT, MASCOT_AVATARS, MASCOT_COLORS, save};
use crate::app::State;
use crate::logic::keybindings::key_label_for;
use crate::logic::keybindings::rules::primary_key_for;
use crate::settings::Target;
use crate::settings::appearance::hex;
use crate::settings::keybindings::logic::IS_MAC;
use crate::settings::nav::Section;
use crate::settings::rows::{Opt, group, select_opts, setting};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL};
use crate::theme::typography::{REGULAR, SEMIBOLD, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, Size, Variant};
use crate::ui::overlay::Layer;

static BODY: Icon = Icon {
    name: "angelo-pebble",
    view: 100.0,
    body: r#"<path d="M50 18C70 18 88 32 88 54C88 74 72 86 50 86C28 86 12 74 12 54C12 32 30 18 50 18Z" fill="currentColor"/>"#,
};
static EYES: Icon = Icon {
    name: "angelo-pebble-eyes",
    view: 100.0,
    body: r#"<rect x="35" y="43" width="12" height="16" rx="6" fill="currentColor"/><rect x="53" y="43" width="12" height="16" rx="6" fill="currentColor"/>"#,
};

/// `inkOnMascot`: near-black on a light mascot, white on the rest.
pub fn ink_on(color: &str) -> rune::Color {
    let channel = |offset: usize| {
        let value = color.get(offset..offset + 2).and_then(|hex| u8::from_str_radix(hex, 16).ok()).unwrap_or_default() as f64 / 255.0;
        if value <= 0.04045 { value / 12.92 } else { ((value + 0.055) / 1.055).powf(2.4) }
    };
    let light = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5) > 0.45;
    hex(if light { "#111418" } else { "#ffffff" })
}

/// The mascot, Pebble, `size` points in `color`; a white one sits on a `field` disc so it shows on a light card.
pub fn mascot(look: Look, size: f32, color: &str) -> El {
    let t = look.t;
    let white = color.eq_ignore_ascii_case("#ffffff") || color.eq_ignore_ascii_case("#fff");
    let inset = size * 0.06;
    el().size(size, size)
        .a11y_hidden()
        .children(white.then(|| {
            el().absolute(inset, inset).size(size - 2.0 * inset, size - 2.0 * inset).radius(size).fill(t.field).border(1.0, t.line)
        }))
        .child(rune::icon(&BODY, size).absolute(0.0, 0.0).color(hex(color)))
        .child(rune::icon(&EYES, size).absolute(0.0, 0.0).color(ink_on(color)))
}

fn name_keys(s: &mut State, ev: &KeyEvent, _: &mut Tx) -> bool {
    if ev.key != Key::Escape {
        return false;
    }
    let angelo = &mut s.settings.pages.angelo;
    angelo.name = TextEdit::new(angelo.str("name"));
    true
}

/// `NameField`: Enter or blur saves the name with its spaces folded; empty or unchanged puts the saved one back.
pub fn commit_name(s: &mut State) {
    let angelo = &mut s.settings.pages.angelo;
    let next = angelo.name.text.split_whitespace().collect::<Vec<_>>().join(" ");
    let saved = angelo.str("name").to_string();
    let focused = angelo.name.focused;
    if !next.is_empty() && next != saved {
        save(s, json!({ "name": next }));
    }
    let angelo = &mut s.settings.pages.angelo;
    angelo.name = TextEdit::new(angelo.str("name"));
    angelo.name.focused = focused;
}

fn name_field(look: Look, s: &State) -> El {
    let t = look.t;
    let input = text_input(&s.settings.pages.angelo.name, look.ui(weight(TEXT_13, REGULAR)))
        .key("settings/angelo-name")
        .label("Angelo name")
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .grow(1.0)
        .min_w(0.0)
        .on_edit(|s: &mut State| &mut s.settings.pages.angelo.name)
        .on_input_change(|s: &mut State, _: &mut Tx| {
            let name = &mut s.settings.pages.angelo.name;
            if name.text.chars().count() > 40 {
                let kept: String = name.text.chars().take(40).collect();
                let focused = name.focused;
                *name = TextEdit::new(kept);
                name.focused = focused;
            }
        })
        .on_input_key(name_keys)
        .on_submit(|s: &mut State, _: &mut Tx| commit_name(s))
        .on_focus_change(|s: &mut State, focused, _: &mut Tx| {
            if !focused {
                commit_name(s);
            }
        });
    row()
        .key("settings/angelo-name-box")
        .w(220.0)
        .h(CONTROL_MD)
        .px(10.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, t.line_strong)
        .child(input)
}

fn avatars(look: Look, s: &State) -> El {
    let t = look.t;
    let angelo = &s.settings.pages.angelo;
    let color = angelo.str("mascotColor").to_string();
    let mut list = row().key("settings/angelo-avatars").role("radiogroup").label("Mascot avatar").focus_group().flex_wrap().gap(4.0);
    for (id, name) in MASCOT_AVATARS {
        let on = angelo.str("mascotAvatar") == id;
        let mut b = row()
            .key(format!("settings/angelo-avatar/{id}"))
            .role("radio")
            .label(name)
            .checked(on)
            .focusable(true)
            .size(32.0, 32.0)
            .center()
            .radius(RADIUS_CONTROL)
            .hover(t.hover)
            .no_window_drag()
            .child(mascot(look, 24.0, &color))
            .on_press(move |s: &mut State| save(s, json!({ "mascotAvatar": id })));
        if on {
            b = b.border(2.0, t.ink);
        }
        list = list.child(b);
    }
    list
}

fn colors(look: Look, s: &State) -> El {
    let t = look.t;
    let picked = s.settings.pages.angelo.str("mascotColor").to_string();
    let mut list = row().key("settings/angelo-colors").role("radiogroup").label("Mascot color").focus_group().gap(10.0).center_y();
    for color in MASCOT_COLORS {
        let on = picked.eq_ignore_ascii_case(color);
        let swatch = el().size(20.0, 20.0).radius(10.0).fill(hex(color)).border(1.0, t.line);
        let ring = row()
            .key(format!("settings/angelo-color/{color}"))
            .role("radio")
            .label(color)
            .checked(on)
            .focusable(true)
            .size(28.0, 28.0)
            .center()
            .radius(14.0)
            .no_window_drag()
            .child(swatch)
            .on_press(move |s: &mut State| save(s, json!({ "mascotColor": color })));
        list = list.child(if on { ring.border(2.0, t.ink) } else { ring });
    }
    list
}

/// The open shortcut's keys (`useShortcutLabel("orchestrator.open")`).
pub fn open_shortcut(s: &State) -> Option<String> {
    primary_key_for(&s.settings.keys.state.rules, "orchestrator.open", None).and_then(|key| key_label_for(key, IS_MAC))
}

fn shortcut(look: Look, s: &State) -> El {
    let t = look.t;
    let keys = match open_shortcut(s) {
        Some(label) => row()
            .key("settings/angelo-shortcut")
            .px(6.0)
            .h(22.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .border(1.0, t.line_strong)
            .fill(t.surface)
            .child(text(label).font(look.ui(weight(TEXT_12, SEMIBOLD))).color(t.ink2).nowrap()),
        None => text("No shortcut").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3),
    };
    let change = Button::new("settings/angelo-shortcut/change", "Change")
        .variant(Variant::Quiet)
        .size(Size::Sm)
        .on_press(|s: &mut State, _: &mut Tx| s.settings_go(Section::Keybindings, Target::None))
        .build(look);
    row().gap(8.0).center_y().child(keys).child(change)
}

pub fn look_group(look: Look, s: &State) -> El {
    group(
        look,
        s,
        Some("Look and shortcut"),
        None,
        vec![
            setting(look, s, "Name", Some("Up to 40 characters"), name_field(look, s)),
            setting(look, s, "Avatar", Some("From Open Bot Avatar"), avatars(look, s)),
            setting(look, s, "Color", None, colors(look, s)),
            setting(look, s, "Open from anywhere", Some("Drops the box over any Chat"), shortcut(look, s)),
        ],
    )
}

fn speed_label(speed: f64) -> String {
    if speed == 1.0 { "Normal".into() } else { format!("{speed}×") }
}

pub fn voice_group(look: Look, s: &State, layer: &mut Layer) -> El {
    let angelo = &s.settings.pages.angelo;
    let language = if angelo.str("callLanguage") == "pt" { "pt" } else { "en" };
    let languages = CALL_LANGUAGES.iter().map(|(_, label)| Opt::new(*label)).collect();
    let language_index = CALL_LANGUAGES.iter().position(|(code, _)| *code == language).unwrap_or(0);
    let language_select =
        select_opts(look, s, "settings/angelo-call-language", "Language", languages, language_index, 180.0, layer, |s, i, _| {
            save(s, json!({ "callLanguage": CALL_LANGUAGES[i].0 }))
        });
    let voices: &[(&str, &str, &str)] = if language == "pt" { &CALL_VOICES_PT } else { &CALL_VOICES_EN };
    let chosen = angelo.object("callVoices").get(language).and_then(|voice| voice.as_str().map(str::to_string)).unwrap_or_default();
    let voice_index = voices.iter().position(|(id, _, _)| *id == chosen).unwrap_or(0);
    let options = voices.iter().map(|(_, name, description)| Opt { description: Some((*description).into()), ..Opt::new(*name) }).collect();
    let voice_select = select_opts(look, s, "settings/angelo-call-voice", "Voice", options, voice_index, 180.0, layer, move |s, i, _| {
        let mut picked = s.settings.pages.angelo.object("callVoices");
        let list: &[(&str, &str, &str)] = if language == "pt" { &CALL_VOICES_PT } else { &CALL_VOICES_EN };
        picked.insert(language.into(), json!(list[i].0));
        save(s, json!({ "callVoices": picked }));
    });
    let play = IconButton::new("settings/angelo-call-sample", &crate::icons::PLAY, "Play a sample").disabled(true).build(look);
    let speed = angelo.number("callSpeed");
    let speeds = CALL_SPEEDS.iter().map(|speed| Opt::new(speed_label(*speed))).collect();
    let speed_index = CALL_SPEEDS.iter().position(|known| (*known - speed).abs() < 1e-9).unwrap_or(2);
    let speed_select = select_opts(look, s, "settings/angelo-call-speed", "Speed", speeds, speed_index, 180.0, layer, |s, i, _| {
        save(s, json!({ "callSpeed": CALL_SPEEDS[i] }))
    });
    group(
        look,
        s,
        Some("Voice calls"),
        None,
        vec![
            setting(look, s, "Language", Some("What you speak and what it answers"), language_select),
            setting(look, s, "Voice", Some("Runs on this computer"), row().gap(6.0).center_y().child(voice_select).child(play)),
            setting(look, s, "Speed", None, speed_select),
        ],
    )
}
