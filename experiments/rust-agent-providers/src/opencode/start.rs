//! The start of an OpenCode session (`OpenCodeSession.start` and `resume`): lease the shared server, read its
//! catalog, create or resume the session with Milagre's rules, then hand it the instructions and environment. It runs
//! as its own task and reports each step to the session, which applies them in order.
use super::lease::{Lease, Servers};
use super::models;
use super::server::{Launch, Server, ServerError, Signal};
use serde_json::{json, Map, Value};
use std::{
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::sync::mpsc;

/// Tools that only read, plan or ask run without asking Milagre.
const ALLOWED: [&str; 12] = [
    "read",
    "grep",
    "glob",
    "list",
    "lsp",
    "codesearch",
    "question",
    "subagent",
    "task",
    "skill",
    "todowrite",
    "todoread",
];
const INSTRUCTIONS_KEY: &str = "milagre";
pub const SESSION_CLOSED: &str = "The agent session closed before this message was sent.";

/// `sessionRules(milagre, analysisOnly)` for a session without Milagre's own MCP server.
pub fn session_rules() -> Value {
    let mut rules = vec![json!({ "action": "*", "resource": "*", "effect": "ask" })];
    rules.extend(
        ALLOWED
            .iter()
            .map(|action| json!({ "action": action, "resource": "*", "effect": "allow" })),
    );
    rules.push(json!({ "action": "milagre-*", "resource": "*", "effect": "deny" }));
    Value::Array(rules)
}

/// `location[directory]=…`.
pub fn location_query(directory: &str) -> Vec<(String, String)> {
    if directory.is_empty() {
        Vec::new()
    } else {
        vec![("location[directory]".into(), directory.into())]
    }
}

/// `realDirectory(directory)`.
pub fn real_directory(directory: &str) -> String {
    std::fs::canonicalize(directory)
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| directory.to_owned())
}

/// A failed start: its message, and whether the resumed session is gone.
#[derive(Clone, Debug, PartialEq)]
pub struct StartError {
    pub message: String,
    pub resume_failed: bool,
}

impl From<ServerError> for StartError {
    fn from(error: ServerError) -> Self {
        StartError {
            message: error.message,
            resume_failed: false,
        }
    }
}

fn closed() -> StartError {
    StartError {
        message: SESSION_CLOSED.into(),
        resume_failed: false,
    }
}

/// What a start reports, tagged with its attempt.
pub enum Progress {
    Leased(Lease, u64, mpsc::UnboundedReceiver<Signal>),
    Catalog(Vec<Value>),
    Model(Option<Value>),
    Created(String, Option<Value>),
    Done(Result<(), StartError>),
}

/// Who may still act on the session: a start whose attempt is stale stops at its next step.
#[derive(Clone, Default)]
pub struct Liveness {
    pub attempt: Arc<AtomicU64>,
    pub closed: Arc<AtomicBool>,
}

impl Liveness {
    fn live(&self, attempt: u64) -> Result<(), StartError> {
        if self.closed.load(Ordering::SeqCst) || self.attempt.load(Ordering::SeqCst) != attempt {
            Err(closed())
        } else {
            Ok(())
        }
    }
}

/// Timing of `readOpenCodeCatalog`.
#[derive(Clone, Copy, Debug)]
pub struct CatalogWait {
    pub wait: Duration,
    pub retry: Duration,
}

impl Default for CatalogWait {
    fn default() -> Self {
        CatalogWait {
            wait: Duration::from_secs(10),
            retry: Duration::from_millis(250),
        }
    }
}

async fn signed_in(server: &Server, directory: &str) -> bool {
    match server
        .request(
            "GET",
            "/api/provider",
            None,
            &location_query(directory),
            Some(Duration::from_secs(3)),
        )
        .await
    {
        Ok(answer) => answer
            .get("data")
            .and_then(Value::as_array)
            .is_some_and(|providers| {
                providers.iter().any(|provider| {
                    provider.get("activation").and_then(Value::as_str) == Some("enabled")
                })
            }),
        Err(_) => false,
    }
}

