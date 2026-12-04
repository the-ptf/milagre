//! The providers and models the picker offers until a host reports its own: `PROVIDERS` and the names in
//! `packages/shared/src/providers.mjs`, `MODEL_CATALOG` in `model-catalog.mjs` with its Grok, OpenCode, Antigravity and
//! Kiro entries, `capabilityFor`'s guesses, `contextWindowFor` and `effortFor`. Pi lists only what the computer's
//! Ollama and signed-in providers report, so its rows here are samples. A computer's `agent:models` replaces a
//! provider's rows here with what its CLI reports ([`merge`]).
//!
//! Providers are ids, not [`crate::data::Provider`]: that enum knows the first four, and the picker shows all seven.

use std::collections::HashSet;
use std::sync::{Arc, Mutex, OnceLock};

use rune::{Color, El, Icon};

use crate::data::{AgentModels, ReportedModel};
use crate::icons;
use crate::logic::identity::capabilities::provider_capabilities;

/// Picker order.
pub const PROVIDERS: [&str; 7] = ["codex", "claude", "antigravity", "kiro", "grok", "opencode", "pi"];

/// The provider a Chat without one runs on.
pub const DEFAULT_PROVIDER: &str = "claude";

pub fn provider_name(id: &str) -> &'static str {
    match id {
        "codex" => "Codex",
        "antigravity" => "Antigravity",
        "kiro" => "Kiro",
        "grok" => "Grok",
        "opencode" => "OpenCode",
        "pi" => "Pi",
        _ => "Claude",
    }
}

/// The provider id the picker knows for a stored one: Ollama's Chats became Pi's, an unknown one is Claude.
pub fn provider_id(stored: Option<&str>) -> &'static str {
    match stored {
        Some("ollama") => "pi",
        Some(id) => PROVIDERS.into_iter().find(|known| *known == id).unwrap_or(DEFAULT_PROVIDER),
        None => DEFAULT_PROVIDER,
    }
}

/// The provider's mark at `size`: the four coloured logos as drawn, the monochrome ones in `ink`.
pub fn logo(id: &str, size: f32, ink: Color) -> El {
    let (icon, mono): (&'static Icon, bool) = match id {
        "codex" => (&icons::LOGO_CODEX, false),
        "antigravity" => (&icons::LOGO_ANTIGRAVITY, false),
        "kiro" => (&icons::LOGO_KIRO, false),
        "grok" => (&icons::LOGO_GROK_MONO, true),
        "opencode" => (&icons::LOGO_OPENCODE_MONO, true),
        "pi" => (&icons::LOGO_PI_MONO, true),
        _ => (&icons::LOGO_CLAUDE, false),
    };
    let mark = rune::icon(icon, size);
    if mono { mark.color(ink) } else { mark }
}

/// The provider's monochrome mark at `size` in `ink`, as the picker's rail draws it.
pub fn logo_mono(id: &str, size: f32, ink: Color) -> El {
    let icon: &'static Icon = match id {
        "codex" => &icons::LOGO_CODEX_MONO,
        "antigravity" => &icons::LOGO_ANTIGRAVITY_MONO,
        "kiro" => &icons::LOGO_KIRO_MONO,
        "grok" => &icons::LOGO_GROK_MONO,
        "opencode" => &icons::LOGO_OPENCODE_MONO,
        "pi" => &icons::LOGO_PI_MONO,
        _ => &icons::LOGO_CLAUDE_MONO,
    };
    rune::icon(icon, size).color(ink)
}

