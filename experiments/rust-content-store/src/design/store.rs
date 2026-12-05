//! Two-phase revisions keep rendering outside the Rust scene model while making
//! fresh source/HTML pairing mandatory. Prepared values cannot be constructed or
//! mutated by callers, and commit rechecks both version and kit authority.
use super::*;
use crate::{interactive_of, last, positive_version, summary, ArtifactStore, Dir};
use std::{collections::HashMap, path::PathBuf};

pub type KitReader<'a> = dyn Fn(&Value) -> Result<Value> + 'a;
pub type Renderer<'a> = dyn Fn(&Value) -> Result<String> + 'a;

const KIND_MISMATCH: &str = "A design stays layers or interactive HTML for all its versions. Use a new id for the other kind, such as an interactive version of a layer design.";
const MIN_SCREEN: i64 = 16;

/// A Project's kits and the renderer for screens that follow them: reads with one follow the latest kit version.
#[derive(Clone, Copy)]
pub struct Live<'a> {
    pub read_kit: &'a KitReader<'a>,
    pub renderer: &'a Renderer<'a>,
}

enum Content {
    Layers(Value),
    Interactive(String),
}
pub struct PreparedDesign {
    store: PathBuf,
    chat: String,
    id: String,
    base_version: u64,
    content: Content,
    base_kit: Option<Value>,
    entry: Value,
    apply: bool,
}
impl PreparedDesign {
    /// The layer document this revision saves; an interactive design has none.
    pub fn document(&self) -> Option<&Value> {
        match &self.content {
            Content::Layers(document) => Some(document),
            Content::Interactive(_) => None,
        }
    }
    pub fn id(&self) -> &str {
        &self.id
    }
    pub fn version(&self) -> u64 {
        self.base_version + 1
    }
}
fn editable(existing: Option<&Value>) -> Result<()> {
    if existing.is_some_and(|meta| crate::validation::format_of(last(meta)) != "design") {
        return Err(error("Artifacts and Designs use separate formats. Create a new id instead of changing formats."));
    }
    Ok(())
}
fn version(request: &Value, existing: Option<&Value>) -> Result<u64> {
    let actual = existing
        .map(|meta| positive_version(&last(meta)["version"]))
        .transpose()?
        .unwrap_or(0);
    match request.get("expectedVersion") {
        None if actual > 0 => Err(error(format!(
            "Read this design before revising it, then send expectedVersion {actual}."
        ))),
        None => Ok(actual),
        Some(expected) => {
            let expected = crate::validation::integer(expected)
                .filter(|number| *number >= 0)
                .ok_or_else(|| error("expectedVersion must be a non-negative integer."))?
                as u64;
            if expected != actual {
                return Err(Error::coded("DESIGN_VERSION_CONFLICT",format!("Design version conflict: expected version {expected}, but the latest is {actual}. Read the design again before applying your changes.")));
            }
            Ok(actual)
        }
    }
}
/// `liveDesigns.verify`: a kit the document kept from the version it came from was checked when that version was saved.
fn verify_kit(
    chat: &str,
    document: &Value,
    base: Option<&Value>,
    reader: &KitReader<'_>,
) -> Result<()> {
    if let Some(kit) = document.get("kit").filter(|kit| Some(*kit) != base) {
        let saved = reader(&json!({"chatId":chat,"id":kit["id"],"version":kit["version"]}))?;
        if !kit::equivalent(kit, &saved) {
            return Err(error("The pinned kit differs from this Project's saved version. Read it with design_kit_read and use that snapshot."));
        }
    }
    kit::validate_consistency(document)
}
fn kit_fields(entry: &mut Value, document: &Value) {
    if let Some(kit) = document.get("kit") {
        entry["kit"] = json!({"id":kit["id"],"version":kit["version"],"title":kit["title"],"fingerprint":live::fingerprint(kit)});
    }
    if yes(document, "kitFrozen") {
        entry["kitFrozen"] = json!(true);
    }
    if let Some(consistency) = document.get("consistency") {
        entry["consistency"] = json!({"mode":consistency["mode"]});
    }
}
fn entry(base: u64, title: Value, group: Option<Value>, document: &Value, time: u64) -> Value {
    let mut entry = json!({"version":base+1,"title":title});
    if let Some(group) = group.filter(|group| jsjson::truthy(Some(group))) {
        entry["group"] = group;
    }
    kit_fields(&mut entry, document);
    for field in ["width", "height"] {
        entry[field] = document[field].clone();
    }
    entry["format"] = json!("design");
    entry["createdAt"] = json!(time);
    entry
}
fn interactive_entry(
    base: u64,
    title: Value,
    group: Option<Value>,
    width: Value,
    height: Value,
    time: u64,
) -> Value {
    let mut entry = json!({"version":base+1,"title":title});
    if let Some(group) = group.filter(|group| jsjson::truthy(Some(group))) {
        entry["group"] = group;
    }
    entry["width"] = width;
    entry["height"] = height;
    entry["format"] = json!("design");
    entry["interactive"] = json!(true);
    entry["createdAt"] = json!(time);
    entry
}
fn screen_size(value: Option<&Value>, fallback: &Value) -> Value {
    value
        .and_then(crate::validation::integer)
        .filter(|value| (MIN_SCREEN..=3840).contains(value))
        .map(|value| json!(value))
        .unwrap_or_else(|| fallback.clone())
}
fn length(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Array(values)) => !values.is_empty(),
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Object(values)) => jsjson::truthy(values.get("length")),
        _ => false,
    }
}

