//! Pi's models as Milagre models (`@milagre/shared/pi-models`), Ollama's local models read from its API answers
//! (`ollama.cjs`), and the profile's `models.json` provider (`pi-profile.cjs`). Pure: the caller does the I/O.
use super::js::{js_number_text, number_of, to_fixed};
use serde_json::{json, Map, Value};

const PREFIX: &str = "pi:";
const LEGACY_PREFIX: &str = "ollama:";
/// Pi's provider for the computer's Ollama models.
pub const LOCAL_PROVIDER: &str = "ollama";
const LOCAL_EFFORTS: [&str; 3] = ["low", "medium", "high"];
const PI_LEVELS: [&str; 6] = ["minimal", "low", "medium", "high", "xhigh", "max"];
const DEFAULT_OLLAMA_URL: &str = "http://127.0.0.1:11434";
const GUESSED_CONTEXT: f64 = 32_768.0;
const MAX_OUTPUT_TOKENS: f64 = 16_384.0;

const LABELS: [(&str, &str); 25] = [
    ("ollama", "Ollama"),
    ("openrouter", "OpenRouter"),
    ("anthropic", "Anthropic"),
    ("openai", "OpenAI"),
    ("google", "Google Gemini"),
    ("google-vertex", "Google Vertex AI"),
    ("groq", "Groq"),
    ("xai", "xAI"),
    ("deepseek", "DeepSeek"),
    ("mistral", "Mistral"),
    ("cerebras", "Cerebras"),
    ("fireworks", "Fireworks"),
    ("together", "Together AI"),
    ("baseten", "Baseten"),
    ("nvidia", "NVIDIA NIM"),
    ("huggingface", "Hugging Face"),
    ("github-copilot", "GitHub Copilot"),
    ("amazon-bedrock", "Amazon Bedrock"),
    ("azure-openai-responses", "Azure OpenAI"),
    ("vercel-ai-gateway", "Vercel AI Gateway"),
    ("cloudflare-workers-ai", "Cloudflare Workers AI"),
    ("minimax", "MiniMax"),
    ("moonshotai", "Moonshot AI"),
    ("zai", "Z.ai"),
    ("opencode", "OpenCode"),
];

/// One of Pi's models: its provider and its id within that provider.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PiModel {
    pub provider: String,
    pub id: String,
}

impl PiModel {
    pub fn local(&self) -> bool {
        self.provider == LOCAL_PROVIDER
    }

    /// `modelKey`: `provider/id`.
    pub fn key(&self) -> String {
        format!("{}/{}", self.provider, self.id)
    }
}

/// `piModelId(provider, id)`.
pub fn pi_model_id(provider: &str, id: &str) -> String {
    format!("{PREFIX}{provider}/{id}")
}

/// `resolvePiModel`: an `ollama:` id, or one without a prefix, is a local Ollama model.
pub fn resolve_pi_model(model: Option<&str>) -> Option<PiModel> {
    let model = model.filter(|model| !model.is_empty())?;
    if let Some(rest) = model.strip_prefix(PREFIX) {
        let at = rest.find('/')?;
        return (at > 0 && at < rest.len() - 1).then(|| PiModel {
            provider: rest[..at].to_owned(),
            id: rest[at + 1..].to_owned(),
        });
    }
    Some(PiModel {
        provider: LOCAL_PROVIDER.to_owned(),
        id: model
            .strip_prefix(LEGACY_PREFIX)
            .unwrap_or(model)
            .to_owned(),
    })
}

