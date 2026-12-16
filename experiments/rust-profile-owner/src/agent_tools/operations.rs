//! local-mcp-operations.cjs: a request id runs its change once.
use super::*;
use milagre_owner_store::LookupField;
use scope::private_json;

/// local-mcp-operations.cjs canonical: objects with their keys sorted (by UTF-16 code units, as Array.sort does).
pub(super) fn canonical(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(canonical).collect()),
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            Value::Object(
                keys.into_iter()
                    .map(|key| (key.clone(), canonical(&map[key])))
                    .collect(),
            )
        }
        other => other.clone(),
    }
}

impl Profile {
    /// local-mcp-operations.cjs run for the Chat's agent (connection `agent:<chat>`): a request id runs its change
    /// once, and a retry with the same arguments gets the first result back.
    pub(super) fn operation(
        &self,
        core: &mut Core,
        chat: &str,
        name: &str,
        input: &Value,
        publication: &Publication<'_>,
        execute: impl FnOnce(&Self, &mut Core, &str) -> Tool<Value>,
    ) -> Tool<Value> {
        use sha2::Digest;
        let hash = |text: String| hex::encode(sha2::Sha256::digest(text.as_bytes()));
        let requested = input["requestId"].as_str().unwrap_or_default();
        let mut args = input.as_object().cloned().unwrap_or_default();
        args.shift_remove("requestId");
        let id = hash(jsjson::to_string(&json!([
            format!("agent:{chat}"),
            requested
        ])));
        let fingerprint = hash(jsjson::to_string(&canonical(
            &json!({"operation": name, "input": args}),
        )));
        const FILE: &str = "local-mcp/operations.json";
        let records = private_json(core, FILE)?;
        let save = |core: &Core, record: Value| -> Tool<()> {
            let mut next = records.as_object().cloned().unwrap_or_default();
            next.insert(id.clone(), record);
            core.settings
                .files
                .save(FILE, &Value::Object(next), true)
                .map_err(ToolError::from)
        };
        let marker = format!("operation\0{id}");
        if Self::replayed(core, &marker).is_none() {
            let previous = present(records.get(&id)).filter(|record| !record.is_null());
            if previous.is_some_and(|record| record["fingerprint"] != fingerprint.as_str()) {
                return Err("requestId was already used with different arguments".into());
            }
            if let Some(record) = previous.filter(|record| record["status"] == "complete") {
                return Ok(record["result"].clone());
            }
            if previous.is_some() {
                let project = input["projectPath"].as_str().unwrap_or_default();
                let Some(result) = self.reconciled(core, name, project, &id, publication)? else {
                    return Err("Operation outcome is uncertain. Inspect progress in Milagre before taking further action; this request was not replayed.".into());
                };
                save(
                    core,
                    json!({"fingerprint": fingerprint, "status": "complete", "result": result}),
                )?;
                return Ok(result);
            }
            save(
                core,
                json!({"fingerprint": fingerprint, "status": "pending"}),
            )?;
            Self::remember(core, marker, Value::Null);
        }
        let result = execute(self, core, &id)?;
        save(
            core,
            json!({"fingerprint": fingerprint, "status": "complete", "result": result}),
        )?;
        Ok(result)
    }

    /// local-mcp-host.cjs reconcile: what an operation whose outcome wasn't saved did, found in its Project.
    fn reconciled(
        &self,
        core: &mut Core,
        name: &str,
        project: &str,
        id: &str,
        publication: &Publication<'_>,
    ) -> Tool<Option<Value>> {
        let state = self.tool_project(core, project, publication)?;
        let empty = Map::new();
        let sessions = jsjson::js_entries(state["sessions"].as_object().unwrap_or(&empty));
        let chat = |session: &Value| format!("{project}#{}", jsjson::property_key(Some(session)));
        let listed = |field: &str, matches: &dyn Fn(&Value) -> bool| {
            sessions
                .iter()
                .find(|(_, session)| {
                    session[field]
                        .as_array()
                        .is_some_and(|items| items.iter().any(matches))
                })
                .map(|(_, session)| session["id"].clone())
        };
        match name {
            "chat_create" | "chat_fork" => Ok(listed("localMcpOperations", &|known| known == id)
                .map(|session| json!({"chatId": chat(&session)}))),
            "chat_start" => {
                let key = Path::new(project);
                let sent = if core.chat_admitted.contains(key) {
                    core.host
                        .states
                        .find_message(key, LookupField::OperationId, &json!(id))
                        .map_err(store)?
                        .map(|message| message.value()["session_id"].clone())
                } else {
                    None
                };
                Ok(sent
                    .or_else(|| listed("queued", &|entry| entry["operationId"] == id))
                    .map(|session| json!({"chatId": chat(&session), "accepted": true})))
            }
            _ => Ok(None),
        }
    }
}
