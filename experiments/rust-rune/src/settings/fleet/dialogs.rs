//! The Devices page's dialogs (`FleetDeviceDialogs.tsx`): Add a device with its code, Join a fleet, Change access and
//! Leave the fleet.

use rune::{El, ImageFilter, Tx, col, el, row, text};

use super::actions::Dialog;
use super::parts;
use crate::app::State;
use crate::logic::fleet::rules::{
    ALL_COMPUTERS, ALL_COMPUTERS_DETAIL, Membership, access_options_for, can_allow, can_choose_all, clock, computer_chosen,
    computer_options, toggle_all, toggle_computer,
};
use crate::logic::fleet::{Access, Member, Role, Scope, Snapshot};
use crate::settings::devices::qr;
use crate::settings::rows::{check_box, secondary};
use crate::settings::secrets::fields::line;
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, TEXT_12, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::choice::radio_group;
use crate::ui::field::FieldLook;
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};

pub const ADD_TITLE: &str = "Add a device to your fleet";
pub const ADD_DESCRIPTION: &str = "One code for phones, iPads and computers.";
pub const JOIN_TITLE: &str = "Join a fleet";
pub const JOIN_DESCRIPTION: &str = "Paste the link an admin copied from Add a device.";
pub const WAIT_TITLE: &str = "Waiting for an admin";
pub const WAIT_DESCRIPTION: &str = "A request popped up for every admin. Check they see this code.";
pub const DONE_TITLE: &str = "You're in the fleet";
pub const DONE_DESCRIPTION: &str = "An admin allowed this computer. Its shared computers are in your sidebar.";
pub const LEAVE_TITLE: &str = "Leave the fleet?";
pub const LEAVE_LAST_ADMIN: &str = "You're the only admin. Make another device an admin first, or the fleet can't be managed.";
pub const LEAVE_DESCRIPTION: &str =
    "This computer stops sharing its Projects with the fleet and loses the computers it reaches through it.";
pub const DENIED: &str = "The request was denied or expired. Ask an admin for a new link.";
pub const ROLES: [(Role, &str, &str); 3] = [
    (Role::Member, "Member", "Uses the computers it reaches"),
    (Role::Approver, "Can approve joins", "Also answers join requests"),
    (Role::Admin, "Admin", "Also changes access and removes devices"),
];

fn close(s: &mut State, _: &mut Tx) {
    s.fleet_close_dialog();
}

fn cancel(look: Look, label: &str) -> El {
    Button::new("settings/fleet/dialog-cancel", label).variant(Variant::Ghost).on_press(close).build(look)
}

fn code(look: Look, link: Option<&str>) -> El {
    let t = look.t;
    let frame = el()
        .key("settings/fleet/invite-qr")
        .role("img")
        .label("Fleet invitation QR code")
        .size(168.0, 168.0)
        .fill(t.paper)
        .radius(RADIUS_CONTROL);
    match link.and_then(|link| qr::pixels_with(link, 4)) {
        Some(pixels) => frame.pixels(&pixels).image_filter(ImageFilter::Nearest),
        None => frame.center().child(crate::ui::spinner(t, 20.0)),
    }
}