/// `piProviderLabel`.
pub fn pi_provider_label(provider: &str) -> String {
    if let Some((_, label)) = LABELS.iter().find(|(id, _)| *id == provider) {
        return (*label).to_owned();
    }
    provider
        .split(['-', '_'])
        .filter(|word| !word.is_empty())
        .map(|word| {
            let mut characters = word.chars();
            let first = characters.next().map(char::to_uppercase);
            first
                .into_iter()
                .flatten()
                .chain(characters)
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// `formatContext`.
pub fn format_context(tokens: f64) -> String {
    if !tokens.is_finite() || tokens <= 0.0 {
        return String::new();
    }
    if tokens >= 1_000_000.0 {
        return format!("{}M", js_number_text(js_round(tokens / 100_000.0) / 10.0));
    }
    format!("{}K", js_number_text(js_round(tokens / 1024.0)))
}

/// `Math.round`: halves round up.
pub fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}

fn dollars(value: f64) -> String {
    if value >= 10.0 {
        format!("${}", js_number_text(js_round(value)))
    } else {
        let fixed: f64 = to_fixed(value, 2).parse().unwrap_or(value);
        format!("${}", js_number_text(fixed))
    }
}

fn price(cost: Option<&Value>) -> String {
    let input = number_of(cost.and_then(|cost| cost.get("input")));
    let output = number_of(cost.and_then(|cost| cost.get("output")));
    if !input.is_finite() || !output.is_finite() {
        return String::new();
    }
    if input == 0.0 && output == 0.0 {
        return "Free".into();
    }
    format!(
        "{} in · {} out per 1M tokens",
        dollars(input),
        dollars(output)
    )
}

fn capabilities(entry: &Value) -> Vec<&str> {
    entry
        .get("capabilities")
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default()
}

fn positive(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .filter(|value| *value != 0.0 && !value.is_nan())
}

fn local_description(entry: &Value) -> String {
    let context = positive(entry.get("contextWindow"))
        .map(|tokens| format!("{} context", format_context(tokens)))
        .unwrap_or_default();
    let parts: Vec<String> = [
        entry
            .get("parameterSize")
            .and_then(Value::as_str)
            .map(str::to_owned),
        entry
            .get("quantization")
            .and_then(Value::as_str)
            .map(str::to_owned),
        Some(context),
    ]
    .into_iter()
    .flatten()
    .filter(|part| !part.is_empty())
    .collect();
    if parts.is_empty() {
        "Local model".into()
    } else {
        parts.join(" · ")
    }
}

fn ollama_models(entries: Option<&[Value]>) -> Vec<Map<String, Value>> {
    let usable = entries.into_iter().flatten().filter(|entry| {
        entry
            .get("name")
            .and_then(Value::as_str)
            .is_some_and(|name| !name.is_empty())
            && capabilities(entry).contains(&"tools")
    });
    usable
        .enumerate()
        .map(|(index, entry)| {
            let name = entry["name"].as_str().unwrap_or_default();
            let thinking = capabilities(entry).contains(&"thinking");
            let mut model = Map::new();
            model.insert("id".into(), json!(pi_model_id(LOCAL_PROVIDER, name)));
            model.insert("name".into(), json!(name));
            model.insert("description".into(), json!(local_description(entry)));
            model.insert("recommended".into(), json!(index == 0));
            model.insert(
                "efforts".into(),
                json!(if thinking {
                    LOCAL_EFFORTS.to_vec()
                } else {
                    vec![]
                }),
            );
            if thinking {
                model.insert("defaultEffort".into(), json!("low"));
            }
            if let Some(window) = entry
                .get("contextWindow")
                .filter(|_| positive(entry.get("contextWindow")).is_some())
            {
                model.insert("contextWindow".into(), window.clone());
            }
            model.insert("group".into(), json!(pi_provider_label(LOCAL_PROVIDER)));
            model.insert("local".into(), json!(true));
            model.insert("ultracode".into(), json!(false));
            model.insert("fastMode".into(), json!(false));
            model
        })
        .collect()
}

fn thinking_levels(model: &Value) -> Vec<&'static str> {
    if model.get("reasoning") != Some(&Value::Bool(true)) {
        return vec![];
    }
    let map = model.get("thinkingLevelMap").and_then(Value::as_object);
    PI_LEVELS
        .into_iter()
        .filter(|level| {
            let entry = map.and_then(|map| map.get(*level));
            entry != Some(&Value::Null) && (!matches!(*level, "xhigh" | "max") || entry.is_some())
        })
        .collect()
}

fn trimmed(value: Option<&Value>) -> &str {
    value.and_then(Value::as_str).map(str::trim).unwrap_or("")
}

fn pi_cloud_models(models: Option<&[Value]>) -> Vec<Map<String, Value>> {
    let mut seen = Vec::new();
    let mut listed: Vec<Map<String, Value>> = Vec::new();
    for model in models.into_iter().flatten() {
        let provider = trimmed(model.get("provider"));
        let id = trimmed(model.get("id"));
        if provider.is_empty() || id.is_empty() || provider == LOCAL_PROVIDER {
            continue;
        }
        let key = pi_model_id(provider, id);
        if seen.contains(&key) {
            continue;
        }
        seen.push(key.clone());
        let label = pi_provider_label(provider);
        let window = number_of(model.get("contextWindow"));
        let context = (window > 0.0).then_some(window);
        let efforts = thinking_levels(model);
        let name = trimmed(model.get("name"));
        let description: Vec<String> = [
            label.clone(),
            context
                .map(|tokens| format!("{} context", format_context(tokens)))
                .unwrap_or_default(),
            price(model.get("cost")),
        ]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect();
        let mut entry = Map::new();
        entry.insert("id".into(), json!(key));
        entry.insert(
            "name".into(),
            json!(if name.is_empty() { id } else { name }),
        );
        entry.insert("description".into(), json!(description.join(" · ")));
        entry.insert("recommended".into(), json!(false));
        entry.insert("efforts".into(), json!(efforts));
        if !efforts.is_empty() {
            let default = if efforts.contains(&"medium") {
                "medium"
            } else {
                efforts[0]
            };
            entry.insert("defaultEffort".into(), json!(default));
        }
        if let Some(tokens) = context {
            entry.insert("contextWindow".into(), super::js::js_number(tokens));
        }
        entry.insert("group".into(), json!(label));
        entry.insert("ultracode".into(), json!(false));
        entry.insert("fastMode".into(), json!(false));
        listed.push(entry);
    }
    let mut order: Vec<String> = Vec::new();
    for model in &listed {
        let group = model["group"].as_str().unwrap_or_default().to_owned();
        if !order.contains(&group) {
            order.push(group);
        }
    }
    let rank = |model: &Map<String, Value>| {
        order
            .iter()
            .position(|group| Some(group.as_str()) == model["group"].as_str())
    };
    listed.sort_by_key(|model| rank(model));
    listed
}

/// `piModels(local, cloud)`: local models first (the newest recommended), then each hosted provider's.
pub fn pi_models(local: Option<&[Value]>, cloud: Option<&[Value]>) -> Vec<Value> {
    let mut models = ollama_models(local);
    models.extend(pi_cloud_models(cloud));
    if !models.is_empty() && !models.iter().any(|model| model["recommended"] == true) {
        models[0].insert("recommended".into(), json!(true));
    }
    models.into_iter().map(Value::Object).collect()
}

/// `unlistedPiModel`: a Pi Chat's model that isn't listed right now.
pub fn unlisted_pi_model(model: Option<&str>) -> Option<Value> {
    let resolved = resolve_pi_model(model)?;
    let local = resolved.local();
    let label = pi_provider_label(&resolved.provider);
    let mut entry = Map::new();
    entry.insert(
        "id".into(),
        json!(pi_model_id(&resolved.provider, &resolved.id)),
    );
    entry.insert("name".into(), json!(resolved.id));
    entry.insert("provider".into(), json!("pi"));
    let description = if local {
        "Ollama isn't serving this model right now".to_owned()
    } else {
        format!("{label} isn't connected to Pi right now")
    };
    entry.insert("description".into(), json!(description));
    entry.insert("group".into(), json!(label));
    if local {
        entry.insert("local".into(), json!(true));
    }
    entry.insert("efforts".into(), json!([]));
    entry.insert("ultracode".into(), json!(false));
    entry.insert("fastMode".into(), json!(false));
    Some(Value::Object(entry))
}

/// `ollamaUrl(env)`: `OLLAMA_HOST` as an origin, default port 11434, `0.0.0.0` read as loopback.
pub fn ollama_url(host: Option<&str>) -> String {
    let host = host.map(str::trim).unwrap_or("");
    if host.is_empty() {
        return DEFAULT_OLLAMA_URL.into();
    }
    let lower = host.to_ascii_lowercase();
    let (scheme, rest) = if lower.starts_with("http://") {
        ("http", &host[7..])
    } else if lower.starts_with("https://") {
        ("https", &host[8..])
    } else {
        ("http", host)
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let authority = authority.rsplit('@').next().unwrap_or("");
    let (name, port) = match authority.rfind(':') {
        Some(at) if !authority.ends_with(']') => (&authority[..at], &authority[at + 1..]),
        _ => (authority, ""),
    };
    if name.is_empty() || !port.chars().all(|c| c.is_ascii_digit()) {
        return DEFAULT_OLLAMA_URL.into();
    }
    let name = name.to_ascii_lowercase();
    let name = if name == "0.0.0.0" {
        "127.0.0.1"
    } else {
        &name
    };
    let default_port = if scheme == "https" { "443" } else { "80" };
    let port = match port.trim_start_matches('0') {
        "" if port.is_empty() => "",
        "" => "0",
        port => port,
    };
    if port.parse::<u32>().is_ok_and(|port| port > 65_535) {
        return DEFAULT_OLLAMA_URL.into();
    }
    let port = if port.is_empty() || port == default_port {
        "11434"
    } else {
        port
    };
    format!("{scheme}://{name}:{port}")
}

fn num_ctx(parameters: Option<&Value>) -> Option<f64> {
    let text = parameters.and_then(Value::as_str)?;
    text.split('\n').find_map(|line| {
        let rest = line.trim_start().strip_prefix("num_ctx")?;
        if !rest.starts_with(char::is_whitespace) {
            return None;
        }
        let digits: String = rest
            .trim_start()
            .chars()
            .take_while(char::is_ascii_digit)
            .collect();
        digits.parse::<f64>().ok().filter(|value| *value != 0.0)
    })
}

fn native_context(info: Option<&Value>) -> Option<f64> {
    let (_, value) = info
        .and_then(Value::as_object)?
        .iter()
        .find(|(key, _)| key.ends_with(".context_length"))?;
    let number = number_of(Some(value));
    (number != 0.0 && !number.is_nan()).then_some(number)
}

/// `readOllamaModels` from Ollama's answers: `/api/tags`, `/api/ps` (`None` when it failed) and each model's
/// `/api/show` (`None` when it failed), newest first.
pub fn ollama_entries(
    tags: &Value,
    running: Option<&Value>,
    show: impl Fn(&str) -> Option<Value>,
) -> Vec<Value> {
    let loaded: Vec<(String, Option<f64>)> = running
        .and_then(|running| running.get("models"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|model| {
            let window = number_of(model.get("context_length"));
            (
                super::js::js_string(model.get("name")),
                (window != 0.0 && !window.is_nan()).then_some(window),
            )
        })
        .collect();
    let mut models: Vec<&Value> = tags
        .get("models")
        .and_then(Value::as_array)
        .map(|models| models.iter().collect())
        .unwrap_or_default();
    let modified = |model: &Value| match model.get("modified_at") {
        None | Some(Value::Null) => String::new(),
        value => super::js::js_string(value),
    };
    models.sort_by(|a, b| super::js::utf16_cmp(&modified(b), &modified(a)));
    models
        .into_iter()
        .map(|model| {
            let name = super::js::js_string(model.get("name"));
            let shown = show(&name);
            let native = native_context(shown.as_ref().and_then(|shown| shown.get("model_info")));
            let running = loaded.iter().find(|(loaded, _)| *loaded == name);
            let window = running
                .and_then(|(_, window)| *window)
                .or_else(|| num_ctx(shown.as_ref().and_then(|shown| shown.get("parameters"))))
                .unwrap_or_else(|| {
                    native.map_or(GUESSED_CONTEXT, |native| native.min(GUESSED_CONTEXT))
                });
            let mut entry = Map::new();
            entry.insert(
                "name".into(),
                model.get("name").cloned().unwrap_or(Value::Null),
            );
            let details = model.get("details");
            if let Some(size) = details.and_then(|details| details.get("parameter_size")) {
                entry.insert("parameterSize".into(), size.clone());
            }
            if let Some(level) = details.and_then(|details| details.get("quantization_level")) {
                entry.insert("quantization".into(), level.clone());
            }
            let capabilities = shown
                .as_ref()
                .and_then(|shown| shown.get("capabilities"))
                .filter(|value| value.is_array())
                .cloned()
                .unwrap_or_else(|| json!([]));
            entry.insert("capabilities".into(), capabilities);
            entry.insert("contextWindow".into(), super::js::js_number(window));
            entry.insert("loaded".into(), json!(running.is_some()));
            Value::Object(entry)
        })
        .collect()
}

/// `ollamaProvider(entries, env)`: Pi's `ollama` provider over Ollama's OpenAI-compatible API.
pub fn ollama_provider(entries: &[Value], ollama_host: Option<&str>) -> Value {
    let models: Vec<Value> = entries
        .iter()
        .filter(|entry| capabilities(entry).contains(&"tools"))
        .map(|entry| {
            let caps = capabilities(entry);
            let window = number_of(entry.get("contextWindow"));
            let mut model = Map::new();
            model.insert(
                "id".into(),
                entry.get("name").cloned().unwrap_or(Value::Null),
            );
            model.insert(
                "name".into(),
                entry.get("name").cloned().unwrap_or(Value::Null),
            );
            model.insert("reasoning".into(), json!(caps.contains(&"thinking")));
            let input = if caps.contains(&"vision") {
                json!(["text", "image"])
            } else {
                json!(["text"])
            };
            model.insert("input".into(), input);
            model.insert(
                "contextWindow".into(),
                entry.get("contextWindow").cloned().unwrap_or(Value::Null),
            );
            model.insert(
                "maxTokens".into(),
                super::js::js_number(MAX_OUTPUT_TOKENS.min((window / 4.0).floor())),
            );
            model.insert(
                "cost".into(),
                json!({ "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 }),
            );
            Value::Object(model)
        })
        .collect();
    json!({
        "baseUrl": format!("{}/v1", ollama_url(ollama_host)),
        "api": "openai-completions",
        "apiKey": "ollama",
        "compat": { "supportsDeveloperRole": false },
        "models": models,
    })
}

/// Subscription sign-ins Milagre covers with its own providers.
pub const SUBSCRIPTION_PROVIDERS: [&str; 3] =
    ["openai-codex", "google-gemini-cli", "google-antigravity"];

/// `hiddenProviders`: from the user's Pi `auth.json` (`None` when missing or unreadable).
pub fn hidden_providers(auth: Option<&Value>) -> Vec<String> {
    let mut hidden: Vec<String> = SUBSCRIPTION_PROVIDERS.map(str::to_owned).to_vec();
    if auth
        .and_then(|auth| auth.get("anthropic"))
        .and_then(|anthropic| anthropic.get("type"))
        == Some(&json!("oauth"))
    {
        hidden.push("anthropic".into());
    }
    hidden
}

/// The profile's `models.json` text (`writeModelsConfig`): the user's custom providers (`None` when missing), with
/// Milagre's `ollama` provider in place of theirs when Ollama listed models.
pub fn models_config_text(
    user_models: Option<&Value>,
    local: Option<&[Value]>,
    ollama_host: Option<&str>,
) -> String {
    let mut providers: Map<String, Value> = user_models
        .and_then(|models| models.get("providers"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    providers.shift_remove("ollama");
    if let Some(entries) = local.filter(|entries| !entries.is_empty()) {
        providers.insert("ollama".into(), ollama_provider(entries, ollama_host));
    }
    let text = serde_json::to_string_pretty(&json!({ "providers": providers }))
        .unwrap_or_else(|_| "{}".into());
    format!("{text}\n")
}

/// The hosted models Pi reported that Milagre lists: not Ollama's, not hidden.
pub fn reported_models(reported: &[Value], hidden: &[String]) -> Vec<Value> {
    reported
        .iter()
        .filter(|model| {
            let provider = model.get("provider").and_then(Value::as_str);
            provider != Some(LOCAL_PROVIDER)
                && !provider.is_some_and(|provider| hidden.iter().any(|hidden| hidden == provider))
        })
        .cloned()
        .collect()
}

fn model_price(model: &Value) -> f64 {
    let cost = model.get("cost");
    let part = |key| {
        let value = number_of(cost.and_then(|cost| cost.get(key)));
        if value.is_nan() {
            0.0
        } else {
            value
        }
    };
    part("input") + part("output")
}

/// `textModel` from `pi-text.cjs`: the named hosted model, else a loaded (else the newest) local model that can call
/// tools, else the cheapest paid hosted model, else the cheapest.
pub fn text_model(
    local: Option<&[Value]>,
    reported: Option<&[Value]>,
    hosted_only: bool,
    preferred: Option<&str>,
) -> Option<PiModel> {
    let reported = reported.unwrap_or_default();
    let wanted = resolve_pi_model(preferred);
    if let Some(wanted) = wanted {
        if let Some(named) = reported.iter().find(|model| {
            model.get("provider").and_then(Value::as_str) == Some(wanted.provider.as_str())
                && model.get("id").and_then(Value::as_str) == Some(wanted.id.as_str())
        }) {
            return Some(PiModel {
                provider: super::js::js_string(named.get("provider")),
                id: super::js::js_string(named.get("id")),
            });
        }
    }
    let usable: Vec<&Value> = if hosted_only {
        vec![]
    } else {
        local
            .unwrap_or_default()
            .iter()
            .filter(|entry| capabilities(entry).contains(&"tools"))
            .collect()
    };
    let nearby = usable
        .iter()
        .find(|entry| super::js::truthy(entry.get("loaded")))
        .or_else(|| usable.first());
    if let Some(entry) = nearby {
        return Some(PiModel {
            provider: LOCAL_PROVIDER.into(),
            id: super::js::js_string(entry.get("name")),
        });
    }
    let mut by_price: Vec<&Value> = reported.iter().collect();
    by_price.sort_by(|a, b| {
        model_price(a)
            .partial_cmp(&model_price(b))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let hosted = by_price
        .iter()
        .find(|model| model_price(model) > 0.0)
        .or_else(|| by_price.first())?;
    Some(PiModel {
        provider: super::js::js_string(hosted.get("provider")),
        id: super::js::js_string(hosted.get("id")),
    })
}