fn fingerprint(models: &[Value]) -> String {
    let mut slugs: Vec<String> = models
        .iter()
        .map(|model| {
            format!(
                "{}/{}",
                super::js::string(model.get("providerID")),
                super::js::string(model.get("id"))
            )
        })
        .collect();
    slugs.sort();
    slugs.join("\n")
}

/// `readOpenCodeCatalog(server, directory)`: the catalog once two reads agree and a provider is enabled.
pub async fn read_catalog(
    server: &Server,
    directory: &str,
    timing: CatalogWait,
) -> Result<Vec<Value>, ServerError> {
    let until = tokio::time::Instant::now() + timing.wait;
    let mut latest = Vec::new();
    let mut previous: Option<String> = None;
    loop {
        let mut models = None;
        match server
            .request(
                "GET",
                "/api/model",
                None,
                &location_query(directory),
                Some(super::server::REQUEST_TIMEOUT),
            )
            .await
        {
            Ok(answer) => {
                models = Some(
                    answer
                        .get("data")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default(),
                )
            }
            Err(error) => {
                if error.status != Some(503) || tokio::time::Instant::now() >= until {
                    return Err(error);
                }
            }
        }
        if let Some(models) = models.filter(|models| !models.is_empty()) {
            let print = fingerprint(&models);
            latest = models.clone();
            if previous.as_deref() == Some(print.as_str()) && signed_in(server, directory).await {
                return Ok(models);
            }
            previous = Some(print);
        }
        if tokio::time::Instant::now() >= until {
            return Ok(latest);
        }
        tokio::time::sleep(timing.retry).await;
    }
}

/// The model entries by `provider/id`, in catalog order.
pub type Catalog = Vec<(String, Value)>;

pub fn catalog_of(models: &[Value]) -> Catalog {
    let mut catalog: Catalog = Vec::new();
    for model in models {
        let slug = format!(
            "{}/{}",
            super::js::string(model.get("providerID")),
            super::js::string(model.get("id"))
        );
        match catalog.iter_mut().find(|(known, _)| *known == slug) {
            Some(entry) => entry.1 = model.clone(),
            None => catalog.push((slug, model.clone())),
        }
    }
    catalog
}

pub fn entry<'a>(catalog: &'a Catalog, slug: &str) -> Option<&'a Value> {
    catalog
        .iter()
        .find(|(known, _)| known == slug)
        .map(|(_, model)| model)
}

/// `modelRef(slug, effort)`: `{ providerID, id, variant? }`, keeping only a variant the catalog lists.
pub fn model_ref(catalog: &Catalog, slug: Option<&str>, effort: Option<&str>) -> Option<Value> {
    let slug = slug?;
    let cut = slug.find('/')?;
    let variants: Vec<Value> = entry(catalog, slug)
        .and_then(|model| model.get("variants"))
        .and_then(Value::as_array)
        .map(|variants| {
            variants
                .iter()
                .map(|variant| variant.get("id").cloned().unwrap_or(Value::Null))
                .collect()
        })
        .unwrap_or_default();
    let mut model = Map::new();
    model.insert("providerID".into(), json!(&slug[..cut]));
    model.insert("id".into(), json!(&slug[cut + 1..]));
    if let Some(effort) =
        effort.filter(|effort| !effort.is_empty() && variants.contains(&json!(effort)))
    {
        model.insert("variant".into(), json!(effort));
    }
    Some(Value::Object(model))
}

pub fn slug_of(model: Option<&Value>) -> Option<String> {
    let model = model?;
    Some(format!(
        "{}/{}",
        super::js::string(model.get("providerID")),
        super::js::string(model.get("id"))
    ))
}

/// `recommended()`: the picker's recommended model for this catalog.
pub fn recommended(catalog: &Catalog) -> Option<String> {
    let entries: Vec<Value> = catalog.iter().map(|(_, model)| model.clone()).collect();
    let options = models::open_code_models(&models::catalog_options(&Value::Array(entries)));
    let pick = options
        .iter()
        .find(|option| option.get("recommended") == Some(&Value::Bool(true)))
        .or(options.first())?;
    models::resolve_model(pick.get("id"))
}

