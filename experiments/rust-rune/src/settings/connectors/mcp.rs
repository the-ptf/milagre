//! The MCP servers tab (`McpSettings.tsx`, `mcp.ts`): the servers each account's own config, Projects and plugins
//! load, grouped as main groups them, with a switch per account and sign-in for the ones that need it.

use rune::{El, Tx, col, el, row, text};
use serde_json::{Value, json};

use super::copy::*;
use super::fields::toggle;
use super::{Account, request, str_of};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::browser::parts::inline_error;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::workspace::chat::composer::catalog::provider_name;

/// One server as one account reports it (`McpServerReport`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Server {
    pub name: String,
    pub transport: String,
    pub scope: String,
    pub state: String,
    pub tools: u64,
    pub error: Option<String>,
    pub detail: Option<String>,
    pub disabled_by_provider: bool,
}

/// One account's answer to `mcp:check`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Check {
    pub account: Account,
    pub problem: Option<String>,
    pub servers: Vec<Server>,
}

/// A server across the accounts that load it (`McpRow`), one chip per account.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Row {
    pub name: String,
    pub transport: String,
    pub detail: Option<String>,
    pub editable: bool,
    pub source: Option<String>,
    pub chips: Vec<(Account, Server)>,
}

/// What the tab shows.
#[derive(Clone, Debug, Default)]
pub struct Model {
    pub checks: Option<Vec<Check>>,
    pub error: Option<String>,
    pub open: Option<String>,
    pub other_open: bool,
    pub signing_in: Vec<String>,
    /// The accounts (`provider:accountId`) whose `mcp:check` hasn't answered yet.
    pub checking: Vec<String>,
    /// When the last check finished, and the time "Checked N s ago" counts to, both on Rune's clock.
    pub checked_at: Option<f64>,
    pub now: f64,
}

/// How often "Checked N s ago" counts on (`McpSettings`' 5 s).
pub const CHECKED_EVERY: f64 = 5.0;

/// " Checked N s ago." after the intro, at least one second.
pub fn checked_ago(checked_at: f64, now: f64) -> String {
    format!(" Checked {} s ago.", (now - checked_at).round().max(1.0) as i64)
}

fn tick_checked(s: &mut State) -> bool {
    if !s.settings_showing(crate::settings::nav::Section::Mcp) || super::tab(s) != super::Tab::Mcp {
        return false;
    }
    s.settings.pages.connectors.mcp.now = s.timers.now();
    true
}

fn server(v: &Value) -> Server {
    Server {
        name: str_of(v, "name"),
        transport: str_of(v, "transport"),
        scope: str_of(v, "scope"),
        state: str_of(v, "state"),
        tools: v.get("tools").and_then(Value::as_u64).unwrap_or(0),
        error: v.get("error").and_then(Value::as_str).map(str::to_string),
        detail: v.get("detail").and_then(Value::as_str).map(str::to_string),
        disabled_by_provider: v.get("disabledBy").and_then(Value::as_str) == Some("provider"),
    }
}

fn account_key(account: &Account) -> String {
    format!("{}:{}", account.provider, account.account_id)
}

/// `refresh`: `mcp:accounts`, then `mcp:check` for each at once. An account keeps its last check until its new one
/// lands; "Checked N s ago" starts when the last one does.
pub fn read(s: &mut State) {
    s.settings.pages.connectors.mcp.error = None;
    request(s, "mcp/accounts", "mcp:accounts", json!([]), |s, answer| {
        let accounts = match answer {
            Ok(list) => list.as_array().into_iter().flatten().filter_map(Account::of).collect::<Vec<_>>(),
            Err(e) => {
                s.settings.pages.connectors.mcp.error = Some(e.to_string());
                return;
            }
        };
        let model = &mut s.settings.pages.connectors.mcp;
        let kept: Vec<Check> = model.checks.take().unwrap_or_default();
        model.checks = Some(accounts.iter().filter_map(|a| kept.iter().find(|c| c.account == *a).cloned()).collect());
        model.checking = accounts.iter().map(account_key).collect();
        if accounts.is_empty() {
            checked(s);
        }
        for account in accounts {
            let key = account_key(&account);
            let args = json!([account.provider, account.account_id]);
            request(s, format!("mcp/check/{key}"), "mcp:check", args, move |s, answer| {
                let check = match answer {
                    Ok(v) => Check {
                        problem: v.get("problem").and_then(Value::as_str).map(str::to_string),
                        servers: v.get("servers").and_then(Value::as_array).into_iter().flatten().map(server).collect(),
                        account,
                    },
                    Err(e) => Check { account, problem: Some(e.to_string()), servers: Vec::new() },
                };
                let model = &mut s.settings.pages.connectors.mcp;
                let checks = model.checks.get_or_insert_with(Vec::new);
                match checks.iter_mut().find(|c| c.account == check.account) {
                    Some(old) => *old = check,
                    None => checks.push(check),
                }
                model.checking.retain(|k| *k != key);
                if model.checking.is_empty() {
                    checked(s);
                }
            });
        }
    });
}