/// Whether a running turn takes a follow-up (`capabilities.steer`).
pub fn can_steer(provider: &str) -> bool {
    match provider {
        "opencode" | "pi" => true,
        "grok" => false,
        other => provider_capabilities(Some(other)).steer,
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ModelOption {
    pub provider: &'static str,
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    /// The heading a provider with several sources groups its models under ("OpenCode Zen", "Ollama").
    pub group: Option<&'static str>,
    /// Kiro's rate multiplier.
    pub credits: Option<f64>,
    pub efforts: &'static [&'static str],
    pub default_effort: Option<&'static str>,
    pub fast_mode: bool,
    pub ultracode: bool,
    pub context: Option<f64>,
    /// A model running on this computer (Pi's Ollama ones): its window always shows.
    pub local: bool,
}

const CODEX: &[&str] = &["low", "medium", "high"];
const MODERN: &[&str] = &["low", "medium", "high", "xhigh", "max"];
const LEGACY: &[&str] = &["low", "medium", "high", "max"];
const LEVELS: &[&str] = &["low", "medium", "high"];
const KIRO_GPT: &[&str] = &["none", "low", "medium", "high", "xhigh", "max"];
const GROK: &[&str] = &["low", "medium", "high", "xhigh"];
const DEEPSEEK: &[&str] = &["low", "high", "max"];
const PI: &[&str] = &["minimal", "low", "medium", "high", "xhigh", "max"];

const BASE: ModelOption = ModelOption {
    provider: DEFAULT_PROVIDER,
    id: "",
    name: "",
    description: "",
    group: None,
    credits: None,
    efforts: &[],
    default_effort: None,
    fast_mode: false,
    ultracode: false,
    context: None,
    local: false,
};

const fn codex(id: &'static str, name: &'static str, description: &'static str) -> ModelOption {
    ModelOption { provider: "codex", id, name, description, efforts: CODEX, fast_mode: true, context: Some(272_000.0), ..BASE }
}

const fn claude(id: &'static str, name: &'static str, description: &'static str, modern: bool, fast: bool, big: bool) -> ModelOption {
    ModelOption {
        provider: "claude",
        id,
        name,
        description,
        efforts: if modern { MODERN } else { LEGACY },
        fast_mode: fast,
        ultracode: modern,
        context: Some(if big { 1_000_000.0 } else { 200_000.0 }),
        ..BASE
    }
}

const fn family(id: &'static str, name: &'static str, description: &'static str) -> ModelOption {
    ModelOption { provider: "antigravity", id, name, description, efforts: LEVELS, context: Some(1_048_576.0), ..BASE }
}

const fn kiro(
    id: &'static str,
    name: &'static str,
    description: &'static str,
    credits: f64,
    efforts: &'static [&'static str],
) -> ModelOption {
    ModelOption { provider: "kiro", id, name, description, credits: Some(credits), efforts, ..BASE }
}

const fn grok(id: &'static str, name: &'static str, description: &'static str, efforts: &'static [&'static str]) -> ModelOption {
    ModelOption { provider: "grok", id, name, description, efforts, context: Some(256_000.0), ..BASE }
}

const fn opencode(id: &'static str, name: &'static str, efforts: &'static [&'static str]) -> ModelOption {
    ModelOption { provider: "opencode", id, name, group: Some("OpenCode Zen"), efforts, context: Some(200_000.0), ..BASE }
}