/// What `pickModel` decided: nothing to do, a model to switch to, or a refusal.
pub enum Pick {
    Keep,
    Switch(Value),
}

/// `pickModel(slug, effort)` up to its request.
pub fn pick_model(
    catalog: &Catalog,
    current: Option<&Value>,
    slug: Option<&str>,
    effort: Option<&str>,
) -> Result<Pick, StartError> {
    let current_slug = slug_of(current);
    let target = slug.map(str::to_owned).or(current_slug.clone());
    let current_variant = current
        .and_then(|model| model.get("variant"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let effort = effort.map(str::to_owned).or_else(|| {
        if target == current_slug {
            current_variant
        } else {
            None
        }
    });
    let Some(wanted) = model_ref(catalog, target.as_deref(), effort.as_deref()) else {
        return Ok(Pick::Keep);
    };
    let wanted_slug = slug_of(Some(&wanted)).unwrap_or_default();
    if !catalog.is_empty() && entry(catalog, &wanted_slug).is_none() {
        return Err(StartError {
            message: format!(
                "OpenCode doesn't offer {wanted_slug} on this computer. Pick another model."
            ),
            resume_failed: false,
        });
    }
    let same = current.is_some_and(|current| {
        current.get("providerID") == wanted.get("providerID")
            && current.get("id") == wanted.get("id")
            && current.get("variant") == wanted.get("variant")
    });
    Ok(if same {
        Pick::Keep
    } else {
        Pick::Switch(wanted)
    })
}

/// Everything a start needs, taken from the session when it begins.
pub struct Start {
    pub servers: Servers,
    pub launch: Launch,
    pub cwd: String,
    pub resume: Option<String>,
    pub wanted: Option<String>,
    pub effort: Option<String>,
    pub instructions: String,
    pub environment: Value,
    pub catalog_wait: CatalogWait,
    pub liveness: Liveness,
    pub attempt: u64,
    pub report: mpsc::UnboundedSender<(u64, Progress)>,
}

impl Start {
    fn send(&self, progress: Progress) {
        let _ = self.report.send((self.attempt, progress));
    }

    /// Runs the start and reports `Done` with its outcome.
    pub async fn run(self) {
        let outcome = self.steps().await;
        self.send(Progress::Done(outcome));
    }

    async fn steps(&self) -> Result<(), StartError> {
        let lease = self.servers.lease(&self.launch).await?;
        if self.liveness.live(self.attempt).is_err() {
            lease.release();
            return Err(closed());
        }
        let server = lease.server.clone();
        let (id, signals) = server.subscribe();
        self.send(Progress::Leased(lease, id, signals));
        let directory = real_directory(&self.cwd);
        let models = read_catalog(&server, &directory, self.catalog_wait).await?;
        self.liveness.live(self.attempt)?;
        let catalog = catalog_of(&models);
        self.send(Progress::Catalog(models));
        self.liveness.live(self.attempt)?;
        let session = match &self.resume {
            Some(session) => {
                self.resume(&server, &catalog, session).await?;
                session.clone()
            }
            None => {
                let slug = self.wanted.clone().or_else(|| recommended(&catalog));
                let model = model_ref(&catalog, slug.as_deref(), self.effort.as_deref());
                let mut body = Map::new();
                body.insert("agent".into(), json!("build"));
                if let Some(model) = &model {
                    body.insert("model".into(), model.clone());
                }
                body.insert("location".into(), json!({ "directory": directory }));
                body.insert("metadata".into(), json!({ "client": "milagre" }));
                body.insert("permissions".into(), session_rules());
                let created = server
                    .request(
                        "POST",
                        "/api/session",
                        Some(&Value::Object(body)),
                        &[],
                        Some(super::server::REQUEST_TIMEOUT),
                    )
                    .await?;
                self.liveness.live(self.attempt)?;
                let Some(session) = created
                    .get("data")
                    .and_then(|data| data.get("id"))
                    .and_then(Value::as_str)
                else {
                    return Err(StartError {
                        message: "OpenCode didn't start a session.".into(),
                        resume_failed: false,
                    });
                };
                self.send(Progress::Created(session.to_owned(), model));
                session.to_owned()
            }
        };
        let path =
            format!("/api/experimental/session/{session}/instructions/entries/{INSTRUCTIONS_KEY}");
        server
            .request(
                "PUT",
                &path,
                Some(&json!({ "value": self.instructions })),
                &[],
                Some(super::server::REQUEST_TIMEOUT),
            )
            .await?;
        self.liveness.live(self.attempt)?;
        let _ = server
            .request(
                "PUT",
                &format!("/api/session/{session}/environment"),
                Some(&json!({ "variables": self.environment })),
                &[],
                Some(super::server::REQUEST_TIMEOUT),
            )
            .await;
        self.liveness.live(self.attempt)
    }

    async fn resume(
        &self,
        server: &Arc<Server>,
        catalog: &Catalog,
        session: &str,
    ) -> Result<(), StartError> {
        let timeout = Some(super::server::REQUEST_TIMEOUT);
        let existing = match server
            .request(
                "GET",
                &format!("/api/session/{session}"),
                None,
                &[],
                timeout,
            )
            .await
        {
            Ok(existing) => existing,
            Err(error) if error.status == Some(404) => {
                return Err(StartError {
                    message: crate::messages::RESUME_FAILED_MESSAGE.into(),
                    resume_failed: true,
                })
            }
            Err(error) => return Err(error.into()),
        };
        self.liveness.live(self.attempt)?;
        server
            .request(
                "PATCH",
                &format!("/api/session/{session}"),
                Some(&json!({ "permissions": session_rules() })),
                &[],
                timeout,
            )
            .await?;
        self.liveness.live(self.attempt)?;
        let current = existing
            .get("data")
            .and_then(|data| data.get("model"))
            .filter(|model| super::js::truthy(Some(model)))
            .map(|current| {
                let mut model = Map::new();
                model.insert(
                    "providerID".into(),
                    current.get("providerID").cloned().unwrap_or(Value::Null),
                );
                model.insert(
                    "id".into(),
                    current.get("id").cloned().unwrap_or(Value::Null),
                );
                if let Some(variant) = current
                    .get("variant")
                    .filter(|variant| super::js::truthy(Some(variant)) && *variant != "default")
                {
                    model.insert("variant".into(), variant.clone());
                }
                Value::Object(model)
            });
        self.send(Progress::Model(current.clone()));
        let wanted = model_ref(catalog, self.wanted.as_deref(), self.effort.as_deref());
        if let Some(wanted) = wanted {
            let slug = slug_of(Some(&wanted));
            let variant = wanted.get("variant").and_then(Value::as_str);
            if let Pick::Switch(model) =
                pick_model(catalog, current.as_ref(), slug.as_deref(), variant)?
            {
                server
                    .request(
                        "POST",
                        &format!("/api/session/{session}/model"),
                        Some(&json!({ "model": model })),
                        &[],
                        timeout,
                    )
                    .await?;
                self.send(Progress::Model(Some(model)));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn models_and_rules() {
        let catalog = catalog_of(&[
            json!({ "providerID": "opencode-go", "id": "glm", "variants": [{ "id": "low" }] }),
            json!({ "providerID": "opencode", "id": "big-pickle", "variants": [] }),
        ]);
        assert_eq!(
            model_ref(&catalog, Some("opencode-go/glm"), Some("low")),
            Some(json!({ "providerID": "opencode-go", "id": "glm", "variant": "low" }))
        );
        assert_eq!(model_ref(&catalog, Some("big"), None), None);
        assert_eq!(recommended(&catalog).as_deref(), Some("opencode-go/glm"));
        assert!(pick_model(&catalog, None, Some("opencode-go/retired"), None).is_err());
        let current = json!({ "providerID": "opencode", "id": "big-pickle" });
        assert!(matches!(
            pick_model(&catalog, Some(&current), None, None),
            Ok(Pick::Keep)
        ));
        assert_eq!(
            session_rules()[0],
            json!({ "action": "*", "resource": "*", "effect": "ask" })
        );
    }
}