fn add(look: Look, s: &State) -> (El, Vec<El>) {
    let t = look.t;
    let page = &s.settings.pages.fleet.page;
    let link = page.invite.as_ref().map(|(link, _)| link.reveal().to_owned());
    let left = page.invite.as_ref().map(|(_, until)| (until - s.settings_now()).min(crate::logic::fleet::rules::INVITE_MS));
    let steps = col()
        .grow(1.0)
        .min_w(0.0)
        .gap(12.0)
        .child(parts::step(look, 1, "Phone or iPad:", "open Milagre, tap + and scan this code."))
        .child(parts::step(look, 2, "Computer:", "open Milagre, Settings › Devices › Join a fleet, and paste the link."))
        .child(parts::step(look, 3, "", "Allow it when the request pops up. Any admin can."));
    let card = row()
        .w_full()
        .gap(24.0)
        .padding(18.0)
        .center_y()
        .radius(RADIUS_CARD)
        .fill(t.inset)
        .child(row().size(192.0, 192.0).radius(RADIUS_WINDOW).fill(t.paper).center().child(code(look, link.as_deref())))
        .child(steps);
    let left_words = left.map(|left| if left > 0 { format!("Works for {}", clock(left)) } else { "This code expired".into() });
    let copy = Button::new("settings/fleet/copy-invite", if page.copied { "Copied" } else { "Copy link" })
        .variant(Variant::Link)
        .size(Size::Xs)
        .disabled(link.is_none())
        .on_press(|s: &mut State, tx: &mut Tx| s.fleet_copy_invite(tx));
    let foot = row()
        .w_full()
        .mt(14.0)
        .gap(12.0)
        .center_y()
        .child(parts::waiting(look, "Waiting for a device…"))
        .child(el().grow(1.0))
        .children(left_words.map(|words| text(words).key("settings/fleet/invite-left").hint12(look)))
        .child(copy.build(look));
    let body = col()
        .w_full()
        .child(card)
        .children(
            (!page.invite_error.is_empty()).then(|| text(page.invite_error.clone()).error12(look).role("alert").mt(12.0).w_full().wrap()),
        )
        .child(foot);
    (body, vec![cancel(look, "Done")])
}

fn join_wait(look: Look, s: &State) -> (El, Vec<El>) {
    let digits = match s.settings.pages.fleet.membership() {
        Membership::Pending { code, .. } => code.reveal().to_owned(),
        _ => String::new(),
    };
    let body =
        col().w_full().gap(16.0).center().child(parts::code(look, &digits, true)).child(parts::waiting(look, "Waiting for approval…"));
    (body, vec![cancel(look, "Close")])
}

fn join_form(look: Look, s: &State) -> (El, Vec<El>) {
    let page = &s.settings.pages.fleet.page;
    let valid = page.link.0.text.trim().starts_with("milagre://fleet");
    let denied = page.joined && s.settings.pages.fleet.membership().status() == "unavailable";
    let error = if page.join_error.is_empty() && denied { DENIED.to_owned() } else { page.join_error.clone() };
    let field = line(
        look,
        "settings/fleet/link",
        &page.link.0,
        FieldLook { label: "Fleet invitation", placeholder: "milagre://fleet?…", invalid: false },
        |s: &mut State| &mut s.settings.pages.fleet.page.link.0,
    );
    let paste = secondary("settings/fleet/paste", "Paste").on_press(|_: &mut State, tx: &mut Tx| {
        tx.read_clipboard(|s: &mut State, content: &rune::ClipboardContent, _: &mut Tx| s.fleet_paste(content.text()))
    });
    let body = col()
        .w_full()
        .gap(12.0)
        .child(row().w_full().gap(8.0).center_y().child(el().grow(1.0).min_w(0.0).child(field)).child(paste.build(look)))
        .children((!error.is_empty()).then(|| text(error).key("settings/fleet/join-error").error12(look).role("alert").w_full().wrap()));
    let join = Button::new("settings/fleet/join-submit", "Join")
        .disabled(page.joining || !valid)
        .on_press(|s: &mut State, _: &mut Tx| s.fleet_join());
    (body, vec![cancel(look, "Cancel"), join.build(look)])
}

fn choose(look: Look, key: &str, labels: &[&str], selected: usize, on: impl Fn(&mut State, usize) + 'static) -> El {
    radio_group(look, key, key, labels, selected, move |s: &mut State, i, _| on(s, i))
}

