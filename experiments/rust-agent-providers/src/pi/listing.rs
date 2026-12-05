//! `listPiModels` (`pi-profile.cjs`, `ollama.cjs`): links the user's Pi sign-ins into the profile, reads Ollama's
//! models, writes the profile's `models.json`, and asks a short-lived Pi which hosted models it can run, cached for
//! a few minutes per profile. Every six hours per profile it also has Pi refresh the catalogs it fetches
//! (`pi update --models`) and asks again once that ends.
use super::{
    models::{
        hidden_providers, models_config_text, ollama_entries, ollama_url, pi_models,
        reported_models,
    },
    profile::{link_user_pi, read_json, write_if_changed},
    rpc::{Deliver, Rpc, RpcInput},
    Cancel, ModelList, ModelQuery, ModelSource,
};
use crate::opencode::http::{self, Origin};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const LIST_TIMEOUT: Duration = Duration::from_secs(30);
const CLOUD_TTL: Duration = Duration::from_secs(5 * 60);
const CATALOG_REFRESH: Duration = Duration::from_secs(6 * 60 * 60);
const OLLAMA_TIMEOUT: Duration = Duration::from_secs(5);
const ASK_ARGS: [&str; 7] = [
    "--mode",
    "rpc",
    "--no-session",
    "--no-extensions",
    "--no-skills",
    "--no-mcp",
    "--no-context-files",
];

type Cloud = Arc<Mutex<HashMap<PathBuf, (Instant, Vec<Value>)>>>;

/// The hosted lists and when each profile's catalogs were last refreshed.
#[derive(Clone, Default)]
struct Hosted {
    cloud: Cloud,
    refreshed: Arc<Mutex<HashMap<PathBuf, Instant>>>,
}

/// `listPiModels` as a [`ModelSource`]: the user's Pi folder is `$HOME/.pi/agent` from the query's environment.
pub fn model_source() -> ModelSource {
    let hosted = Hosted::default();
    Arc::new(
        move |query, cancel| match tokio::runtime::Handle::try_current() {
            Ok(handle) => handle.block_on(list(query, &hosted, cancel)),
            Err(_) => tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|error| error.to_string())?
                .block_on(list(query, &hosted, cancel)),
        },
    )
}

/// What a cancelled list answers.
pub use crate::adapter::SESSION_CLOSED as CANCELLED;

async fn list(query: &ModelQuery, lists: &Hosted, cancel: &Cancel) -> Result<ModelList, String> {
    if cancel.is_cancelled() {
        return Err(CANCELLED.to_owned());
    }
    let home = query
        .env
        .get("HOME")
        .filter(|home| !home.is_empty())
        .ok_or("Milagre has no Pi profile on this computer.")?;
    let user_dir = Path::new(home).join(".pi").join("agent");
    link_user_pi(&query.profile, &user_dir).map_err(|error| error.to_string())?;
    let host = query.env.get("OLLAMA_HOST").map(String::as_str);
    let local = tokio::select! {
        local = read_ollama_models(host) => local,
        () = cancel.cancelled() => return Err(CANCELLED.to_owned()),
    };
    let config = models_config_text(
        read_json(&user_dir.join("models.json")).as_ref(),
        local.as_deref(),
        host,
    );
    write_if_changed(&query.profile.join("models.json"), &config)
        .map_err(|error| error.to_string())?;
    let hidden = hidden_providers(read_json(&user_dir.join("auth.json")).as_ref());
    let reported = if query.program.as_os_str().is_empty() {
        Vec::new()
    } else {
        hosted(query, lists, cancel).await?
    };
    let reported = reported_models(&reported, &hidden);
    Ok(ModelList {
        models: pi_models(local.as_deref(), Some(&reported)),
        local,
        hidden,
    })
}

async fn hosted(query: &ModelQuery, lists: &Hosted, cancel: &Cancel) -> Result<Vec<Value>, String> {
    let cloud = &lists.cloud;
    let cached = cloud
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .get(&query.profile)
        .cloned();
    if let Some((at, models)) = &cached {
        if at.elapsed() < CLOUD_TTL {
            return Ok(models.clone());
        }
    }
    let models = match ask_pi_models(&query.program, &query.env, cancel).await {
        Ok(models) => models,
        Err(Asked::Cancelled) => return Err(CANCELLED.to_owned()),
        Err(Asked::Failed) => cached.map(|(_, models)| models).unwrap_or_default(),
    };
    cloud
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .insert(query.profile.clone(), (Instant::now(), models.clone()));
    let due = {
        let mut refreshed = lists
            .refreshed
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        let due = refreshed
            .get(&query.profile)
            .is_none_or(|at| at.elapsed() > CATALOG_REFRESH);
        if due {
            refreshed.insert(query.profile.clone(), Instant::now());
        }
        due
    };
    if due {
        refresh_catalogs(query, cloud.clone());
    }
    Ok(models)
}

