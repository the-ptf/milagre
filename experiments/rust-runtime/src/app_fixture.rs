//! Fresh in-process scripted app owner. No external root, executable, account or environment input.
#[path = "app_receipt.rs"]
mod receipt;
use milagre_accounts::Accounts;
use milagre_owner_store::{jsjson, Isolation};
use milagre_owner_wire::{RpcError, RpcResult, Server};
use milagre_registry::{
    writer::{RegistryCopy, Seeds, Writer},
    Snapshot,
};
pub use receipt::{bootstrap_receipt, MAX_BOOTSTRAP_BYTES};
use serde_json::{json, Value};
use std::{path::Path, sync::Arc};

pub const METHODS: &[&str] = &[
    "project:read",
    "chat:runs",
    "project:recent",
    "project:known",
    "project:registry",
    "canvas:snapshot",
    "canvas:links",
    "link:list",
    "agent:models",
    "agent:cli-status",
    "accounts:list",
    "accounts:scope",
    "accounts:scopes",
];
pub fn start() -> Result<(Server, Value), RpcError> {
    crate::actor::start_app_fixture(false)
}
/// The same fresh owner, with three completed scripted turns before socket admission.
/// This fixed preset accepts no transcript, path, account or provider input.
pub fn start_populated() -> Result<(Server, Value), RpcError> {
    crate::actor::start_app_fixture(true)
}
pub(crate) fn generated(project: &Path) -> Value {
    // Replacement happens in parsed strings, never by interpolating JSON syntax.
    fn replace(value: &mut Value, project: &str) {
        match value {
            Value::String(s) => *s = s.replace("$PROJECT", project),
            Value::Array(items) => {
                for v in items {
                    replace(v, project);
                }
            }
            Value::Object(items) => {
                for v in items.values_mut() {
                    replace(v, project);
                }
            }
            _ => {}
        }
    }
    let mut value: Value = serde_json::from_str(include_str!("../fixtures/app-bootstrap.json"))
        .expect("compiled fixture JSON");
    replace(&mut value, &project.to_string_lossy());
    value
}
fn error(message: impl ToString) -> RpcError {
    RpcError::new("FIXTURE_BOOTSTRAP_INVALID", message.to_string())
}
fn project_text(project: &Path) -> Result<&str, RpcError> {
    project
        .to_str()
        .ok_or_else(|| error("The generated Project path must be valid UTF-8"))
}
fn require_single_project(registry: &Value, project: &Path) -> Result<(), RpcError> {
    let path = project_text(project)?;
    let projects = registry["projects"].as_array();
    if !projects.is_some_and(|p| p.len() == 1 && p[0]["path"].as_str() == Some(path))
        || !registry["links"].as_array().is_some_and(Vec::is_empty)
        || !registry["projectGroups"]
            .as_array()
            .is_some_and(Vec::is_empty)
    {
        return Err(error(
            "Only one generated Project and empty Link sets have fixture parity coverage",
        ));
    }
    Ok(())
}
fn require_recent_project(recent: &Value, project: &Path) -> Result<(), RpcError> {
    let path = project_text(project)?;
    if !recent.as_array().is_some_and(|items| {
        items.is_empty() || (items.len() == 1 && items[0]["path"].as_str() == Some(path))
    }) {
        return Err(error(
            "Recent Projects must be empty or contain only the generated Project",
        ));
    }
    Ok(())
}
pub(crate) struct Bootstrap {
    pub(crate) populate_transcript: bool,
    copy: RegistryCopy,
    _writer: Writer,
    snapshot: Snapshot,
    recent: Value,
    accounts: Accounts,
    catalog: Value,
    status: Value,
}
impl Bootstrap {
    pub(crate) fn new(isolation: Isolation, project: &Path) -> Result<Self, RpcError> {
        project_text(project)?;
        let fixture = generated(project);
        require_recent_project(&fixture["recent"], project)?;
        require_single_project(&fixture["registry"], project)?;
        let copy = RegistryCopy::create(
            isolation,
            Seeds {
                registry: Some(serde_json::to_vec(&fixture["registry"]).map_err(error)?),
                recent: Some(serde_json::to_vec(&fixture["recent"]).map_err(error)?),
            },
        )
        .map_err(error)?;
        let active = Arc::new(|| Ok(())); // Internal only; actor checks live Project readiness before every use.
        let writer = copy
            .writer(
                active.clone(),
                Arc::new(|| "2026-01-01T00:00:00.000Z".into()),
            )
            .map_err(error)?;
        Self::from_copy(copy, writer, project, fixture)
    }
    // Validate the actual normalized values we serve, after copying and acquiring the writer.
    fn from_copy(
        copy: RegistryCopy,
        writer: Writer,
        project: &Path,
        fixture: Value,
    ) -> Result<Self, RpcError> {
        let reader = copy.reader(Arc::new(|| Ok(()))).map_err(error)?;
        let snapshot = reader.snapshot().map_err(error)?;
        require_single_project(snapshot.value(), project)?;
        let recent = reader.recent().map_err(error)?;
        require_recent_project(&recent, project)?;
        Ok(Self {
            populate_transcript: false,
            copy,
            _writer: writer,
            snapshot,
            recent,
            accounts: Accounts::parse(None).map_err(error)?,
            catalog: fixture["catalog"].clone(),
            status: fixture["status"].clone(),
        })
    }
    pub(crate) fn check(&self) -> Result<(), RpcError> {
        let reader = self.copy.reader(Arc::new(|| Ok(()))).map_err(error)?;
        self.snapshot.check().map_err(error)?;
        if reader.recent().map_err(error)? != self.recent {
            return Err(error("Fixture recent metadata changed"));
        }
        Ok(())
    }
    pub(crate) fn validate_send(&self, request: &Value) -> Result<(), RpcError> {
        self.check()?;
        let unsupported = || {
            RpcError::new("FIXTURE_UNSUPPORTED", "This fixture accepts only the advertised scripted text model and ordinary Ask mode")
        };
        if request["model"] != "scripted"
            || request
                .get("permissionMode")
                .is_some_and(|v| !v.is_null() && v != "ask")
            || ["images", "files"].iter().any(|key| {
                request
                    .get(*key)
                    .is_some_and(|v| !v.is_null() && !v.as_array().is_some_and(Vec::is_empty))
            })
            || ["effort"]
                .iter()
                .any(|key| request.get(*key).is_some_and(|v| !v.is_null()))
            || request.get("replies").is_some_and(|v| {
                !v.is_null() && (request["provider"] != "kiro" || (v != "concise" && v != "normal"))
            })
            || ["fastMode", "ultracode"].iter().any(|key| {
                request
                    .get(*key)
                    .is_some_and(|v| !v.is_null() && v != &Value::Bool(false))
            })
        {
            return Err(unsupported());
        }
        let fields = [
            "projectPath",
            "sessionId",
            "worktreeId",
            "body",
            "prompt",
            "clientMessageId",
            "delivery",
            "provider",
            "model",
            "permissionMode",
            "images",
            "files",
            "effort",
            "replies",
            "fastMode",
            "ultracode",
        ];
        if request
            .as_object()
            .is_none_or(|v| v.keys().any(|key| !fields.contains(&key.as_str())))
        {
            return Err(unsupported());
        }
        Ok(())
    }
    pub(crate) fn call(
        &self,
        method: &str,
        args: &[Value],
        project: &Path,
        state: Value,
    ) -> RpcResult {
        self.check()?;
        let path = project_text(project)?;
        let scope = args.first().unwrap_or(&Value::Null);
        if matches!(
            method,
            "agent:models" | "agent:cli-status" | "accounts:scope"
        ) && !(scope.is_null() && method != "accounts:scope")
            && scope.as_str() != Some(path)
        {
            return Err(RpcError::new(
                "ISOLATED_SCOPE_ONLY",
                "Choose this generated Project",
            ));
        }
        if (method == "accounts:list"
            && args
                .first()
                .is_some_and(|v| v != &Value::Null && v != &json!(false)))
            || (method == "accounts:scope"
                && args
                    .get(1)
                    .is_some_and(|v| v != &Value::Null && v != &json!(false)))
        {
            return Err(RpcError::new("FIXTURE_UNSUPPORTED", "Account refresh requires a real account service; this fixture exposes saved metadata only"));
        }
        let registry = self.snapshot.value();
        let projects = registry["projects"]
            .as_array()
            .ok_or_else(|| error("The stored registry Projects must be an array"))?;
        match method {
            "project:registry" => Ok(json!(projects)),
            "project:recent" => Ok(self.recent.clone()),
            "project:known" => Ok(json!(projects.iter().map(|p| json!({"path":p["path"],"name":p["name"],"openedAt":p["openedAt"]})).collect::<Vec<_>>())),
            "canvas:links" => Ok(registry["links"].clone()),
            "link:list" => Ok(registry["projectGroups"].clone()),
            "canvas:snapshot" => { let mut value=registry.clone(); value["states"]=json!([{"path":project,"state":state}]); Ok(value) },
            "agent:models" => Ok(self.catalog.clone()),
            "agent:cli-status" => Ok(self.status.clone()),
            "accounts:list" => Ok(self.accounts.snapshot()),
            "accounts:scope" => self.accounts.scope_snapshot(&jsjson::js_string(path)).map_err(error),
            "accounts:scopes" => projects
                .iter()
                .map(|p| {
                    let accounts = self.accounts.runs_on(p["path"].as_str().unwrap_or_default()).map_err(error)?;
                    Ok(json!({"key":p["path"],"name":p["name"],"kind":"project","projects":[{"id":p["id"],"path":p["path"],"name":p["name"]}],"accounts":accounts,"cleanupWarnings":{}}))
                })
                .collect(),
            _ => Err(RpcError::new("FIXTURE_UNSUPPORTED", "This fixture does not implement that service")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use milagre_owner_store::Policy;
    use milagre_owner_wire::IsolatedProfile;
    #[test]
    fn bootstrap_rejects_unmodeled_registry_shapes() {
        let profile = IsolatedProfile::create().unwrap();
        let isolation = Isolation::create(profile.path(), &Policy::system()).unwrap();
        let project = isolation.project(Path::new("fixture")).unwrap();
        let registry = generated(&project)["registry"].clone();
        require_single_project(&registry, &project).unwrap();
        for field in ["links", "projectGroups"] {
            let mut changed = registry.clone();
            changed[field] = json!([{"id":"link"}]);
            assert_eq!(
                require_single_project(&changed, &project).unwrap_err().code,
                "FIXTURE_BOOTSTRAP_INVALID"
            );
            changed[field] = Value::Null;
            assert!(require_single_project(&changed, &project).is_err());
            changed.as_object_mut().unwrap().remove(field);
            assert!(require_single_project(&changed, &project).is_err());
        }
        let mut changed = registry.clone();
        changed["projects"]
            .as_array_mut()
            .unwrap()
            .push(registry["projects"][0].clone());
        assert!(require_single_project(&changed, &project).is_err());
        for projects in [
            json!([]),
            json!([{"path":"/other/project"}]),
            Value::Null,
            json!([null]),
            json!([1]),
            json!(["project"]),
            json!([[]]),
            json!([{}]),
        ] {
            changed["projects"] = projects;
            assert!(require_single_project(&changed, &project).is_err());
        }
        changed.as_object_mut().unwrap().remove("projects");
        assert!(require_single_project(&changed, &project).is_err());
    }
    #[test]
    fn bootstrap_recent_projects_are_empty_or_the_generated_project() {
        let profile = IsolatedProfile::create().unwrap();
        let isolation = Isolation::create(profile.path(), &Policy::system()).unwrap();
        let project = isolation.project(Path::new("fixture")).unwrap();
        let recent = generated(&project)["recent"].clone();
        require_recent_project(&recent, &project).unwrap();
        require_recent_project(&json!([]), &project).unwrap();
        for changed in [
            Value::Null,
            json!({}),
            json!([null]),
            json!([1]),
            json!(["project"]),
            json!([[]]),
            json!([{}]),
            json!([{"path":"/other/project"}]),
            json!([recent[0], recent[0]]),
        ] {
            assert_eq!(
                require_recent_project(&changed, &project).unwrap_err().code,
                "FIXTURE_BOOTSTRAP_INVALID"
            );
        }
    }
    #[test]
    fn bootstrap_validates_readback_after_copy_and_writer_acquisition() {
        // The immutable seed passes in every case. Only the owned copy changes,
        // after its real writer is acquired and before the production readback.
        for mutation in ["none", "links", "recent"] {
            let profile = IsolatedProfile::create().unwrap();
            let isolation = Isolation::create(profile.path(), &Policy::system()).unwrap();
            let project = isolation.project(Path::new("fixture")).unwrap();
            let other = isolation.project(Path::new("other")).unwrap();
            let fixture = generated(&project);
            require_single_project(&fixture["registry"], &project).unwrap();
            require_recent_project(&fixture["recent"], &project).unwrap();
            let copy = RegistryCopy::create(
                isolation,
                Seeds {
                    registry: Some(serde_json::to_vec(&fixture["registry"]).unwrap()),
                    recent: Some(serde_json::to_vec(&fixture["recent"]).unwrap()),
                },
            )
            .unwrap();
            let writer = copy
                .writer(Arc::new(|| Ok(())), Arc::new(|| "unused".into()))
                .unwrap();
            match mutation {
                "links" => {
                    let mut changed = fixture["registry"].clone();
                    changed["links"] = json!([{"id":"unexpected-link"}]);
                    std::fs::write(
                        copy.path().join("project-registry.json"),
                        serde_json::to_vec(&changed).unwrap(),
                    )
                    .unwrap();
                    assert_eq!(
                        copy.reader(Arc::new(|| Ok(())))
                            .unwrap()
                            .snapshot()
                            .unwrap()
                            .value()["links"],
                        changed["links"]
                    );
                }
                "recent" => {
                    let changed = json!([{"path":other,"name":"other","openedAt":""}]);
                    std::fs::write(
                        copy.path().join("recent-projects.json"),
                        serde_json::to_vec(&changed).unwrap(),
                    )
                    .unwrap();
                    assert_eq!(
                        copy.reader(Arc::new(|| Ok(()))).unwrap().recent().unwrap(),
                        changed
                    );
                }
                _ => {}
            }
            match Bootstrap::from_copy(copy, writer, &project, fixture) {
                Ok(bootstrap) => {
                    assert_eq!(mutation, "none", "changed readback was admitted");
                    bootstrap.check().unwrap();
                }
                Err(error) => {
                    assert_ne!(mutation, "none", "unchanged copy was refused");
                    assert_eq!(error.code, "FIXTURE_BOOTSTRAP_INVALID");
                    assert_eq!(
                        error.message,
                        if mutation == "links" {
                            "Only one generated Project and empty Link sets have fixture parity coverage"
                        } else {
                            "Recent Projects must be empty or contain only the generated Project"
                        }
                    );
                }
            }
        }
    }
    #[test]
    fn non_utf8_project_is_refused_before_creating_a_registry_copy() {
        use std::{ffi::OsString, os::unix::ffi::OsStringExt};
        let profile = IsolatedProfile::create().unwrap();
        let isolation = Isolation::create(profile.path(), &Policy::system()).unwrap();
        let project = isolation.root().join(OsString::from_vec(vec![0xff]));
        let before = std::fs::read_dir(isolation.root()).unwrap().count();
        // Missing path values must not compare equal to project.to_str() == None.
        for error in [
            require_single_project(
                &json!({"projects":[{}],"links":[],"projectGroups":[]}),
                &project,
            )
            .unwrap_err(),
            require_recent_project(&json!([{}]), &project).unwrap_err(),
            Bootstrap::new(isolation.clone(), &project).err().unwrap(),
        ] {
            assert_eq!(error.code, "FIXTURE_BOOTSTRAP_INVALID");
            assert_eq!(
                error.message,
                "The generated Project path must be valid UTF-8"
            );
        }
        assert_eq!(std::fs::read_dir(isolation.root()).unwrap().count(), before);
    }
    #[test]
    fn registry_writer_is_exclusive_and_send_options_fail_closed() {
        let profile = IsolatedProfile::create().unwrap();
        let isolation = Isolation::create(profile.path(), &Policy::system()).unwrap();
        let project = isolation.project(Path::new("fixture")).unwrap();
        let bootstrap = Bootstrap::new(isolation, &project).unwrap();
        assert!(bootstrap
            .copy
            .writer(Arc::new(|| Ok(())), Arc::new(|| "unused".into()))
            .is_err());
        let base = json!({"model":"scripted","body":"hello","permissionMode":"ask","images":[],"files":[],"fastMode":false});
        bootstrap.validate_send(&base).unwrap();
        // The production composer sends Claude's style preference for every provider.
        // Kiro/ACP does not interpret it; retain the field in the owner request.
        for style in ["concise", "normal"] {
            let mut request = base.clone();
            request["provider"] = json!("kiro");
            request["replies"] = json!(style);
            bootstrap.validate_send(&request).unwrap();
            request["provider"] = json!("claude");
            assert!(bootstrap.validate_send(&request).is_err());
        }
        let mut kiro = base.clone();
        kiro["provider"] = json!("kiro");
        kiro["replies"] = Value::Null;
        bootstrap.validate_send(&kiro).unwrap();
        for value in [
            json!("verbose"),
            json!("Concise"),
            json!(""),
            json!(2),
            json!(true),
            json!(["concise"]),
            json!({}),
        ] {
            kiro["replies"] = value;
            assert_eq!(
                bootstrap.validate_send(&kiro).unwrap_err().code,
                "FIXTURE_UNSUPPORTED"
            );
        }
        for (key, value) in [
            ("model", json!("real-model")),
            ("permissionMode", json!("full")),
            ("images", json!(["image"])),
            ("files", json!(["outside"])),
            ("effort", json!("high")),
            ("replies", json!(2)),
            ("fastMode", json!(true)),
            ("env", json!({})),
            ("cwd", json!("/tmp")),
        ] {
            let mut request = base.clone();
            request[key] = value;
            assert_eq!(
                bootstrap.validate_send(&request).unwrap_err().code,
                "FIXTURE_UNSUPPORTED"
            );
        }
    }
}