/// Kit reads for one request, keyed like design-kit-live.cjs: a failed read follows nothing.
struct Kits<'a> {
    chat: &'a str,
    reader: &'a KitReader<'a>,
    cache: HashMap<String, Option<Value>>,
}
impl Kits<'_> {
    fn read(&mut self, id: &Value, version: Option<&Value>) -> Option<Value> {
        let key = format!(
            "\n{}@{}",
            jsjson::property_key(Some(id)),
            version.map_or("latest".into(), jsjson::to_string)
        );
        let (chat, reader) = (self.chat, self.reader);
        self.cache
            .entry(key)
            .or_insert_with(|| {
                let mut request = json!({"chatId":chat,"id":id});
                if let Some(version) = version {
                    request["version"] = version.clone();
                }
                reader(&request).ok()
            })
            .clone()
    }
    /// The newer kit version a screen pinned to `pin` follows, or None: frozen, already latest, or pinned to a kit that
    /// isn't in this scope's history. A list entry saved before fingerprints keeps its saved version.
    fn followable(&mut self, pin: Option<&Value>, frozen: bool) -> Option<Value> {
        let pin = pin.filter(|pin| jsjson::truthy(pin.get("fingerprint")))?;
        if frozen {
            return None;
        }
        let pinned = self.read(&pin["id"], Some(&pin["version"]))?;
        let latest = self.read(&pin["id"], None);
        if pin["fingerprint"].as_str() != Some(live::fingerprint(&pinned).as_str()) {
            return None;
        }
        latest.filter(|latest| {
            latest["version"].as_f64().unwrap_or(f64::NAN)
                > pin["version"].as_f64().unwrap_or(f64::NAN)
        })
    }
}