fn checked(s: &mut State) {
    let now = s.timers.now();
    let model = &mut s.settings.pages.connectors.mcp;
    model.checked_at = Some(now);
    model.now = now;
    s.timers.every("settings/mcp/checked", CHECKED_EVERY, tick_checked);
}

fn source_of(name: &str, scope: &str) -> String {
    match scope {
        "project" => "Project".into(),
        "local" => "Local".into(),
        "claude.ai" => "claude.ai connectors".into(),
        "plugin" => {
            name.strip_prefix("plugin:").and_then(|r| r.split(':').next()).map_or_else(|| "Plugin".into(), |p| format!("Plugin · {p}"))
        }
        _ => "Built in".into(),
    }
}

/// Servers set up outside Milagre, under where they live.
pub type Source = (String, Vec<Row>);

/// `mcpSourceRank`.
pub fn source_rank(source: &str) -> u8 {
    match source {
        "Project" => 0,
        "Local" => 1,
        s if s.starts_with("Plugin") => 2,
        "claude.ai connectors" => 3,
        _ => 4,
    }
}

/// `groupMcpRows`: the servers needing sign-in, the user's own, and the rest by where they live.
pub fn group(checks: &[Check]) -> (Vec<Row>, Vec<Row>, Vec<Source>) {
    let mut rows: Vec<Row> = Vec::new();
    for check in checks.iter().filter(|c| c.problem.is_none()) {
        for s in &check.servers {
            let i = rows.iter().position(|r| r.name == s.name).unwrap_or_else(|| {
                rows.push(Row { name: s.name.clone(), transport: s.transport.clone(), detail: s.detail.clone(), ..Row::default() });
                rows.len() - 1
            });
            let row = &mut rows[i];
            row.chips.push((check.account.clone(), s.clone()));
            if row.detail.is_none() {
                row.detail = s.detail.clone();
            }
            row.editable |= s.scope == "user" || s.scope == "everywhere";
        }
    }
    rows.sort_by(|a, b| a.name.cmp(&b.name));
    for row in rows.iter_mut().filter(|r| !r.editable) {
        row.source = Some(source_of(&row.name, row.chips.first().map_or("built-in", |(_, s)| s.scope.as_str())));
    }
    let needs = |r: &Row| r.transport != "command" && r.chips.iter().any(|(_, s)| s.state == "needs-sign-in");
    let attention: Vec<Row> = rows.iter().filter(|r| needs(r)).cloned().collect();
    let user: Vec<Row> = rows.iter().filter(|r| r.editable).cloned().collect();
    let mut other: Vec<Source> = Vec::new();
    for r in rows.iter().filter(|r| !r.editable && !needs(r)) {
        let source = r.source.clone().unwrap_or_else(|| "Built in".into());
        match other.iter_mut().find(|(s, _)| *s == source) {
            Some((_, list)) => list.push(r.clone()),
            None => other.push((source, vec![r.clone()])),
        }
    }
    other.sort_by(|a, b| source_rank(&a.0).cmp(&source_rank(&b.0)).then_with(|| a.0.cmp(&b.0)));
    (attention, user, other)
}

