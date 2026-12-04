//! Settings › Browser (`settings/BrowserSettings.tsx`, `settings/ImportedSignIns.tsx`): where links open, signing
//! the Browser panel's sessions out, and the sign-ins imported from another browser.

pub mod parts;
#[cfg(test)]
mod tests;

use rune::{El, Tx, col};
use serde_json::{Value, json};

use super::nav::Section;
use super::rows::{group, page_title, row_key, select, setting};
use crate::app::State;
use crate::data::LOCAL;
use crate::theme::Look;
use crate::ui::button::{Button, Size, Variant};
use crate::ui::overlay::Layer;

pub const LINKS_TITLE: &str = "Links";
pub const LINKS_FOOTER: &str = "Hold ⌘ when you click a link to open it in the other place: your default browser instead of the Browser panel, or the other way round.";
pub const OPEN_LINKS_IN: &str = "Open links in";
pub const OPEN_LINKS_IN_HINT: &str =
    "Where web links open when you click them: links in the agent's replies and the servers the Chat runs.";
/// `openLinksIn`'s values and labels.
pub const OPEN_LINKS: [(&str, &str); 2] = [("milagre", "Milagre's Browser panel"), ("external", "Your default browser")];
pub const SIGN_INS_TITLE: &str = "Sign-ins";
pub const SIGN_OUT: &str = "Sign out";
pub const SIGNING_OUT: &str = "Signing out…";
pub const SIGNED_OUT: &str = "Signed out";
pub const IMPORTED_TITLE: &str = "Imported sign-ins";
pub const SIGN_IN_IMPORT_ROW: &str = "Import sign-ins";
pub const SIGN_IN_IMPORT_INTRO: &str = "Bring your sign-ins for a few sites from a browser on this computer, so agents can use them in the Browser panel. Only the sites you pick come in, and they stay on this computer.";
pub const SIGN_IN_IMPORT_BUTTON: &str = "Import from a browser…";
/// How long a session's button reads "Signed out" before it offers Sign out again, in seconds.
pub const SIGNED_OUT_FOR: f64 = 3.0;

/// `signOutHint`: what signing one session out does; `None` is this Mac's.
pub fn sign_out_hint(computer: Option<&str>) -> String {
    match computer {
        Some(name) => format!("Signs the Browser panel pages of {name}'s Chats out of every site, and clears their cookies and site data."),
        None => "Signs the Browser panel pages of this Mac's Chats out of every site, and clears their cookies and site data.".to_string(),
    }
}

/// `ago` in `main-sync.ts`: "just now", "5 min ago", "3 h ago", "2 d ago".
pub fn ago(at: i64, now: i64) -> String {
    const MINUTE: i64 = 60_000;
    const HOUR: i64 = 60 * MINUTE;
    const DAY: i64 = 24 * HOUR;
    let elapsed = now - at;
    if elapsed < MINUTE {
        "just now".to_string()
    } else if elapsed < HOUR {
        format!("{} min ago", elapsed / MINUTE)
    } else if elapsed < DAY {
        format!("{} h ago", elapsed / HOUR)
    } else {
        format!("{} d ago", elapsed / DAY)
    }
}

/// Now, in ms since the epoch: the settings clock when a test or scene sets one.
pub fn now(s: &State) -> i64 {
    s.settings
        .clock
        .unwrap_or_else(|| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64))
}

/// A site signed in from another browser: where it came from and when.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Imported {
    pub site: String,
    pub from: String,
    pub at: i64,
}

/// Where one session's Sign out stands.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum SignOut {
    #[default]
    Idle,
    Busy,
    /// Signed out at this time on Rune's clock.
    Done(f64),
    Failed(String),
}

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {
    /// `browser:sign-ins`'s sessions, by computer id; `None` while it hasn't answered.
    pub sessions: Option<Vec<String>>,
    pub imported: Vec<Imported>,
    /// Each session's Sign out, by computer id.
    pub sign_outs: Vec<(String, SignOut)>,
}

impl Model {
    pub fn sign_out(&self, computer: &str) -> SignOut {
        self.sign_outs.iter().find(|(id, _)| id == computer).map(|(_, state)| state.clone()).unwrap_or_default()
    }

    fn set(&mut self, computer: &str, state: SignOut) {
        self.sign_outs.retain(|(id, _)| id != computer);
        self.sign_outs.push((computer.to_string(), state));
    }
}

fn imported_of(answer: &Value) -> Vec<Imported> {
    let list = answer.get("imported").and_then(Value::as_array).cloned().unwrap_or_default();
    list.iter()
        .filter_map(|entry| {
            Some(Imported {
                site: entry.get("site")?.as_str()?.to_string(),
                from: entry.get("from").and_then(Value::as_str).unwrap_or_default().to_string(),
                at: entry.get("at").and_then(Value::as_i64).unwrap_or_default(),
            })
        })
        .collect()
}

