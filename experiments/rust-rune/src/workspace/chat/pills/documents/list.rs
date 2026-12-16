//! The Documents popover (`DocumentsTrack`'s dialog, `DocumentsList.tsx`, `DocumentRow.tsx`): the Chat's Documents with
//! a note field each, the Named Link's below them read-only, and the form that attaches a Notion page.

use std::rc::Rc;

use rune::{Align, El, TextEdit, Tx, col, el, row, text, text_input};

use super::{DocumentsState, PANEL, URL_FIELD};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::documents::{Document, Listing, MAX_DOCUMENTS, MAX_NOTE};
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{CONTROL_SM, CONTROL_XS, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::choice::{SegmentSize, segmented};

pub const WIDTH: f32 = 420.0;
const HEIGHT: f32 = 560.0;
const NOTE_PLACEHOLDER: &str = "Note for the agent: when does it matter?";

fn label(look: Look, words: &str) -> El {
    text(words.to_owned()).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink3).nowrap()
}

fn small_icon(look: Look, key: String, icon: &'static rune::Icon, words: String, size: IconSize, danger: bool) -> El {
    let t = look.t;
    let (ink, hover) = if danger { (t.red_ink, t.red_tint) } else { (t.ink3, t.hover) };
    row()
        .key(key)
        .size(CONTROL_XS, CONTROL_XS)
        .center()
        .radius(RADIUS_CONTROL)
        .hover(hover)
        .no_window_drag()
        .role("button")
        .label(words.clone())
        .help(words)
        .child(icons::glyph(icon, size, ink))
}

/// What a field says and does besides its text.
type Commit = Rc<dyn Fn(&mut State)>;

struct Spec {
    key: String,
    words: String,
    placeholder: &'static str,
    max: usize,
    locked: bool,
    /// Runs on Return, and on leaving the field when `blur`.
    commit: Option<Commit>,
    blur: bool,
    typed: Option<fn(&mut State)>,
}

