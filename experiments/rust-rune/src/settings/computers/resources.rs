//! Memory and disk rows (`ComputerResources.tsx`, `computer-resources.ts`): each computer's free memory and disk with
//! Milagre's share marked, and What Milagre uses when a row opens.

use rune::{El, col, el, row, text};
use serde_json::Value;

use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_INLINE;
use crate::theme::typography::{REGULAR, SEMIBOLD, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};

pub const BREAKDOWN_TITLE: &str = "What Milagre uses";
pub const MEASURING: &str = "Measuring Milagre's folders";
pub const UNREADABLE: &str = "Couldn't read this computer's memory and disk.";
pub const CLEANUP_BUTTON: &str = "Clean up worktrees…";
const PART_OPACITY: [f32; 6] = [1.0, 0.7, 0.5, 0.35, 0.22, 0.14];
const LOW_SHARE: f64 = 0.1;

fn format(bytes: f64, unit: f64) -> String {
    let units = ["KB", "MB", "GB", "TB"];
    let mut value = bytes.max(0.0) / unit;
    let mut index = 0;
    while value >= unit && index < units.len() - 1 {
        value /= unit;
        index += 1;
    }
    let mut rounded = if value >= 100.0 { value.round() } else { (value * 10.0).round() / 10.0 };
    if rounded >= unit && index < units.len() - 1 {
        index += 1;
        rounded = (value / unit * 10.0).round() / 10.0;
    }
    format!("{rounded} {}", units[index])
}

pub fn format_memory(bytes: f64) -> String {
    format(bytes, 1024.0)
}

pub fn format_disk(bytes: f64) -> String {
    format(bytes, 1000.0)
}

/// `computerPlatformLabel`.
pub fn platform_label(platform: Option<&str>) -> &'static str {
    match platform {
        Some("darwin") => "This Mac",
        Some("linux") => "This Linux",
        Some("win32") => "This Windows",
        _ => "This computer",
    }
}

fn part_label(kind: &str, count: u64) -> Option<String> {
    let agents = |name: &str| if count > 0 { format!("{name} · {count} agent{}", if count == 1 { "" } else { "s" }) } else { name.into() };
    let counted = |name: &str| if count > 0 { format!("{name} · {count}") } else { name.into() };
    Some(match kind {
        "claude" => agents("Claude"),
        "codex" => agents("Codex"),
        "antigravity" => agents("Antigravity"),
        "kiro" => agents("Kiro"),
        "grok" => agents("Grok"),
        "opencode" => agents("OpenCode"),
        "pi" => agents("Pi"),
        "terminals" => counted("Terminals"),
        "app" => "Milagre app".into(),
        "worktrees" => counted("Worktrees"),
        "chats" => "Chat history".into(),
        "checkpoints" => "Checkpoints".into(),
        "agents" => "Agent tools".into(),
        "browser" => "Browser data".into(),
        "speech" => "Speech models".into(),
        "designs" => "Designs".into(),
        "caches" => "Caches".into(),
        "data" => "Other app data".into(),
        _ => return None,
    })
}

/// One slice of Milagre's share.
#[derive(Clone, Debug, PartialEq)]
pub struct GaugePart {
    pub label: String,
    pub value: String,
    pub share: f32,
}

/// `ResourceGauge`.
#[derive(Clone, Debug, PartialEq)]
pub struct Gauge {
    pub memory: bool,
    pub free: String,
    pub of: String,
    pub low: bool,
    pub measuring: bool,
    pub refreshing: bool,
    /// Milagre's, everything else in use, and free.
    pub shares: (f32, f32, f32),
    pub tooltip: String,
    pub parts: Vec<GaugePart>,
}

fn shares(total: f64, available: f64, milagre: Option<f64>) -> (f64, f64, f64) {
    if total <= 0.0 {
        return (0.0, 0.0, 1.0);
    }
    let free = available.clamp(0.0, total);
    let ours = milagre.unwrap_or(0.0).max(0.0).min(total - free);
    (ours / total, (total - free - ours) / total, free / total)
}