impl ArtifactStore {
    /// `liveDesigns.follow`: the latest version of a layer design on the newest version of its kit, rebased once and kept
    /// beside the version it came from.
    pub(crate) fn follow(
        &self,
        folder: &Dir,
        current: Value,
        chat: &str,
        live: Live<'_>,
    ) -> Result<Value> {
        let Some(pinned) = current["document"].get("kit").cloned() else {
            return Ok(current);
        };
        if current["version"] != current["latest"] {
            return Ok(current);
        }
        let mut kits = Kits {
            chat,
            reader: live.read_kit,
            cache: HashMap::new(),
        };
        let mut pin = pinned.clone();
        pin["fingerprint"] = json!(live::fingerprint(&pinned));
        let Some(kit) = kits.followable(Some(&pin), yes(&current["document"], "kitFrozen")) else {
            return Ok(current);
        };
        let directory = folder.child(crate::validation::id(&current["id"])?, false)?;
        let name = format!(
            "v{}.kit.{}.{}.{}.json",
            jsjson::to_string(&current["version"]),
            jsjson::property_key(Some(&pinned["id"])),
            jsjson::to_string(&kit["version"]),
            live::fingerprint(&kit)
        );
        let saved = match crate::read_json(&directory, &name, 128 * 1024 * 1024) {
            Ok(saved) => Some(saved),
            Err(error) if error.missing() => None,
            Err(error) => return Err(error),
        };
        let saved = match saved {
            Some(saved) => saved,
            None => {
                let rebuilt = (|| -> Result<Value> {
                    let (document, local) = live::rebase(&current["document"], &kit)?;
                    kit::validate_consistency(&document)?;
                    let before = live::layout_messages(&current["document"])?;
                    let layout = live::layout_messages(&document)?
                        .into_iter()
                        .filter(|message| !before.contains(message))
                        .collect::<Vec<_>>();
                    let html = (live.renderer)(&document)?;
                    Ok(json!({"document":document,"html":html,"local":local,"layout":layout}))
                })();
                let rebuilt = match rebuilt {
                    Ok(rebuilt) => rebuilt,
                    Err(error) => {
                        let mut current = current;
                        current["kitBroken"] =
                            json!({"version":kit["version"],"message":error.message});
                        return Ok(current);
                    }
                };
                directory.atomic(&name, jsjson::to_string(&rebuilt).as_bytes(), || Ok(()))?;
                rebuilt
            }
        };
        let mut current = current;
        current["html"] = saved["html"].clone();
        current["document"] = saved["document"].clone();
        let mut summary = json!({"id":kit["id"],"version":kit["version"]});
        if let Some(title) = kit.get("title") {
            summary["title"] = title.clone();
        }
        current["kit"] = summary;
        let mut followed = json!({"from":pinned["version"],"to":kit["version"]});
        for key in ["local", "layout"] {
            if saved[key]
                .as_array()
                .is_some_and(|values| !values.is_empty())
            {
                followed[key] = saved[key].clone();
            }
        }
        current["kitFollowed"] = followed;
        Ok(current)
    }
    /// `liveDesigns.entry`: a listed design's newest version names the kit version its screen follows.
    pub(crate) fn follow_entries(
        &self,
        metas: &[Value],
        chat: &str,
        read_kit: &KitReader<'_>,
    ) -> Vec<Value> {
        let mut kits = Kits {
            chat,
            reader: read_kit,
            cache: HashMap::new(),
        };
        metas
            .iter()
            .map(|meta| {
                let mut entry = last(meta).clone();
                if let Some(kit) = kits.followable(entry.get("kit"), yes(&entry, "kitFrozen")) {
                    let from = entry["kit"]["version"].clone();
                    entry["kit"]["version"] = kit["version"].clone();
                    entry["kitFollowed"] = json!({"from":from,"to":kit["version"]});
                }
                summary(meta, &entry)
            })
            .collect()
    }
    /// Prepare a new Design, a version-checked replacement, or a variant of one
    /// retained saved revision. No preview or metadata is published here.
    pub fn prepare_design_show(
        &mut self,
        request: &Value,
        read_kit: &KitReader<'_>,
        renderer: &Renderer<'_>,
    ) -> Result<PreparedDesign> {
        (self.active)()?;
        let folder = self.chat(request, false)?;
        let title = request["title"]
            .as_str()
            .filter(|title| !trim(title).is_empty())
            .ok_or_else(|| error("A design needs a title."))?;
        let id = match request.get("id").filter(|id| !id.is_null()) {
            Some(id) => crate::validation::id(id)?.to_owned(),
            None => self.fresh_id(true)?,
        };
        let existing = if yes(request, "id") {
            folder
                .as_ref()
                .map(|folder| self.load(folder, &id, false))
                .transpose()?
                .flatten()
        } else {
            None
        };
        if existing.is_none()
            && yes(request, "id")
            && folder
                .as_ref()
                .map(|folder| self.load(folder, &id, true))
                .transpose()?
                .flatten()
                .is_some()
        {
            return Err(error(format!("The design {id} was deleted. Use a new id.")));
        }
        editable(existing.as_ref())?;
        let base = version(request, existing.as_ref())?;
        let chat = sid(request, "chatId");
        let source = if let Some(from) = request.get("from") {
            if has(request, "document") || has(request, "html") {
                return Err(error("Send document, html OR from, not two of them."));
            }
            let source_id = crate::validation::id(&from["id"])?;
            let saved = folder
                .as_ref()
                .map(|folder| self.load(folder, source_id, false))
                .transpose()?
                .flatten()
                .ok_or_else(|| {
                    error(format!(
                        "The design {source_id} to start from is no longer available."
                    ))
                })?;
            editable(Some(&saved))?;
            let folder = folder.as_ref().unwrap();
            let current = self.read_version(folder, &saved, from.get("version"))?;
            Some(self.follow(folder, current, &chat, Live { read_kit, renderer })?)
        } else {
            if has(request, "operations") || has(request, "edits") {
                return Err(error(
                    "operations and edits go with from; to revise a design in place, use design_apply.",
                ));
            }
            None
        };
        if has(request, "html") && has(request, "document") {
            return Err(error("Send document OR html, not both."));
        }
        let interactive = has(request, "html")
            || source
                .as_ref()
                .is_some_and(|source| source["interactive"] == json!(true));
        if existing
            .as_ref()
            .is_some_and(|meta| interactive_of(last(meta)) != interactive)
        {
            return Err(error(KIND_MISMATCH));
        }
        let group = if let Some(group) = request["group"].as_str() {
            Some(json!(crate::validation::slice(trim(group), 60)))
        } else {
            existing
                .as_ref()
                .and_then(|meta| last(meta).get("group"))
                .or_else(|| source.as_ref().and_then(|source| source.get("group")))
                .cloned()
        };
        let title = json!(crate::validation::slice(trim(title), 120));
        if interactive {
            if source.is_some() && has(request, "operations") {
                return Err(error("This design is interactive HTML: change the copy with edits, not layer operations."));
            }
            let html = html::check_html(&match &source {
                Some(source) if length(request.get("edits")) => json!(html::edit_html(
                    source["html"].as_str().unwrap_or_default(),
                    &request["edits"]
                )?),
                Some(source) => source["html"].clone(),
                None => request["html"].clone(),
            })?;
            let screen = existing.as_ref().map(last).or(source.as_ref());
            if screen.is_none() && (!has(request, "width") || !has(request, "height")) {
                return Err(error("An interactive design needs its screen width and height, such as 390 by 844 for a phone."));
            }
            let fallback = |key: &str, default: u64| {
                screen
                    .and_then(|screen| screen.get(key))
                    .filter(|value| !value.is_null())
                    .cloned()
                    .unwrap_or(json!(default))
            };
            let entry = interactive_entry(
                base,
                title,
                group,
                screen_size(request.get("width"), &fallback("width", 1280)),
                screen_size(request.get("height"), &fallback("height", 800)),
                self.runtime.now_ms(),
            );
            return Ok(PreparedDesign {
                store: self.path.clone(),
                chat,
                id,
                base_version: base,
                content: Content::Interactive(html),
                base_kit: None,
                entry,
                apply: false,
            });
        }
        if has(request, "edits") {
            return Err(error("This design is made of layers: change the copy with operations. edits are for interactive designs."));
        }
        let prior = existing
            .as_ref()
            .map(|existing| self.read_version(folder.as_ref().unwrap(), existing, None))
            .transpose()?
            .map(|current| current["document"].clone());
        let document = if let Some(source) = &source {
            if length(request.get("operations")) {
                apply_operations(&source["document"], &request["operations"], None)?
            } else {
                validate_document(&source["document"])?
            }
        } else {
            let mut document = request.get("document").cloned().unwrap_or(json!({}));
            if !yes(&document, "consistency") {
                if let Some(consistency) = prior.as_ref().and_then(|prior| prior.get("consistency"))
                {
                    if let Some(map) = document.as_object_mut() {
                        map.insert("consistency".into(), consistency.clone());
                    }
                }
            }
            validate_document(&document)?
        };
        let base_kit = source
            .as_ref()
            .map(|source| &source["document"])
            .or(prior.as_ref())
            .and_then(|document| document.get("kit"))
            .cloned();
        verify_kit(&chat, &document, base_kit.as_ref(), read_kit)?;
        let entry = entry(base, title, group, &document, self.runtime.now_ms());
        Ok(PreparedDesign {
            store: self.path.clone(),
            chat,
            id,
            base_version: base,
            content: Content::Layers(document),
            base_kit,
            entry,
            apply: false,
        })
    }
    pub fn prepare_design_apply(
        &mut self,
        request: &Value,
        read_kit: &KitReader<'_>,
        renderer: &Renderer<'_>,
    ) -> Result<PreparedDesign> {
        (self.active)()?;
        let folder = self.chat(request, false)?;
        let id = crate::validation::id(&request["id"])?;
        let existing = folder
            .as_ref()
            .map(|folder| self.load(folder, id, false))
            .transpose()?
            .flatten()
            .ok_or_else(|| error("This design is no longer available."))?;
        editable(Some(&existing))?;
        let base = version(request, Some(&existing))?;
        let chat = sid(request, "chatId");
        let folder = folder.as_ref().unwrap();
        let current = self.read_version(folder, &existing, None)?;
        let current = self.follow(folder, current, &chat, Live { read_kit, renderer })?;
        if current["interactive"] == json!(true) {
            if has(request, "operations") || has(request, "intent") {
                return Err(error("This design is interactive HTML: change it with edits (the text to find and its replacement), not layer operations."));
            }
            let html = html::check_html(&json!(html::edit_html(
                current["html"].as_str().unwrap_or_default(),
                &request["edits"]
            )?))?;
            let entry = interactive_entry(
                base,
                current["title"].clone(),
                current.get("group").cloned(),
                current["width"].clone(),
                current["height"].clone(),
                self.runtime.now_ms(),
            );
            return Ok(PreparedDesign {
                store: self.path.clone(),
                chat,
                id: id.to_owned(),
                base_version: base,
                content: Content::Interactive(html),
                base_kit: None,
                entry,
                apply: true,
            });
        }
        if has(request, "edits") {
            return Err(error("This design is made of layers: change it with operations. edits are for interactive designs."));
        }
        let document = apply_operations(
            &current["document"],
            &request["operations"],
            request.get("intent"),
        )?;
        let base_kit = current["document"].get("kit").cloned();
        verify_kit(&chat, &document, base_kit.as_ref(), read_kit)?;
        let entry = entry(
            base,
            current["title"].clone(),
            current.get("group").cloned(),
            &document,
            self.runtime.now_ms(),
        );
        Ok(PreparedDesign {
            store: self.path.clone(),
            chat,
            id: id.to_owned(),
            base_version: base,
            content: Content::Layers(document),
            base_kit,
            entry,
            apply: true,
        })
    }
    /// The callback must render this exact document, including its fonts. A
    /// missing or failed renderer never creates a successful saved revision.
    pub fn commit_design(
        &mut self,
        prepared: PreparedDesign,
        read_kit: &KitReader<'_>,
        renderer: &Renderer<'_>,
    ) -> Result<Value> {
        if prepared.store != self.path {
            return Err(Error::coded(
                "NOT_ISOLATED",
                "The prepared Design belongs to another isolated store.",
            ));
        }
        (self.active)()?;
        let request = json!({"chatId":prepared.chat,"expectedVersion":prepared.base_version});
        let folder = self.chat(&request, true)?.unwrap();
        let existing = self.load(&folder, &prepared.id, false)?;
        if existing.is_none() && self.load(&folder, &prepared.id, true)?.is_some() {
            return Err(error(format!(
                "The design {} was deleted. Use a new id.",
                prepared.id
            )));
        }
        editable(existing.as_ref())?;
        version(&request, existing.as_ref())?;
        let html = match &prepared.content {
            Content::Layers(document) => {
                verify_kit(
                    &prepared.chat,
                    document,
                    prepared.base_kit.as_ref(),
                    read_kit,
                )?;
                let html = renderer(document)?;
                if html.is_empty() || html.len() > 64 * 1024 * 1024 {
                    return Err(error(
                        "A rendered Design preview must contain between 1 byte and 64 MiB.",
                    ));
                }
                html
            }
            Content::Interactive(html) => html.clone(),
        };
        (self.active)()?;
        let previous = existing
            .as_ref()
            .map(|meta| meta["versions"].as_array().unwrap().clone())
            .unwrap_or_default();
        let directory = folder.child(&prepared.id, true)?;
        let revision = prepared.version();
        let html_name = format!("v{revision}.html");
        let document_name = format!("v{revision}.design.json");
        let mut versions = previous.clone();
        versions.push(prepared.entry.clone());
        if versions.len() > 50 {
            versions.drain(..versions.len() - 50);
        }
        let meta = json!({"id":prepared.id,"versions":versions});
        let saved = (|| -> Result<()> {
            directory.atomic(&html_name, utf8(&html).as_bytes(), || (self.active)())?;
            if let Content::Layers(document) = &prepared.content {
                self.write_json(&directory, &document_name, document)?;
            }
            self.write_json(&directory, "meta.json", &meta)
        })();
        if let Err(error) = saved {
            let _ = directory.remove(&html_name);
            let _ = directory.remove(&document_name);
            return Err(error);
        }
        prune(&directory, &previous, &meta, revision);
        let mut result = summary(&meta, &prepared.entry);
        if prepared.apply {
            result["latest"] = json!(revision);
            result["html"] = json!(html);
            if let Content::Layers(document) = prepared.content {
                result["document"] = document;
            }
        }
        Ok(result)
    }
    /// `deleteDesign`: a tombstone keeps the id from being reused; its versions and comments go.
    pub fn delete_design(&mut self, request: &Value) -> Result<Value> {
        (self.active)()?;
        let folder = self.chat(request, false)?;
        let id = crate::validation::id(&request["id"])?;
        let folder = folder.ok_or_else(|| error("This design is no longer available."))?;
        let existing = self
            .load(&folder, id, false)?
            .ok_or_else(|| error("This design is no longer available."))?;
        editable(Some(&existing))?;
        let directory = folder.child(id, false)?;
        self.write_json(
            &directory,
            "meta.json",
            &json!({"id":existing["id"],"versions":[],"deletedAt":self.runtime.now_ms()}),
        )?;
        for name in directory.entries()? {
            if name != "meta.json" {
                directory.remove(&name)?;
            }
        }
        self.forget_design(&folder, id)?;
        Ok(json!({"id":existing["id"]}))
    }
}
fn prune(directory: &Dir, previous: &[Value], meta: &Value, keep: u64) {
    let retained = meta["versions"].as_array().unwrap();
    for entry in previous {
        if retained
            .iter()
            .any(|kept| kept["version"] == entry["version"])
        {
            continue;
        }
        if let Ok(version) = positive_version(&entry["version"]) {
            let _ = directory.remove(&format!("v{version}.html"));
            if !interactive_of(entry) {
                let _ = directory.remove(&format!("v{version}.design.json"));
            }
        }
    }
    static CACHE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let cache = CACHE
        .get_or_init(|| regex::Regex::new(r"^v([0-9]+)\.kit\.[a-zA-Z0-9_.-]+\.json$").unwrap());
    for name in directory.entries().unwrap_or_default() {
        if let Some(found) = cache.captures(&name) {
            if found[1].parse::<f64>().ok() != Some(keep as f64) {
                let _ = directory.remove(&name);
            }
        }
    }
}