/// `Input` at 28: a field with 12 text.
fn field(look: Look, spec: Spec, edit: &TextEdit, access: impl for<'a> Fn(&'a mut State) -> &'a mut TextEdit + 'static) -> El {
    let t = look.t;
    let key = spec.key;
    let mut input = text_input(edit, look.ui(weight(TEXT_12, REGULAR)))
        .key(key.clone())
        .label(spec.words)
        .placeholder(spec.placeholder, t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .max_len(spec.max)
        .grow(1.0)
        .min_w(0.0);
    if !spec.locked {
        input = input.on_edit(access);
        if let Some(typed) = spec.typed {
            input = input.on_input_change(move |s: &mut State, _: &mut Tx| typed(s));
        }
        if let Some(commit) = spec.commit {
            let on_blur = commit.clone();
            input = input.on_submit(move |s: &mut State, _: &mut Tx| commit(s));
            if spec.blur {
                input = input.on_focus_change(move |s: &mut State, focused, _: &mut Tx| {
                    if !focused {
                        on_blur(s);
                    }
                });
            }
        }
    }
    let frame = row()
        .key(format!("{key}-box"))
        .w_full()
        .h(CONTROL_SM)
        .px(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, t.line_strong);
    if spec.locked { frame.opacity(0.4).disabled(true).child(input) } else { frame.child(input) }
}

fn warning(look: Look, key: String, words: &str) -> El {
    let t = look.t;
    row()
        .key(key.clone())
        .w_full()
        .gap(8.0)
        .center_y()
        .role("status")
        .child(text(words.to_owned()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.orange_ink).wrap().grow(1.0).min_w(0.0))
        .child(
            Button::new(format!("{key}/connectors"), "Open Connectors")
                .variant(Variant::Link)
                .size(Size::Xs)
                .on_press(|s: &mut State, _: &mut Tx| s.documents_open_connectors())
                .build(look),
        )
}

fn row_view(s: &State, look: Look, listing: &Listing, document: &Document, at: usize, own: bool, locked: bool) -> El {
    let t = look.t;
    let docs = &s.chat_column.pills.documents;
    let prefix = if own { "row" } else { "inherited" };
    let key = format!("pills/documents/{prefix}/{at}");
    let words = document.label().to_owned();
    let url = document.url.clone();
    let open_url = url.clone();
    let head = row()
        .w_full()
        .gap(8.0)
        .center_y()
        .child(icons::glyph(&icons::FILE_01, IconSize::S14, t.ink3))
        .child(
            text(words.clone())
                .font(look.ui(weight(TEXT_13, MEDIUM)))
                .color(t.ink)
                .nowrap()
                .truncate()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .help(url.clone()),
        )
        .child(
            small_icon(look, format!("{key}/open"), &icons::LINK_01, format!("Open {words} in Notion"), IconSize::S12, false).on_press_tx(
                move |_: &mut State, tx: &mut Tx| {
                    let _ = tx.open_url(&open_url);
                },
            ),
        )
        .children(own.then(|| {
            let target = url.clone();
            let button = small_icon(look, format!("{key}/remove"), &icons::DELETE_02, format!("Remove {words}"), IconSize::S14, true);
            if locked || docs.busy {
                button.opacity(0.4).disabled(true)
            } else {
                button.on_press(move |s: &mut State| s.documents_detach(&target))
            }
        }));
    let note: Option<El> = if own {
        let edit = docs.notes.get(&url).map(|note| note.edit.clone()).unwrap_or_default();
        let (edit_url, commit_url) = (url.clone(), url.clone());
        let spec = Spec {
            key: format!("{key}/note"),
            words: format!("Note for {}", document.label()),
            placeholder: NOTE_PLACEHOLDER,
            max: MAX_NOTE,
            locked: locked || docs.busy,
            commit: Some(Rc::new(move |s: &mut State| s.documents_set_note(&commit_url))),
            blur: true,
            typed: None,
        };
        Some(field(look, spec, &edit, move |s: &mut State| {
            &mut s.chat_column.pills.documents.notes.entry(edit_url.clone()).or_default().edit
        }))
    } else {
        document.note.clone().map(|note| text(note).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).wrap().px(2.0))
    };
    row_shell(look, key.clone())
        .child(head)
        .children(note)
        .children(listing.warning(document).map(|warn| warning(look, format!("{key}/warning"), warn.text())))
}

fn row_shell(look: Look, key: String) -> El {
    col().key(key).w_full().gap(6.0).padding(8.0).radius(RADIUS_CONTROL).hover(look.t.hover).role("listitem")
}

fn empty(look: Look, title: &str, body: Option<&str>) -> El {
    let t = look.t;
    col()
        .w_full()
        .gap(4.0)
        .px(12.0)
        .py(24.0)
        .items_center()
        .role("status")
        .child(text(title.to_owned()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).align(Align::Center))
        .children(body.map(|body| {
            text(body.to_owned()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).align(Align::Center).wrap().max_w(320.0)
        }))
}