fn parts(value: Option<&Value>, milagre_share: f64, format: fn(f64) -> String) -> Vec<GaugePart> {
    let mut known: Vec<(String, f64)> = value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|part| {
            let bytes = part.get("bytes")?.as_f64().filter(|b| b.is_finite() && *b > 0.0)?;
            let label = part_label(part.get("kind")?.as_str()?, part.get("count").and_then(Value::as_u64).unwrap_or(0))?;
            Some((label, bytes))
        })
        .collect();
    let sum: f64 = known.iter().map(|(_, bytes)| bytes).sum();
    if sum <= 0.0 {
        return Vec::new();
    }
    known.sort_by(|a, b| b.1.total_cmp(&a.1));
    known.into_iter().map(|(label, bytes)| GaugePart { label, value: format(bytes), share: (bytes / sum * milagre_share) as f32 }).collect()
}

/// `resourceGauges`: memory and disk for one answer, or `None` when it isn't one this version can read.
pub fn gauges(resources: &Value) -> Option<(Gauge, Option<Gauge>)> {
    let memory = resources.get("memory")?;
    let total = memory.get("total")?.as_f64()?;
    let available = memory.get("available")?.as_f64()?;
    let milagre = match memory.get("milagre") {
        None | Some(Value::Null) => None,
        Some(value) => Some(value.as_f64()?),
    };
    let s = shares(total, available, milagre);
    let memory_gauge = Gauge {
        memory: true,
        free: format_memory(available),
        of: format!("free of {}", format_memory(total)),
        low: total > 0.0 && available / total < LOW_SHARE,
        measuring: false,
        refreshing: false,
        shares: (s.0 as f32, s.1 as f32, s.2 as f32),
        tooltip: match milagre {
            None => format!("Other apps {}", format_memory(total - available)),
            Some(m) => format!("Milagre {} · Other apps {}", format_memory(m), format_memory(s.1 * total)),
        },
        parts: parts(memory.get("parts"), s.0, format_memory),
    };
    let disk = resources
        .get("disk")
        .filter(|d| d.get("total").and_then(Value::as_f64).is_some() && d.get("available").and_then(Value::as_f64).is_some());
    let Some(disk) = disk else { return Some((memory_gauge, None)) };
    let total = disk["total"].as_f64().unwrap_or(0.0);
    let available = disk["available"].as_f64().unwrap_or(0.0);
    let milagre = disk.get("milagre").and_then(Value::as_f64);
    let s = shares(total, available, milagre);
    let measuring = milagre.is_none();
    let disk_gauge = Gauge {
        memory: false,
        free: format_disk(available),
        of: format!("free of {}", format_disk(total)),
        low: total > 0.0 && available / total < LOW_SHARE,
        measuring,
        refreshing: !measuring && disk.get("measuring") == Some(&Value::Bool(true)),
        shares: (s.0 as f32, s.1 as f32, s.2 as f32),
        tooltip: if measuring {
            MEASURING.into()
        } else {
            format!("Milagre {} · Everything else {}", format_disk(milagre.unwrap_or(0.0)), format_disk(s.1 * total))
        },
        parts: parts(disk.get("parts"), s.0, format_disk),
    };
    Some((memory_gauge, Some(disk_gauge)))
}

/// One computer's row as the list shows it.
#[derive(Clone, Debug, PartialEq)]
pub struct ResourceComputer {
    /// The computer its memory and disk are read on: [`crate::data::LOCAL`] for this one.
    pub id: String,
    pub name: String,
    pub detail: String,
    pub online: bool,
    pub seen: Option<String>,
}

/// What a computer's `computer:resources:read` answered.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ResourceRead {
    pub resources: Option<Value>,
    pub error: Option<String>,
}

fn opacity(index: usize) -> f32 {
    PART_OPACITY[index.min(PART_OPACITY.len() - 1)]
}