/// Reads the page's data into the window's settings.
pub fn load(s: &mut State) {
    let model = &mut s.settings.pages.browser;
    model.sessions = None;
    model.imported = Vec::new();
    s.settings_request("browser/sign-ins", LOCAL, "browser:sign-ins", json!([]), |s, answer| {
        let model = &mut s.settings.pages.browser;
        match answer {
            Ok(answer) => {
                model.sessions = Some(
                    answer
                        .get("sessions")
                        .and_then(Value::as_array)
                        .map(|list| list.iter().filter_map(|s| s.get("id")?.as_str().map(str::to_string)).collect())
                        .unwrap_or_default(),
                );
                model.imported = imported_of(&answer);
            }
            Err(_) => {
                model.sessions = None;
                model.imported = Vec::new();
            }
        }
    });
}

impl State {
    /// Signs one Browser panel session out (`browser:sign-ins:clear`): this Mac's Chats' or one computer's. The row
    /// reads busy until the host answers.
    pub fn browser_sign_out(&mut self, computer: &str) {
        self.settings.pages.browser.set(computer, SignOut::Busy);
        self.browser_clear_session(computer);
        let computer = computer.to_string();
        let slot = format!("browser/sign-out/{computer}");
        self.settings_request(slot, LOCAL, "browser:sign-ins:clear", json!([computer.clone()]), move |s, answer| {
            let state = match answer {
                Ok(_) => SignOut::Done(s.timers.now()),
                Err(error) => SignOut::Failed(error.to_string()),
            };
            if matches!(state, SignOut::Done(_)) {
                s.timers.after(format!("settings/browser/signed-out/{computer}"), SIGNED_OUT_FOR, signed_out_expire);
            }
            s.settings.pages.browser.set(&computer, state);
        });
    }
}

fn signed_out_expire(s: &mut State) {
    let now = s.timers.now();
    for (_, state) in &mut s.settings.pages.browser.sign_outs {
        if matches!(state, SignOut::Done(at) if now - *at >= SIGNED_OUT_FOR) {
            *state = SignOut::Idle;
        }
    }
}

fn links(look: Look, s: &State, layer: &mut Layer) -> El {
    let picked = OPEN_LINKS.iter().position(|(id, _)| *id == s.settings.store.open_links_in).unwrap_or(0);
    let labels: Vec<&str> = OPEN_LINKS.iter().map(|(_, label)| *label).collect();
    let control = select(look, s, "settings/open-links-in", OPEN_LINKS_IN, &labels, picked, layer, |s, i, _| {
        s.settings_change(|store| store.open_links_in = OPEN_LINKS[i].0.into());
    });
    group(look, s, Some(LINKS_TITLE), Some(LINKS_FOOTER), vec![setting(look, s, OPEN_LINKS_IN, Some(OPEN_LINKS_IN_HINT), control)])
}

fn sign_out_row(look: Look, s: &State, first: bool, computer: &str, name: &str, hint: &str) -> El {
    let state = s.settings.pages.browser.sign_out(computer);
    let label = match state {
        SignOut::Busy => SIGNING_OUT,
        SignOut::Done(_) => SIGNED_OUT,
        _ => SIGN_OUT,
    };
    let description = match &state {
        SignOut::Failed(error) => error.as_str(),
        _ => hint,
    };
    let id = computer.to_string();
    let button = Button::new(format!("settings/browser/sign-out/{computer}"), label)
        .variant(Variant::Secondary)
        .size(Size::Sm)
        .disabled(state == SignOut::Busy)
        .on_press(move |s: &mut State, _: &mut Tx| s.browser_sign_out(&id))
        .build(look);
    let row = setting(look, s, name, Some(description), button);
    if first { row.key(row_key(SIGN_OUT)) } else { row.key(format!("settings/browser/session/{computer}")) }
}

fn sign_ins(look: Look, s: &State) -> El {
    let this_mac = s.settings_this_mac();
    let mut rows = vec![sign_out_row(look, s, true, LOCAL, &this_mac, &sign_out_hint(None))];
    for (id, name, _) in s.settings_computers() {
        rows.push(sign_out_row(look, s, false, &id, &name, &sign_out_hint(Some(&name))));
    }
    group(look, s, Some(SIGN_INS_TITLE), None, rows)
}

fn imported(look: Look, s: &State) -> El {
    let import =
        Button::new("settings/browser/import", SIGN_IN_IMPORT_BUTTON).variant(Variant::Secondary).size(Size::Sm).disabled(true).build(look);
    let mut rows = vec![setting(look, s, SIGN_IN_IMPORT_ROW, Some(SIGN_IN_IMPORT_INTRO), import)];
    let at = now(s);
    for (i, entry) in s.settings.pages.browser.imported.iter().enumerate() {
        let forget = Button::new(format!("settings/browser/forget/{i}"), SIGN_OUT)
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .disabled(true)
            .build(look);
        let line = format!("{} · {}", entry.from, ago(entry.at, at));
        rows.push(setting(look, s, &entry.site, Some(&line), forget).key(format!("settings/browser/imported/{i}")));
    }
    group(look, s, Some(IMPORTED_TITLE), None, rows)
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let mut page = col().w_full().child(page_title(look, "Browser")).child(links(look, s, layer));
    if s.settings.pages.browser.sessions.is_some() {
        page = page.child(sign_ins(look, s)).child(imported(look, s));
    }
    page
}

/// The page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    s.settings.clock = Some(crate::data::fixture::NOW);
    s.open_settings(Some(Section::Browser));
    s.settings.query.focused = false;
}