fn form(s: &State, look: Look, listing: &Listing, locked: bool) -> El {
    let t = look.t;
    let docs: &DocumentsState = &s.chat_column.pills.documents;
    let typed = docs.url.text.trim();
    let blocker = (!typed.is_empty()).then(|| listing.attach_blocker(typed)).flatten();
    let ready = crate::logic::documents::notion_document_url(typed).is_some() && blocker.is_none();
    let off = locked || docs.busy;
    let names: Vec<&str> = listing.connectors.iter().map(|connector| connector.name.as_str()).collect();
    let attach = Button::new("pills/documents/attach", if docs.busy { "Attaching…" } else { "Attach" })
        .size(Size::Sm)
        .disabled(off || !ready)
        .on_press(|s: &mut State, _: &mut Tx| s.documents_attach())
        .build(look);
    let error = docs.error.clone().or(blocker);
    col()
        .key("pills/documents/form")
        .w_full()
        .gap(8.0)
        .pt(12.0)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(label(look, "Attach Notion page"))
        .child(field(
            look,
            Spec {
                key: URL_FIELD.to_owned(),
                words: "Notion page or database URL".into(),
                placeholder: "https://www.notion.so/…",
                max: usize::MAX >> 1,
                locked: off,
                commit: Some(Rc::new(|s: &mut State| s.documents_attach())),
                blur: false,
                typed: Some(|s: &mut State| s.chat_column.pills.documents.error = None),
            },
            &docs.url,
            |s: &mut State| &mut s.chat_column.pills.documents.url,
        ))
        .child(field(
            look,
            Spec {
                key: "pills/documents/new-note".into(),
                words: "Note for the agent".into(),
                placeholder: "Note for the agent (optional)",
                max: MAX_NOTE,
                locked: off,
                commit: Some(Rc::new(|s: &mut State| s.documents_attach())),
                blur: false,
                typed: None,
            },
            &docs.note,
            |s: &mut State| &mut s.chat_column.pills.documents.note,
        ))
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .children((names.len() > 1).then(|| {
                    segmented(
                        look,
                        "pills/documents/connector",
                        "Notion connector",
                        &names,
                        docs.connector,
                        SegmentSize::Small,
                        |s: &mut State, i, _| {
                            s.chat_column.pills.documents.connector = i;
                        },
                    )
                }))
                .child(el().grow(1.0))
                .child(attach),
        )
        .children(error.map(|words| text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).wrap().role("alert")))
        .child(
            text(format!(
                "{} of {MAX_DOCUMENTS} Documents in this Chat.{}",
                listing.documents.len(),
                if locked { " This Chat is read-only." } else { "" }
            ))
            .font(look.ui(weight(TEXT_11, REGULAR)))
            .color(t.ink3)
            .wrap(),
        )
}

fn body(s: &State, look: Look) -> El {
    let docs = &s.chat_column.pills.documents;
    let locked = super::read_only(s);
    let Some(listing) = docs.listing.as_ref() else {
        return empty(look, docs.error.as_deref().unwrap_or("Loading Documents"), None);
    };
    let rows = |all: &[Document], own: bool| {
        col()
            .w_full()
            .role("list")
            .children(all.iter().enumerate().map(|(at, document)| row_view(s, look, listing, document, at, own, locked)))
    };
    col()
        .key("pills/documents/list")
        .w_full()
        .gap(12.0)
        .children((listing.documents.is_empty() && listing.inherited.is_empty()).then(|| {
            empty(
                look,
                "No Documents yet",
                Some("Attach a Notion page the agent should know about. It reads the page only when the work depends on it."),
            )
        }))
        .children((!listing.documents.is_empty()).then(|| rows(&listing.documents, true).label("Chat Documents")))
        .children((!listing.inherited.is_empty()).then(|| {
            col()
                .w_full()
                .gap(4.0)
                .child(label(look, "From the Named Link"))
                .child(rows(&listing.inherited, false).label("Documents from the Named Link"))
        }))
        .children(
            (listing.connectors.is_empty() && listing.documents.is_empty())
                .then(|| warning(look, "pills/documents/connect".to_owned(), "Connect Notion to attach pages.")),
        )
        .child(form(s, look, listing, locked))
}

/// `rounded-card bg-surface shadow-raised`: a 16 by 12 header over the scrolling list.
pub fn panel(s: &State, look: Look) -> El {
    let t = look.t;
    let card = col()
        .key(PANEL)
        .w_full()
        .max_h(HEIGHT)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .role("dialog")
        .label("Documents")
        .clip_rounded(RADIUS_CARD)
        .child(el().px(16.0).pt(12.0).pb(4.0).child(label(look, "Documents")))
        .child(col().w_full().min_h(0.0).shrink().px(12.0).pb(12.0).scroll(rune::ScrollSpec::default()).child(body(s, look)));
    with_shadows(card, shadow_raised(t))
}