fn computer_row(look: Look, i: usize, name: &str, detail: &str, on: bool, press: impl Fn(&mut State) + 'static) -> El {
    let t = look.t;
    row()
        .key(format!("settings/fleet/computer/{i}"))
        .role("checkbox")
        .label(name.to_owned())
        .checked(on)
        .focusable(true)
        .no_window_drag()
        .min_h(40.0)
        .px(12.0)
        .py(6.0)
        .gap(10.0)
        .center_y()
        .hover(t.hover)
        .on_press(press)
        .child(check_box(look, on))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(text(name.to_owned()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).truncate())
                .child(text(detail.to_owned()).hint11(look).truncate()),
        )
}

fn computer_detail(s: &State, me: &Member, member: &Member) -> String {
    if member.id() == me.id() {
        return "This computer".into();
    }
    let view = s.settings.pages.fleet.page.computers.iter().find(|c| member.identity.host.as_deref() == Some(c.host_id.as_str()));
    match view {
        None if member.identity.host.is_some() => "Not connected".into(),
        None => "Not sharing yet".into(),
        Some(view) if view.view.online() => "Online".into(),
        Some(_) => "Offline".into(),
    }
}

fn access_form(look: Look, s: &State, id: &str, snapshot: &Snapshot, me: &Member) -> Option<(El, Vec<El>)> {
    let t = look.t;
    let form = s.settings.pages.fleet.page.form.as_ref()?;
    let options: Vec<_> = computer_options(snapshot, me).into_iter().filter(|o| o.id != id).collect();
    let ids: Vec<String> = options.iter().map(|o| o.id.clone()).collect();
    let allowed = access_options_for(me);
    let access_labels: Vec<&str> = allowed.iter().map(|(_, label, _)| *label).collect();
    let access_at = allowed.iter().position(|(access, ..)| *access == form.access).unwrap_or(0);
    let kinds: Vec<Access> = allowed.iter().map(|(access, ..)| *access).collect();
    let mut list = col().w_full().max_h(176.0).radius(RADIUS_CONTROL).border(1.0, t.line).clip_rounded(RADIUS_CONTROL);
    if can_choose_all(me) {
        let on = form.computers == Scope::All;
        list = list.child(computer_row(look, 0, ALL_COMPUTERS, ALL_COMPUTERS_DETAIL, on, |s| {
            if let Some(form) = s.settings.pages.fleet.page.form.as_mut() {
                form.computers = toggle_all(&form.computers);
            }
        }));
    }
    for (i, option) in options.iter().enumerate() {
        let on = computer_chosen(&form.computers, &option.id);
        let id = option.id.clone();
        let all = ids.clone();
        let detail = snapshot.members.iter().find(|m| m.id() == option.id).map(|m| computer_detail(s, me, m)).unwrap_or_default();
        list = list.child(computer_row(look, i + 1, &option.name, &detail, on, move |s| {
            if let Some(form) = s.settings.pages.fleet.page.form.as_mut() {
                form.computers = toggle_computer(&form.computers, &id, &all);
            }
        }));
    }
    let label = |words: &str| text(words.to_owned()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2);
    let mut body = col()
        .w_full()
        .gap(16.0)
        .child(col().gap(8.0).child(label("Access")).child(choose(
            look,
            "settings/fleet/access",
            &access_labels,
            access_at,
            move |s, i| {
                if let (Some(form), Some(access)) = (s.settings.pages.fleet.page.form.as_mut(), kinds.get(i)) {
                    form.access = *access;
                }
            },
        )))
        .child(col().gap(8.0).child(label("Computers")).child(list));
    if me.role == Role::Admin {
        let labels: Vec<&str> = ROLES.iter().map(|(_, label, _)| *label).collect();
        let at = ROLES.iter().position(|(role, ..)| *role == form.role).unwrap_or(0);
        body = body.child(col().gap(8.0).child(label("Role")).child(choose(look, "settings/fleet/role-pick", &labels, at, |s, i| {
            if let (Some(form), Some((role, ..))) = (s.settings.pages.fleet.page.form.as_mut(), ROLES.get(i)) {
                form.role = *role;
            }
        })));
    }
    body = body.children(
        (!form.error.is_empty())
            .then(|| text(form.error.clone()).key("settings/fleet/access-error").error12(look).role("alert").w_full().wrap()),
    );
    let save = Button::new("settings/fleet/access-save", "Save")
        .disabled(form.busy || !can_allow(&form.computers))
        .on_press(|s: &mut State, _: &mut Tx| s.fleet_save_access());
    Some((body, vec![cancel(look, "Cancel"), save.build(look)]))
}