fn state_copy(state: &str) -> &'static str {
    match state {
        "connected" => "Connected",
        "failed" => "Failed",
        "needs-sign-in" => "Needs sign-in",
        "pending" => "Checking",
        "disabled" => "Off in Milagre Chats",
        _ => "Loads in Chats",
    }
}

/// `mcpSummary`.
pub fn summary(row: &Row) -> String {
    if let [(_, only)] = row.chips.as_slice() {
        return state_copy(&only.state).into();
    }
    if row.chips.iter().any(|(_, s)| s.state == "disabled") {
        return format!("{} of {} on", row.chips.iter().filter(|(_, s)| s.state != "disabled").count(), row.chips.len());
    }
    let checked: Vec<&Server> = row.chips.iter().map(|(_, s)| s).filter(|s| s.state != "unchecked").collect();
    if checked.is_empty() {
        return state_copy("unchecked").into();
    }
    format!("{} of {} connected", checked.iter().filter(|s| s.state == "connected").count(), checked.len())
}

/// `mcpTransportLine`.
pub fn transport_line(row: &Row) -> String {
    match (row.transport.as_str(), row.detail.as_deref()) {
        ("connector", _) => "claude.ai connector".into(),
        ("command", Some(d)) => format!("Command · {d}"),
        ("command", None) => "Command".into(),
        (_, None) => "URL".into(),
        (_, Some(d)) => format!("URL · {}", d.split_once("://").map_or(d, |(_, r)| r.split('/').next().unwrap_or(r))),
    }
}

/// `mcpChipLine`.
pub fn chip_line(account: &Account, s: &Server) -> String {
    match s.state.as_str() {
        "failed" => s.error.clone().unwrap_or_else(|| "Failed".into()),
        "disabled" if s.disabled_by_provider => format!("Off in {}’s config", provider_name(&account.provider)),
        "connected" => {
            let mut parts = vec![format!("Connected · {} tools", s.tools)];
            if s.scope == "everywhere" {
                parts.push("from Everywhere".into());
            }
            parts.join(" · ")
        }
        other => state_copy(other).into(),
    }
}

impl State {
    pub fn mcp_refresh(&mut self) {
        read(self);
    }

    pub fn mcp_toggle(&mut self, account: &Account, name: &str, on: bool) {
        let slot = format!("mcp/toggle/{}/{name}", account_key(account));
        request(self, slot, "mcp:toggle", json!([account.provider, account.account_id, name, on]), |s, answer| match answer {
            Ok(_) => read(s),
            Err(e) => s.settings.pages.connectors.mcp.error = Some(e.to_string()),
        });
    }

    /// Signs in to a server for the accounts that need it.
    pub fn mcp_sign_in(&mut self, row: &Row) {
        let targets: Vec<Value> = row
            .chips
            .iter()
            .filter(|(_, s)| s.state == "needs-sign-in")
            .map(|(a, _)| json!({ "provider": a.provider, "accountId": a.account_id }))
            .collect();
        self.settings.pages.connectors.mcp.signing_in.push(row.name.clone());
        let name = row.name.clone();
        request(self, format!("mcp/sign-in/{name}"), "mcp:signIn", json!([row.name, targets]), move |s, answer| {
            if let Err(e) = answer {
                s.settings.pages.connectors.mcp.error = Some(e.to_string());
            }
            s.settings.pages.connectors.mcp.signing_in.retain(|n| *n != name);
            read(s);
        });
    }

    pub fn mcp_cancel_sign_in(&mut self, name: &str) {
        self.settings.pages.connectors.mcp.signing_in.retain(|n| n != name);
        request(self, format!("mcp/cancel/{name}"), "mcp:cancelSignIn", json!([name]), |s, answer| {
            if let Err(e) = answer {
                s.settings.pages.connectors.mcp.error = Some(e.to_string());
            }
        });
    }
}

fn card(look: Look, rows: Vec<El>) -> El {
    let t = look.t;
    let mut c = col().w_full().radius(RADIUS_CARD).border(1.0, t.line).fill(t.surface).clip_rounded(RADIUS_CARD);
    for (i, r) in rows.into_iter().enumerate() {
        if i > 0 {
            c = c.child(el().h(1.0).w_full().fill(t.line));
        }
        c = c.child(r);
    }
    c
}