const fn pi(id: &'static str, name: &'static str, group: &'static str, efforts: &'static [&'static str]) -> ModelOption {
    ModelOption { provider: "pi", id, name, group: Some(group), efforts, ..BASE }
}

const fn ollama(id: &'static str, name: &'static str, context: f64) -> ModelOption {
    ModelOption { local: true, context: Some(context), ..pi(id, name, "Ollama", LEVELS) }
}

/// Every model the picker offers, each provider's recommended one first.
pub const CATALOG: [ModelOption; 35] = [
    codex("gpt-6.1-sol", "GPT-6.1-Sol", "Latest generation workhorse model"),
    codex("gpt-6-astra", "GPT-6-Astra", "Frontier intelligence for the most demanding work"),
    codex("gpt-6-sol", "GPT-6-Sol", "Previous generation workhorse model"),
    codex("gpt-6-luna", "GPT-6-Luna", "Fast and affordable model for easier tasks"),
    codex("gpt-5.6-sol", "GPT-5.6-Sol", "Older generation workhorse model"),
    codex("gpt-5.6-luna", "GPT-5.6-Luna", "Older fast and efficient model"),
    codex("gpt-5.5", "GPT-5.5", "Legacy coding model"),
    claude("claude-opus-5-5", "Opus 5.5", "For complex work and everyday tasks", true, true, true),
    claude("claude-fable-5-1", "Fable 5.1", "For your toughest challenges", true, false, true),
    claude("claude-sonnet-5-5", "Sonnet 5.5", "Most efficient for simpler tasks", true, false, true),
    ModelOption {
        provider: "claude",
        id: "claude-haiku-4-5",
        name: "Haiku 4.5",
        description: "Fastest for quick answers",
        context: Some(200_000.0),
        ..BASE
    },
    claude("claude-opus-5", "Opus 5", "Best for everyday, complex tasks", true, true, true),
    claude("claude-opus-4-8", "Opus 4.8", "Best for everyday, complex tasks", false, true, true),
    claude("claude-sonnet-4-6", "Sonnet 4.6", "Efficient for routine tasks", false, false, false),
    family("gemini-4-argon", "Gemini 4 Argon", "For complex work"),
    family("gemini-3.8-flash", "Gemini 3.8 Flash", "Fast"),
    kiro("kiro:auto", "Auto", "Models chosen by task for optimal usage and consistent quality", 1.0, &[]),
    kiro("kiro:claude-opus-5.5", "Claude Opus 5.5", "Claude Opus 5.5 model with 1M context window", 2.0, MODERN),
    kiro("kiro:claude-sonnet-5.5", "Claude Sonnet 5.5", "Claude Sonnet 5.5 model with 1M context window", 1.3, MODERN),
    kiro("kiro:claude-haiku-4.5", "Claude Haiku 4.5", "The latest Claude Haiku model", 0.4, &[]),
    kiro("kiro:gpt-5.6-sol", "GPT 5.6 Sol", "OpenAI GPT 5.6 Sol with 1M context window", 4.4, KIRO_GPT),
    kiro("kiro:gpt-5.6-luna", "GPT 5.6 Luna", "OpenAI GPT 5.6 Luna with 1M context window", 0.6, KIRO_GPT),
    grok("grok:grok-4.7", "Grok 4.7", "The latest frontier model", GROK),
    grok("grok:grok-4.7-build-fast", "Grok 4.7 Fast", "Fast variant at twice the price", GROK),
    grok("grok:grok-4.6", "Grok 4.6", "", GROK),
    grok("grok:grok-4.5", "Grok 4.5", "", LEVELS),
    opencode("opencode:opencode/big-pickle", "Big Pickle", &[]),
    opencode("opencode:opencode/deepseek-v4.1-flash-free", "DeepSeek V4.1 Flash Free", DEEPSEEK),
    ollama("pi:ollama/qwen3-coder:30b", "qwen3-coder:30b", 262_144.0),
    ollama("pi:ollama/gpt-oss:20b", "gpt-oss:20b", 131_072.0),
    pi("pi:anthropic/claude-sonnet-5-5", "claude-sonnet-5-5", "Anthropic", PI),
    pi("pi:openrouter/moonshotai/kimi-k3", "moonshotai/kimi-k3", "OpenRouter", PI),
    pi("pi:xai/grok-4.7", "grok-4.7", "xAI", PI),
    pi("pi:google/gemini-4-argon", "gemini-4-argon", "Google Gemini", PI),
    pi("pi:deepseek/deepseek-v4.1", "deepseek-v4.1", "DeepSeek", PI),
];

/// One copy of each name a computer reports, so a reported model reads like a catalog one; the set only grows by
/// the distinct names and effort lists the computers report.
fn intern(text: &str) -> &'static str {
    static NAMES: OnceLock<Mutex<HashSet<&'static str>>> = OnceLock::new();
    let mut names = NAMES.get_or_init(Default::default).lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(name) = names.get(text) {
        return name;
    }
    let name: &'static str = Box::leak(text.to_owned().into_boxed_str());
    names.insert(name);
    name
}

fn intern_list(list: &[Arc<str>]) -> &'static [&'static str] {
    static LISTS: OnceLock<Mutex<HashSet<&'static [&'static str]>>> = OnceLock::new();
    let names: Vec<&'static str> = list.iter().map(|name| intern(name)).collect();
    let mut lists = LISTS.get_or_init(Default::default).lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(found) = lists.get(names.as_slice()) {
        return found;
    }
    let leaked: &'static [&'static str] = Box::leak(names.into_boxed_slice());
    lists.insert(leaked);
    leaked
}

