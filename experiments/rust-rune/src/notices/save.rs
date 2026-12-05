//! `PersistenceNotices`: a card under the window's top for each Project whose changes haven't reached disk, with
//! Retry saving.

use rune::{El, Transition, Tx, col, row, text};

use crate::app::State;
use crate::data::{HostWrite, LOCAL, PersistenceFailure, Write};
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::{self, persistence_failure_detail};
use crate::theme::Look;
use crate::theme::elevation::{shadow_overlay, with_shadows};
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::motion::{SWAP, spring};
use crate::ui::overlay::Layer;
use crate::workspace::panel::changes::load::Read;

/// `UnsavedScope`.
#[derive(Clone, Debug, PartialEq)]
pub struct Unsaved {
    pub scope: String,
    pub name: String,
    pub failure: PersistenceFailure,
    pub offline: bool,
}

/// `unsavedScopesOf`: every scope the sidebar reads whose state carries a failed save.
pub fn unsaved(s: &State) -> Vec<Unsaved> {
    let data = &s.sidebar.data;
    let host_away = s.source.disconnected().is_some();
    data.scopes
        .iter()
        .filter_map(|scope| {
            let failure = scope.state.persistence.clone()?;
            Some(Unsaved {
                scope: scope.project.scope().0.to_string(),
                name: scope.project.name.to_string(),
                failure,
                offline: if scope.project.computer.as_ref() == LOCAL {
                    host_away
                } else {
                    data.computers.is_offline(&scope.project.computer)
                },
            })
        })
        .collect()
}

impl State {
    /// Retry saving (`scope:retry-save`); a refusal shows under the card until the next retry.
    pub fn save_retry(&mut self, scope: &str) {
        self.notices.save_errors.retain(|(key, _)| key != scope);
        let mut read = Read::default();
        read.start(self.source.write(Write::Host(HostWrite::RetrySave { scope: scope.to_owned() })));
        self.notices.retries.retain(|(key, _)| key != scope);
        self.notices.retries.push((scope.to_owned(), read));
        self.save_retries_land();
    }

    /// Lands the retries the host answered; whether one did.
    pub fn save_retries_land(&mut self) -> bool {
        let mut errors = Vec::new();
        let before = self.notices.retries.len();
        self.notices.retries.retain_mut(|(scope, read)| {
            read.land();
            if read.loading() {
                return true;
            }
            if let Some(error) = read.error() {
                errors.push((scope.clone(), error.to_owned()));
            }
            false
        });
        let landed = before != self.notices.retries.len();
        self.notices.save_errors.extend(errors);
        landed
    }
}

fn card(s: &State, look: Look, item: &Unsaved) -> El {
    let t = look.t;
    let error = s.notices.save_errors.iter().find(|(key, _)| *key == item.scope).map(|(_, error)| error.clone());
    let detail = match &error {
        Some(error) => persistence_failure_detail(&model_copy::PersistenceFailure { error: error.clone(), code: None }),
        None => persistence_failure_detail(&model_copy::PersistenceFailure {
            error: item.failure.error.to_string(),
            code: item.failure.code.as_deref().map(str::to_string),
        }),
    };
    let saving = item.failure.saving;
    let what = if item.offline {
        "Computer disconnected. Reconnect to check saving."
    } else {
        "Changes are kept in memory. Keep your computer running until saving succeeds."
    };
    let lines = col()
        .grow(1.0)
        .min_w(0.0)
        .gap(4.0)
        .child(
            text(format!("Changes to {} haven't been saved on your computer.", item.name))
                .font(look.ui(weight(TEXT_13, MEDIUM)))
                .color(t.red_ink)
                .w_full()
                .wrap(),
        )
        .child(text(what).font(look.ui(weight(TEXT_13, REGULAR))).color(t.red_ink).w_full().wrap())
        .children((!item.offline).then(|| text(detail).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).w_full().wrap()));
    let scope = item.scope.clone();
    let retry = Button::new(format!("save/{}/retry", item.scope), if saving && !item.offline { "Saving…" } else { "Retry saving" })
        .variant(Variant::Secondary)
        .size(Size::Sm)
        .disabled(item.offline || saving)
        .on_press(move |s: &mut State, _: &mut Tx| s.save_retry(&scope))
        .build(look);
    let inner = row()
        .w_full()
        .gap(12.0)
        .padding(12.0)
        .radius(RADIUS_CARD)
        .fill(t.red_tint)
        .child(icons::glyph(&icons::ALERT_CIRCLE, IconSize::S16, t.red_ink))
        .child(lines)
        .child(retry);
    let surface = col()
        .key(format!("save/{}", item.scope))
        .role("alert")
        .w_full()
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .clip_rounded(RADIUS_CARD)
        .child(inner)
        .transition(Transition::offset(0.0, 8.0).combined(Transition::opacity()))
        .token_motion(spring(SWAP, look.ap.motion));
    with_shadows(surface, shadow_overlay(t))
}

/// `HostNotices`' card while the host is away: the draft stays, messages come back when it reconnects.
fn reconnecting(look: Look) -> El {
    let t = look.t;
    let lines = col()
        .grow(1.0)
        .min_w(0.0)
        .gap(4.0)
        .child(text("Reconnecting to your computer").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).w_full().wrap())
        .child(
            text("Your draft is kept here. Messages will be available when the host reconnects.")
                .font(look.ui(weight(TEXT_13, REGULAR)))
                .color(t.ink2)
                .w_full()
                .wrap(),
        );
    let surface = col()
        .key("host/disconnected")
        .role("alert")
        .w_full()
        .padding(12.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .clip_rounded(RADIUS_CARD)
        .child(lines)
        .transition(Transition::offset(0.0, 8.0).combined(Transition::opacity()))
        .token_motion(spring(SWAP, look.ap.motion));
    with_shadows(surface, shadow_overlay(t))
}

/// The cards, 48 points under the window's top and at most 672 wide.
pub fn overlay(s: &State, look: Look, layer: &mut Layer) {
    let items = unsaved(s);
    let away = s.source.disconnected().is_some();
    if items.is_empty() && !away {
        return;
    }
    let width = (s.window()[0] - 32.0).min(672.0);
    let list = col()
        .key("save-failures")
        .w(width)
        .gap(8.0)
        .children(away.then(|| reconnecting(look)))
        .children(items.iter().map(|item| card(s, look, item)));
    layer.push(col().absolute(0.0, 48.0).w(s.window()[0]).items_center().child(list));
}