fn label(look: Look, words: &str) -> El {
    text(words).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink3).px(4.0)
}

fn sign_in_row(look: Look, model: &Model, r: &Row) -> El {
    let t = look.t;
    let busy = model.signing_in.contains(&r.name);
    let (row_c, name) = (r.clone(), r.name.clone());
    let action = if busy {
        Button::new(format!("settings/mcp/cancel/{}", r.name), "Cancel")
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .on_press(move |s: &mut State, _: &mut Tx| s.mcp_cancel_sign_in(&name))
            .build(look)
    } else {
        Button::new(format!("settings/mcp/sign-in/{}", r.name), "Sign in")
            .size(Size::Sm)
            .on_press(move |s: &mut State, _: &mut Tx| s.mcp_sign_in(&row_c))
            .build(look)
    };
    row()
        .key(format!("settings/mcp/attention/{}", r.name))
        .w_full()
        .min_h(56.0)
        .px(16.0)
        .py(10.0)
        .gap(12.0)
        .center_y()
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(&r.name).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).truncate())
                .child(
                    text(if busy { SIGNING_IN.to_string() } else { transport_line(r) })
                        .font(look.ui(weight(TEXT_12, REGULAR)))
                        .color(t.ink3)
                        .truncate(),
                ),
        )
        .child(action)
}

fn server_row(look: Look, model: &Model, r: &Row) -> El {
    let t = look.t;
    let open = model.open.as_deref() == Some(r.name.as_str());
    let name = r.name.clone();
    let head = row()
        .key(format!("settings/mcp/server/{}", r.name))
        .role("button")
        .label(r.name.as_str())
        .expanded(open)
        .focusable(true)
        .no_window_drag()
        .w_full()
        .min_h(56.0)
        .px(16.0)
        .py(10.0)
        .gap(12.0)
        .center_y()
        .hover(t.hover)
        .on_press(move |s: &mut State| {
            let m = &mut s.settings.pages.connectors.mcp;
            m.open = if m.open.as_deref() == Some(name.as_str()) { None } else { Some(name.clone()) };
        })
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(&r.name).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).truncate())
                .child(text(transport_line(r)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate()),
        )
        .child(text(summary(r)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap())
        .child(icons::glyph(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, IconSize::S16, t.ink4));
    let chips = open.then(|| {
        col().w_full().px(16.0).pb(10.0).children(r.chips.iter().map(|(account, s)| {
            let on = s.state != "disabled";
            let (a, n) = (account.clone(), r.name.clone());
            row()
                .w_full()
                .min_h(36.0)
                .gap(12.0)
                .center_y()
                .child(
                    col()
                        .grow(1.0)
                        .min_w(0.0)
                        .child(text(super::catalog::account_name(account)).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).truncate())
                        .child(
                            text(chip_line(account, s))
                                .font(look.ui(weight(TEXT_12, REGULAR)))
                                .color(if s.state == "failed" { t.red_ink } else { t.ink3 })
                                .truncate(),
                        ),
                )
                .child(toggle(
                    look,
                    format!("settings/mcp/toggle/{}/{}", r.name, account.key()),
                    &format!("{} for {}", r.name, account.label),
                    on,
                    move |s| s.mcp_toggle(&a, &n, !on),
                ))
        }))
    });
    col().w_full().child(head).children(chips)
}