fn reported(provider: &'static str, model: &ReportedModel) -> ModelOption {
    ModelOption {
        provider,
        id: intern(&model.id),
        name: intern(&model.name),
        description: intern(&model.description),
        group: model.group.as_deref().map(intern),
        credits: model.credits.filter(|credits| *credits != 0.0),
        efforts: intern_list(&model.efforts),
        default_effort: model.default_effort.as_deref().map(intern),
        fast_mode: model.fast_mode,
        ultracode: model.ultracode,
        context: context_window_for(provider, &model.id, model.context_window.filter(|size| *size > 0.0)),
        local: model.local,
    }
}

/// `mergeModels(reported, MODEL_CATALOG)` with `capabilitiesFrom`: per provider in picker order, its reported models
/// (the recommended ones first) or, when it reported none, the catalog's.
pub fn merge(reports: &AgentModels) -> Vec<ModelOption> {
    PROVIDERS
        .into_iter()
        .flat_map(|provider| {
            let list = reports.iter().find(|(id, _)| &**id == provider).map(|(_, list)| list.as_slice()).unwrap_or_default();
            if list.is_empty() {
                return CATALOG.iter().filter(|model| model.provider == provider).copied().collect::<Vec<_>>();
            }
            let first = list.iter().filter(|model| model.recommended);
            first.chain(list.iter().filter(|model| !model.recommended)).map(|model| reported(provider, model)).collect()
        })
        .collect()
}

pub fn models_of<'a>(models: &'a [ModelOption], provider: &'a str) -> impl Iterator<Item = &'a ModelOption> + 'a {
    models.iter().filter(move |model| model.provider == provider)
}

pub fn find<'a>(models: &'a [ModelOption], id: &str) -> Option<&'a ModelOption> {
    models.iter().find(|model| model.id == id)
}

/// The model a provider starts on (`resolveModel`): its first, or the catalog's Claude default.
pub fn recommended<'a>(models: &'a [ModelOption], provider: &str) -> &'a ModelOption {
    models.iter().find(|model| model.provider == provider).unwrap_or(&CATALOG[7])
}

/// `effortFor`: keeps the chosen effort when the model takes it, else its default, else high, else the middle level.
pub fn effort_for(model: &ModelOption, effort: Option<&str>) -> Option<&'static str> {
    let efforts = model.efforts;
    if efforts.is_empty() {
        return None;
    }
    let taken = |wanted: Option<&str>| wanted.and_then(|wanted| efforts.iter().find(|level| **level == wanted).copied());
    taken(effort)
        .or_else(|| taken(model.default_effort))
        .or_else(|| taken(Some("high")))
        .or_else(|| efforts.get(efforts.len() / 2).copied())
}

/// A Kiro multiplier as the picker prints it ("2×", "1.3×").
pub fn credits_label(credits: f64) -> String {
    if credits.fract() == 0.0 { format!("{credits:.0}\u{d7}") } else { format!("{credits}\u{d7}") }
}

/// The models whose name, id or description holds `query`, case-insensitively.
pub fn search<'a>(models: &'a [ModelOption], provider: &'a str, query: &str) -> Vec<&'a ModelOption> {
    let needle = query.trim().to_lowercase();
    models_of(models, provider)
        .filter(|model| format!("{} {} {}", model.name, model.id, model.group.unwrap_or_default()).to_lowercase().contains(&needle))
        .collect()
}

/// `contextWindowFor`: Pi and OpenCode as reported, Grok's 256K default, Claude's 200K models by id and 1M for the
/// rest, Codex's 272K and Gemini's 1M.
fn context_window_for(provider: &str, id: &str, reported: Option<f64>) -> Option<f64> {
    let claude_200k = ["claude-3-", "claude-haiku-4", "claude-sonnet-4"].iter().any(|prefix| id.starts_with(prefix))
        || id.strip_prefix("claude-opus-4").is_some_and(|rest| {
            rest.is_empty() || (rest.len() == 2 && rest.as_bytes()[0] == b'-' && (b'0'..=b'6').contains(&rest.as_bytes()[1]))
        });
    match provider {
        "pi" | "opencode" => reported,
        "grok" => reported.or(Some(256_000.0)),
        "claude" => Some(if claude_200k { 200_000.0 } else { 1_000_000.0 }),
        "codex" => Some(272_000.0),
        _ => id.starts_with("gemini").then_some(1_048_576.0),
    }
}
