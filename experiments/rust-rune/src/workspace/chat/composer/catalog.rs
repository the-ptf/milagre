//! The providers and models the picker offers until a host reports its own: `PROVIDERS` and the names in
//! `packages/shared/src/providers.mjs`, `MODEL_CATALOG` in `model-catalog.mjs` with its Grok, OpenCode, Antigravity and
//! Kiro entries, `capabilityFor`'s guesses, `contextWindowFor` and `effortFor`. Pi lists only what the computer's
//! Ollama and signed-in providers report, so its rows here are samples.
//!
//! Providers are ids, not [`crate::data::Provider`]: that enum knows the first four, and the picker shows all seven.

use rune::{Color, El, Icon};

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
    pub fast_mode: bool,
    pub ultracode: bool,
    pub context: Option<f64>,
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
    fast_mode: false,
    ultracode: false,
    context: None,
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
    pi("pi:ollama/qwen3-coder:30b", "qwen3-coder:30b", "Ollama", LEVELS),
    pi("pi:ollama/gpt-oss:20b", "gpt-oss:20b", "Ollama", LEVELS),
    pi("pi:anthropic/claude-sonnet-5-5", "claude-sonnet-5-5", "Anthropic", PI),
    pi("pi:openrouter/moonshotai/kimi-k3", "moonshotai/kimi-k3", "OpenRouter", PI),
    pi("pi:xai/grok-4.7", "grok-4.7", "xAI", PI),
    pi("pi:google/gemini-4-argon", "gemini-4-argon", "Google Gemini", PI),
    pi("pi:deepseek/deepseek-v4.1", "deepseek-v4.1", "DeepSeek", PI),
];

pub fn models_of(provider: &str) -> impl Iterator<Item = &'static ModelOption> + '_ {
    CATALOG.iter().filter(move |model| model.provider == provider)
}

pub fn find(id: &str) -> Option<&'static ModelOption> {
    CATALOG.iter().find(|model| model.id == id)
}

/// The model a provider starts on (`resolveModel`): its first.
pub fn recommended(provider: &str) -> &'static ModelOption {
    models_of(provider).next().unwrap_or(&CATALOG[7])
}

/// `effortFor`: keeps the chosen effort when the model takes it, else high, else the middle level.
pub fn effort_for(model: &ModelOption, effort: Option<&str>) -> Option<&'static str> {
    let efforts = model.efforts;
    if efforts.is_empty() {
        return None;
    }
    effort
        .and_then(|effort| efforts.iter().find(|level| **level == effort).copied())
        .or_else(|| efforts.iter().find(|level| **level == "high").copied())
        .or_else(|| efforts.get(efforts.len() / 2).copied())
}

/// A Kiro multiplier as the picker prints it ("2×", "1.3×").
pub fn credits_label(credits: f64) -> String {
    if credits.fract() == 0.0 { format!("{credits:.0}\u{d7}") } else { format!("{credits}\u{d7}") }
}

/// The models whose name, id or description holds `query`, case-insensitively.
pub fn search(provider: &str, query: &str) -> Vec<&'static ModelOption> {
    let needle = query.trim().to_lowercase();
    models_of(provider)
        .filter(|model| {
            needle.is_empty()
                || model.name.to_lowercase().contains(&needle)
                || model.id.to_lowercase().contains(&needle)
                || model.description.to_lowercase().contains(&needle)
        })
        .collect()
}