fn bar(look: Look, gauge: &Gauge, open: bool) -> El {
    let t = look.t;
    let (milagre, other, _) = gauge.shares;
    let mut bar = row().h(4.0).w_full().gap(1.0).radius(2.0).fill(t.inset).clip_rounded(2.0).help(gauge.tooltip.clone());
    if open && !gauge.parts.is_empty() {
        for (i, part) in gauge.parts.iter().enumerate() {
            bar = bar.child(el().h_full().w_frac(part.share).fill(t.accent.alpha(opacity(i))));
        }
    } else {
        bar = bar.child(el().h_full().w_frac(milagre).radius(2.0).fill(t.accent));
    }
    let kind = if gauge.memory { "Memory" } else { "Disk" };
    bar.child(el().h_full().w_frac(other).radius(2.0).fill(if gauge.low { t.orange } else { t.ink4 }))
        .role("meter")
        .label(format!("{kind} in use. {}", gauge.tooltip))
}

fn meter(look: Look, gauge: &Gauge, open: bool) -> El {
    let t = look.t;
    let icon = if gauge.memory { &icons::RAM_MEMORY } else { &icons::HARD_DRIVE };
    let busy = (gauge.measuring || gauge.refreshing).then(|| icons::glyph(&icons::LOADING_03, IconSize::S14, t.ink3).help(MEASURING));
    col()
        .w(0.0)
        .grow(1.0)
        .min_w(0.0)
        .gap(6.0)
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(icons::glyph(icon, IconSize::S16, if gauge.low { t.orange_ink } else { t.ink2 }))
                .child(text(gauge.free.clone()).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(if gauge.low {
                    t.orange_ink
                } else {
                    t.ink
                }))
                .child(text(gauge.of.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).grow(1.0).min_w(0.0).truncate())
                .children(busy),
        )
        .child(bar(look, gauge, open))
}

fn breakdown(look: Look, gauge: Option<&Gauge>, cleanup: bool) -> El {
    let t = look.t;
    let cell = col().w(0.0).grow(1.0).min_w(0.0).gap(6.0);
    let Some(gauge) = gauge else { return cell };
    let clean = cleanup.then(|| {
        Button::new(format!("settings/computers/cleanup/{}", if gauge.memory { "memory" } else { "disk" }), CLEANUP_BUTTON)
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .on_press(|s: &mut State, tx| s.computers_clean_up(tx))
            .build(look)
    });
    if gauge.measuring {
        return cell
            .child(text(format!("{MEASURING}…")).font(look.ui(TEXT_12)).color(t.ink3))
            .children(clean.map(|b| row().mt(4.0).child(b)));
    }
    let list = gauge.parts.iter().enumerate().map(|(i, part)| {
        row()
            .w_full()
            .gap(8.0)
            .center_y()
            .child(el().size(8.0, 8.0).radius(RADIUS_INLINE).fill(t.accent.alpha(opacity(i))).a11y_hidden())
            .child(text(part.label.clone()).font(look.ui(TEXT_12)).color(t.ink2).grow(1.0).min_w(0.0).truncate())
            .child(text(part.value.clone()).font(look.ui(TEXT_12)).color(t.ink))
    });
    cell.children(list).children(clean.map(|b| row().mt(4.0).child(b)))
}

fn who(look: Look, computer: &ResourceComputer, warning: Option<&str>) -> El {
    let t = look.t;
    let desktop = ["studio", "mini", "imac"].iter().any(|w| computer.name.to_lowercase().contains(w));
    let icon = if desktop { &icons::COMPUTER } else { &icons::LAPTOP };
    row()
        .w(130.0)
        .min_w(130.0)
        .gap(10.0)
        .center_y()
        .child(icons::glyph(icon, IconSize::S16, if computer.online { t.ink2 } else { t.ink4 }))
        .child(
            col()
                .min_w(0.0)
                .grow(1.0)
                .child(
                    text(computer.name.clone())
                        .font(look.ui(weight(TEXT_13, SEMIBOLD)))
                        .color(if computer.online { t.ink } else { t.ink2 })
                        .truncate(),
                )
                .child(
                    text(warning.unwrap_or(&computer.detail).to_string())
                        .font(look.ui(TEXT_12))
                        .color(if warning.is_some() { t.orange_ink } else { t.ink3 })
                        .truncate(),
                ),
        )
}