fn leave(look: Look, s: &State) -> (El, Vec<El>) {
    let page = &s.settings.pages.fleet.page;
    let body = col()
        .w_full()
        .children((!page.leave_error.is_empty()).then(|| text(page.leave_error.clone()).error12(look).role("alert").w_full().wrap()));
    let go = Button::new("settings/fleet/leave-confirm", "Leave fleet")
        .variant(Variant::Danger)
        .on_press(|s: &mut State, _: &mut Tx| s.fleet_leave());
    (body, vec![cancel(look, "Cancel"), go.build(look)])
}

fn last_admin(s: &State) -> bool {
    match s.settings.pages.fleet.membership() {
        Membership::Member { snapshot, me } => {
            me.role == Role::Admin && snapshot.members.len() > 1 && snapshot.members.iter().filter(|m| m.role == Role::Admin).count() == 1
        }
        _ => false,
    }
}

/// The open dialog, drawn into `layer`.
pub fn draw(look: Look, s: &State, layer: &mut Layer) {
    let Some(open) = s.settings.pages.fleet.page.dialog.clone() else { return };
    let page = &s.settings.pages.fleet.page;
    let spec = |key: &'static str, title: &'static str, description: Option<&'static str>, width: f32| DialogSpec {
        key,
        title,
        description,
        width,
        bar: false,
    };
    match open {
        Dialog::Add => {
            let (body, buttons) = add(look, s);
            dialog(look, spec("settings/fleet/add-dialog", ADD_TITLE, Some(ADD_DESCRIPTION), 560.0), body, buttons, close, layer);
        }
        Dialog::Join => {
            let membership = s.settings.pages.fleet.membership();
            if membership.status() == "member" && page.joined {
                let done = Button::new("settings/fleet/join-done", "Done").on_press(close).build(look);
                dialog(
                    look,
                    spec("settings/fleet/join-dialog", DONE_TITLE, Some(DONE_DESCRIPTION), 480.0),
                    col(),
                    vec![done],
                    close,
                    layer,
                );
            } else if membership.status() == "pending" {
                let (body, buttons) = join_wait(look, s);
                dialog(look, spec("settings/fleet/join-dialog", WAIT_TITLE, Some(WAIT_DESCRIPTION), 480.0), body, buttons, close, layer);
            } else {
                let (body, buttons) = join_form(look, s);
                dialog(look, spec("settings/fleet/join-dialog", JOIN_TITLE, Some(JOIN_DESCRIPTION), 480.0), body, buttons, close, layer);
            }
        }
        Dialog::Leave => {
            let (body, buttons) = leave(look, s);
            let description = if last_admin(s) { LEAVE_LAST_ADMIN } else { LEAVE_DESCRIPTION };
            dialog(look, spec("settings/fleet/leave-dialog", LEAVE_TITLE, Some(description), 440.0), body, buttons, close, layer);
        }
        Dialog::Access(id) => {
            let Membership::Member { snapshot, me } = s.settings.pages.fleet.membership() else { return };
            let Some(name) = snapshot.members.iter().find(|m| m.id() == id).map(|m| m.name().to_owned()) else { return };
            let Some((body, buttons)) = access_form(look, s, &id, &snapshot, &me) else { return };
            let title = format!("Access for {name}");
            let spec = DialogSpec { key: "settings/fleet/access-dialog", title: &title, description: None, width: 440.0, bar: false };
            dialog(look, spec, body, buttons, close, layer);
        }
    }
}