/// `refreshPiCatalogs`: `pi update --models` online, in the background, for at most the list timeout; the profile's
/// hosted list is asked again once it ends.
fn refresh_catalogs(query: &ModelQuery, cloud: Cloud) {
    let (program, profile) = (query.program.clone(), query.profile.clone());
    let online: Vec<(String, String)> = query
        .env
        .iter()
        .filter(|(name, _)| *name != "PI_OFFLINE")
        .map(|(name, value)| (name.clone(), value.clone()))
        .collect();
    std::thread::spawn(move || {
        let child = std::process::Command::new(&program)
            .args(["update", "--models"])
            .current_dir(std::env::temp_dir())
            .env_clear()
            .envs(online)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
        if let Ok(mut child) = child {
            let deadline = Instant::now() + LIST_TIMEOUT;
            while matches!(child.try_wait(), Ok(None)) {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        }
        cloud
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .remove(&profile);
    });
}

/// Why `askPiModels` has no answer.
enum Asked {
    Failed,
    Cancelled,
}

/// `askPiModels`: `get_available_models` from a Pi started for that one question.
async fn ask_pi_models(
    program: &Path,
    env: &BTreeMap<String, String>,
    cancel: &Cancel,
) -> Result<Vec<Value>, Asked> {
    let (sender, mut inputs) = tokio::sync::mpsc::unbounded_channel();
    let deliver: Deliver = Arc::new(move |input| {
        let _ = sender.send(input);
    });
    let cwd = std::env::temp_dir();
    let args = ASK_ARGS.map(str::to_owned);
    let mut rpc = Rpc::start(
        program,
        &args,
        cwd.to_str().ok_or(Asked::Failed)?,
        env,
        deliver,
    );
    let id = rpc.next_id();
    let answer = match rpc.write(&json!({ "id": id, "type": "get_available_models" })) {
        Err(_) => Err(Asked::Failed),
        Ok(()) => tokio::select! {
            answer = answer_of(&mut inputs, &id) => answer.map_err(|_| Asked::Failed),
            () = cancel.cancelled() => Err(Asked::Cancelled),
        },
    };
    let _ = rpc.close(false).await;
    answer
}

async fn answer_of(
    inputs: &mut tokio::sync::mpsc::UnboundedReceiver<RpcInput>,
    id: &str,
) -> Result<Vec<Value>, String> {
    tokio::time::timeout(LIST_TIMEOUT, async {
        while let Some(input) = inputs.recv().await {
            match input {
                RpcInput::Lines(lines) => {
                    for record in lines {
                        if record["type"] != "response" || record["id"] != json!(id) {
                            continue;
                        }
                        if record["success"] == json!(false) {
                            return Err(record["error"]
                                .as_str()
                                .filter(|error| !error.is_empty())
                                .map_or_else(
                                    || "Pi couldn't run get_available_models.".to_owned(),
                                    str::to_owned,
                                ));
                        }
                        return Ok(record["data"]["models"]
                            .as_array()
                            .cloned()
                            .unwrap_or_default());
                    }
                }
                RpcInput::Exit(exit) => return Err(exit.detail),
            }
        }
        Err("Pi is not running.".to_owned())
    })
    .await
    .unwrap_or_else(|_| {
        Err(format!(
            "Pi did not answer get_available_models within {} s.",
            LIST_TIMEOUT.as_secs()
        ))
    })
}

async fn ollama_call(origin: &Origin, route: &str, body: Option<&Value>) -> Option<Value> {
    let bytes = body.map(Value::to_string);
    let (method, headers): (&str, &[(&str, &str)]) = match body {
        Some(_) => ("POST", &[("content-type", "application/json")]),
        None => ("GET", &[]),
    };
    let response = http::request(
        origin,
        method,
        route,
        headers,
        bytes.as_deref().map(str::as_bytes),
        Some(OLLAMA_TIMEOUT),
    )
    .await
    .ok()
    .filter(http::Response::ok)?;
    serde_json::from_slice(&response.body).ok()
}

/// `readOllamaModels`, `None` when Ollama didn't answer. Only a plain-HTTP loopback `OLLAMA_HOST` is read; any other
/// counts as Ollama not running.
async fn read_ollama_models(host: Option<&str>) -> Option<Vec<Value>> {
    let origin = Origin::parse(&ollama_url(host))?;
    let tags = ollama_call(&origin, "/api/tags", None).await?;
    let running = ollama_call(&origin, "/api/ps", None).await;
    let mut shown = HashMap::new();
    for name in tags["models"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|model| model["name"].as_str())
    {
        if let Some(show) = ollama_call(&origin, "/api/show", Some(&json!({ "model": name }))).await
        {
            shown.insert(name.to_owned(), show);
        }
    }
    Some(ollama_entries(&tags, running.as_ref(), |name| {
        shown.get(name).cloned()
    }))
}