fn skeleton(look: Look, memory: bool) -> El {
    let t = look.t;
    col()
        .w(0.0)
        .grow(1.0)
        .gap(6.0)
        .a11y_hidden()
        .child(
            row()
                .gap(8.0)
                .center_y()
                .child(icons::glyph(if memory { &icons::RAM_MEMORY } else { &icons::HARD_DRIVE }, IconSize::S16, t.ink4))
                .child(el().h(12.0).w(96.0).radius(RADIUS_INLINE).fill(t.hover)),
        )
        .child(el().h(4.0).w_full().radius(2.0).fill(t.hover))
}

fn line(computer: &ResourceComputer) -> El {
    row().key(format!("settings/computers/resources/{}", computer.id)).w_full().px(16.0).py(12.0).gap(20.0).center_y()
}

fn older(error: &str) -> bool {
    let e = error.to_lowercase();
    e.contains("unknown")
        || e.contains("not available")
        || e.contains("not allowed")
        || e.contains("not supported")
        || e.contains("no handler")
}

/// One computer's row: offline, unreadable or reading, else its gauges and, open, What Milagre uses.
pub fn resource_row(look: Look, s: &State, computer: &ResourceComputer, read: Option<&ResourceRead>) -> El {
    let t = look.t;
    let open = s.settings.pages.computers.open.as_deref() == Some(computer.id.as_str());
    let parsed = read.and_then(|r| r.resources.as_ref()).map(gauges);
    let error = read.and_then(|r| r.error.clone());
    let unreadable = matches!(parsed, Some(None));
    let gauges = parsed.flatten();
    if !computer.online || (gauges.is_none() && (error.is_some() || unreadable)) {
        let said = if !computer.online {
            computer.seen.clone().unwrap_or_else(|| "Offline".into())
        } else if unreadable {
            UNREADABLE.into()
        } else if error.as_deref().is_some_and(older) {
            format!("Milagre on {} can't report memory and disk yet. Update it to see them.", computer.name)
        } else {
            format!("Couldn't read: {}", error.unwrap_or_default())
        };
        let row = line(computer)
            .child(who(look, computer, None))
            .child(text(said).font(look.ui(TEXT_12)).color(t.ink3).grow(1.0).min_w(0.0).truncate())
            .child(el().w(14.0));
        return if computer.online { row } else { row.opacity(0.7) };
    }
    let Some((memory, disk)) = gauges else {
        return line(computer)
            .child(who(look, computer, None))
            .child(skeleton(look, true))
            .child(skeleton(look, false))
            .child(el().w(14.0));
    };
    let id = computer.id.clone();
    let head = line(computer)
        .role("button")
        .label(format!("{}: {}", computer.name, BREAKDOWN_TITLE.to_lowercase()))
        .expanded(open)
        .focusable(true)
        .hover(t.hover)
        .on_press(move |s: &mut State| s.computers_toggle_row(&id))
        .child(who(look, computer, memory.low.then_some("Low on memory")))
        .child(meter(look, &memory, open))
        .child(disk.as_ref().map_or_else(|| el().w(0.0).grow(1.0), |d| meter(look, d, open)))
        .child(icons::glyph(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, IconSize::S14, t.ink3).w(14.0));
    let body = open.then(|| {
        row()
            .key(format!("settings/computers/breakdown/{}", computer.id))
            .w_full()
            .px(16.0)
            .pb(16.0)
            .pt(4.0)
            .gap(20.0)
            .child(el().w(130.0))
            .child(breakdown(look, Some(&memory), false))
            .child(breakdown(look, disk.as_ref(), true))
            .child(el().w(14.0))
    });
    let block = col().w_full().child(head).children(body);
    if open { block.fill(t.hover) } else { block }
}

/// Every computer's row, divided by lines.
pub fn list(look: Look, s: &State, computers: &[ResourceComputer]) -> Vec<El> {
    computers.iter().map(|computer| resource_row(look, s, computer, s.settings.pages.computers.resources.get(&computer.id))).collect()
}