impl ArtifactStore {
    /// Agent export retains font-family references, matching design_export. The
    /// desktop can request embedded faces directly from design::render_svg.
    pub fn export_design(&mut self, request: &Value, live: Option<Live<'_>>) -> Result<Value> {
        let mut query = request.clone();
        query["format"] = json!("design");
        query.as_object_mut().unwrap().shift_remove("fonts");
        let current = self.get_with(&query, live)?;
        let filename = |format: &str| {
            format!(
                "{}-v{}.{format}",
                sid(&current, "id"),
                jsjson::to_string(&current["version"])
            )
        };
        if request["format"] == "html" {
            return Ok(
                json!({"id":current["id"],"version":current["version"],"filename":filename("html"),"mimeType":"text/html","content":current["html"]}),
            );
        }
        if current["interactive"] == json!(true) {
            return Err(error("An interactive design exports as html."));
        }
        let format = request["format"]
            .as_str()
            .filter(|format| ["json", "svg"].contains(format))
            .ok_or_else(|| error("Choose json, svg or html for the design export."))?;
        let content = if format == "svg" {
            render_svg(&current["document"], &json!({"embedFonts":false}))?
        } else {
            pretty_json(&current["document"], 0)
        };
        Ok(
            json!({"id":current["id"],"version":current["version"],"filename":filename(format),"mimeType":if format=="svg"{"image/svg+xml"}else{"application/json"},"content":content}),
        )
    }
}
pub(super) fn pretty_json(value: &Value, depth: usize) -> String {
    let nested = "  ".repeat(depth + 1);
    let outer = "  ".repeat(depth);
    match value {
        Value::Array(values) if !values.is_empty() => format!(
            "[\n{}\n{outer}]",
            values
                .iter()
                .map(|value| format!("{nested}{}", pretty_json(value, depth + 1)))
                .collect::<Vec<_>>()
                .join(",\n")
        ),
        Value::Object(values) if !values.is_empty() => format!(
            "{{\n{}\n{outer}}}",
            jsjson::js_entries(values)
                .into_iter()
                .map(|(key, value)| format!(
                    "{nested}{}: {}",
                    jsjson::to_string(&json!(key)),
                    pretty_json(value, depth + 1)
                ))
                .collect::<Vec<_>>()
                .join(",\n")
        ),
        _ => jsjson::to_string(value),
    }
}
