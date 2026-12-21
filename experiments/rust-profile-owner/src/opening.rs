//! `project:open` and `project:current` (runtime.cjs `openProject`, project-registry.cjs `add`, recent-projects.cjs
//! `rememberProject` and `launchProject`): a folder's Project opened here, registered and moved first in the list.
//!
//! A saved Project outside this isolated copy is kept as it is and never looked at.
use super::*;
use milagre_registry::links::{end_kept, remote_link};

const REGISTRY: &str = "project-registry.json";
const RECENT: &str = "recent-projects.json";

impl Profile {
    pub(super) fn project_open(
        &self,
        core: &mut Core,
        requested: &Value,
        publication: &milagre_owner_wire::Publication<'_>,
    ) -> RpcResult {
        let requested = requested
            .as_str()
            .filter(|path| Path::new(path).is_absolute())
            .ok_or_else(|| failed("Choose a folder."))?;
        if self.is_chats_home(requested) {
            return Err(RpcError::new(
                "NOT_SUPPORTED",
                "The Rust profile owner doesn't serve the Chats home yet.",
            ));
        }
        std::fs::canonicalize(requested)
            .map_err(|error| crate::settings::io(error, "realpath", Path::new(requested)))?;
        let identity = self.discover(Path::new(requested))?.value;
        let path = identity["path"]
            .as_str()
            .ok_or_else(|| failed("The Project's folder is unknown."))?
            .to_owned();
        let project = self.read_project(core, &path, publication)?;
        self.register_project(core, &identity)?;
        if let Err(error) = self.remember_recent(core, &identity) {
            eprintln!(
                "Milagre couldn't save the recent projects list: {}",
                error.message
            );
        }
        self.refresh_diffs_on_first_read(core, &path, &project["state"]);
        Ok(self.stamp(core, project))
    }

    /// The Project a window without one shows: the folder the host was started in, or the latest one that still opens.
    pub(super) fn project_current(
        &self,
        core: &mut Core,
        publication: &milagre_owner_wire::Publication<'_>,
    ) -> RpcResult {
        let started = self
            .cwd
            .as_deref()
            .filter(|cwd| *cwd != Path::new("/"))
            .filter(|cwd| {
                self.discover(cwd)
                    .is_ok_and(|identity| identity.value["git"] == true)
            })
            .map(|cwd| json!(cwd));
        let target = match started {
            Some(cwd) => Some(cwd),
            None => self
                .recent()?
                .into_iter()
                .map(|entry| entry["path"].clone())
                .find(|path| {
                    path.as_str()
                        .is_some_and(|path| self.discover(Path::new(path)).is_ok())
                }),
        };
        match target {
            Some(path) => self.project_open(core, &path, publication),
            None if self.chats_home.exists() => {
                self.project_open(core, &json!(self.chats_home), publication)
            }
            None => Ok(Value::Null),
        }
    }

    fn inside(&self, path: &str) -> bool {
        Path::new(path).starts_with(self.isolation.root())
    }

    /// project-registry.cjs `gone`: a Project whose folder or repository no longer exists.
    fn gone(&self, entry: &Value) -> bool {
        let text = |key: &str| entry[key].as_str().unwrap_or_default();
        let (id, path) = (text("id"), text("path"));
        (self.inside(path) && !Path::new(path).is_dir())
            || (id != path && self.inside(id) && !Path::new(id).exists())
    }

    fn register_project(&self, core: &Core, identity: &Value) -> Result<(), RpcError> {
        let snapshot = self.registry.snapshot().map_err(failed)?;
        let saved = snapshot.value();
        let rows = saved["projects"].as_array().cloned().unwrap_or_default();
        let fields = identity.as_object().cloned().unwrap_or_default();
        if rows.first().is_some_and(|top| {
            fields
                .iter()
                .all(|(key, value)| top.get(key) == Some(value))
        }) {
            return Ok(());
        }
        let position = rows
            .iter()
            .find(|entry| entry["id"] == identity["id"])
            .map_or(Value::Null, |entry| entry["position"].clone());
        let mut first = Value::Object(fields);
        first["position"] = position;
        first["openedAt"] = json!(milagre_owner_store::ownership::iso(now_ms()));
        let mut projects = vec![first];
        projects.extend(rows.into_iter().filter(|entry| {
            entry["id"] != identity["id"] && entry["path"] != identity["path"] && !self.gone(entry)
        }));
        let ids: Vec<Value> = projects.iter().map(|entry| entry["id"].clone()).collect();
        let (remote, links): (Vec<Value>, Vec<Value>) = saved["links"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|link| {
                jsjson::truthy(link.get("sharedChat"))
                    || (end_kept(&link["a"], &ids) && end_kept(&link["b"], &ids))
            })
            .cloned()
            .partition(remote_link);
        let raw = core.settings.files.value(REGISTRY);
        let mut data = Map::new();
        data.insert("scanned".into(), json!(raw["scanned"] == true));
        data.insert("projects".into(), json!(projects));
        if raw["projects"].is_array() {
            data.insert("projectGroups".into(), saved["projectGroups"].clone());
        }
        data.insert(
            "worktreePositions".into(),
            saved["worktreePositions"].clone(),
        );
        data.insert("links".into(), json!(links));
        if !remote.is_empty() {
            data.insert("remoteLinks".into(), json!(remote));
        }
        snapshot.check().map_err(failed)?;
        self.save_list(core, REGISTRY, &Value::Object(data))
    }

    fn remember_recent(&self, core: &Core, identity: &Value) -> Result<(), RpcError> {
        let raw = core.settings.files.value(RECENT);
        let mut seen = HashSet::new();
        let entries: Vec<Value> = raw
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|entry| {
                let path = entry["path"]
                    .as_str()
                    .filter(|p| Path::new(p).is_absolute())?;
                if !seen.insert(path.to_owned()) || (self.inside(path) && !Path::new(path).is_dir())
                {
                    return None;
                }
                let name = entry["name"].as_str().filter(|name| !name.is_empty());
                Some(json!({
                    "path": path,
                    "name": name.map_or_else(|| project_name(path), str::to_owned),
                    "openedAt": entry["openedAt"].as_str().unwrap_or_default(),
                }))
            })
            .collect();
        if entries
            .first()
            .is_some_and(|top| top["path"] == identity["path"])
        {
            return Ok(());
        }
        let path = identity["path"].as_str().unwrap_or_default();
        let mut list = vec![json!({
            "path": path,
            "name": project_name(path),
            "openedAt": milagre_owner_store::ownership::iso(now_ms()),
        })];
        list.extend(entries.into_iter().filter(|entry| entry["path"] != path));
        self.save_list(core, RECENT, &json!(list))
    }

    fn save_list(&self, core: &Core, file: &str, value: &Value) -> Result<(), RpcError> {
        core.settings
            .files
            .write(file, crate::settings::pretty(value, 0).as_bytes(), false)
    }
}