/// The tab's servers, under the Connectors title and switch.
pub fn view(look: Look, s: &State) -> El {
    let t = look.t;
    let model = &s.settings.pages.connectors.mcp;
    let checking = (model.checks.is_none() && model.error.is_none()) || !model.checking.is_empty();
    let checks = model.checks.clone().unwrap_or_default();
    let (attention, user, other) = group(&checks);
    let own: Vec<&Row> = attention.iter().filter(|r| r.editable).collect();
    let outside_attention: Vec<&Row> = attention.iter().filter(|r| !r.editable).collect();
    let outside_count = outside_attention.len() + other.iter().map(|(_, rows)| rows.len()).sum::<usize>();
    let status = match (checking, model.checked_at) {
        (true, _) => " Checking…".to_string(),
        (false, Some(at)) => checked_ago(at, model.now),
        (false, None) => String::new(),
    };
    let intro = format!("{MCP_INTRO} {}. Add new servers in Connectors.{status}", s.settings_this_mac());
    let refresh = IconButton::new("settings/mcp/refresh", &icons::REFRESH, "Refresh")
        .size(IconSide::S32)
        .disabled(checking)
        .on_press(|s: &mut State, _: &mut Tx| s.mcp_refresh())
        .build(look);
    let mut body = col().w_full().mt(24.0).gap(24.0);
    if let Some(e) = &model.error {
        body = body.child(inline_error(look, e, 13.0));
    }
    let problems: Vec<&Check> = checks.iter().filter(|c| c.problem.is_some()).collect();
    if !problems.is_empty() {
        body = body.child(col().w_full().gap(4.0).children(problems.iter().map(|c| {
            text(format!("{} · {}: {}", provider_name(&c.account.provider), c.account.label, c.problem.clone().unwrap_or_default()))
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink3)
                .w_full()
                .wrap()
        })));
    }
    if !own.is_empty() {
        body = body.child(
            col()
                .w_full()
                .gap(8.0)
                .child(label(look, &format!("{MCP_NEEDS_SIGN_IN} · {}", own.len())))
                .child(card(look, own.iter().map(|r| sign_in_row(look, model, r)).collect())),
        );
    }
    if !user.is_empty() {
        body = body.child(
            col()
                .w_full()
                .gap(8.0)
                .child(label(look, &format!("{MCP_YOUR_SERVERS} · {}", user.len())))
                .child(card(look, user.iter().map(|r| server_row(look, model, r)).collect())),
        );
    }
    if outside_count > 0 {
        let open = model.other_open;
        let header = row()
            .key("settings/mcp/outside")
            .role("button")
            .label(MCP_OUTSIDE)
            .expanded(open)
            .focusable(true)
            .no_window_drag()
            .w_full()
            .min_h(48.0)
            .px(16.0)
            .gap(12.0)
            .center_y()
            .hover(t.hover)
            .on_press(move |s: &mut State| s.settings.pages.connectors.mcp.other_open = !open)
            .child(text(format!("{MCP_OUTSIDE} · {outside_count}")).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).grow(1.0))
            .child(icons::glyph(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, IconSize::S16, t.ink4));
        let mut boxed = col().w_full().radius(RADIUS_CARD).border(1.0, t.line).fill(t.surface).clip_rounded(RADIUS_CARD).child(header);
        if open {
            let mut inner = col()
                .w_full()
                .px(16.0)
                .pt(12.0)
                .pb(16.0)
                .gap(12.0)
                .child(text(MCP_OUTSIDE_NOTE).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).w_full().wrap());
            for (source, rows) in &other {
                let attn: Vec<El> = outside_attention
                    .iter()
                    .filter(|r| r.source.as_deref() == Some(source.as_str()))
                    .map(|r| sign_in_row(look, model, r))
                    .collect();
                inner = inner.child(
                    col()
                        .w_full()
                        .gap(6.0)
                        .child(text(source).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3))
                        .child(card(look, attn.into_iter().chain(rows.iter().map(|r| server_row(look, model, r))).collect())),
                );
            }
            boxed = boxed.child(inner);
        }
        body = body.child(boxed);
    }
    if model.checks.is_some() && attention.is_empty() && user.is_empty() && other.is_empty() && problems.is_empty() {
        body = body.child(
            col()
                .key("settings/mcp/empty")
                .w_full()
                .px(24.0)
                .py(24.0)
                .gap(4.0)
                .center()
                .radius(RADIUS_CARD)
                .border(1.0, t.line)
                .fill(t.surface)
                .child(text(MCP_EMPTY_TITLE).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(text(MCP_EMPTY_BODY).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)),
        );
    }
    col()
        .key("settings/mcp")
        .w_full()
        .mt(24.0)
        .child(
            row()
                .w_full()
                .gap(16.0)
                .center_y()
                .justify_between()
                .child(text(intro).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).grow(1.0).min_w(0.0).wrap())
                .child(refresh),
        )
        .child(body)
}
