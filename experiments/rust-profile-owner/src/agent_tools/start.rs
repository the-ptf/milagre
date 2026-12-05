//! chat_start (local-mcp-host.cjs startChat).
use super::*;
use base64::Engine;

/// local-mcp-host.cjs IMAGE_MIME.
fn image_mime(file: &Path) -> Option<&'static str> {
    let extension = file.extension()?.to_string_lossy().to_lowercase();
    match extension.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

/// agent-runs.mjs lastUserModel.
fn last_user_model(session: &Value, messages: &[Value]) -> Option<String> {
    let last = messages
        .iter()
        .rev()
        .find(|message| message["role"] == "user");
    text_of(last.map_or(&session["summary"]["lastModel"], |last| &last["model"]))
}

/// local-mcp-host.cjs attachment: a file's real path, inside the Chat's Worktree.
fn attachment(root: &str, file: &Value) -> Tool<PathBuf> {
    let file = file.as_str().unwrap_or_default();
    if !Path::new(file).is_absolute() {
        return Err("Attach files by absolute path inside the Chat's Worktree.".into());
    }
    let real = std::fs::canonicalize(file).map_err(|_| format!("No such file: {file}"))?;
    let base = std::fs::canonicalize(root).map_err(|error| error.to_string())?;
    match real.strip_prefix(&base) {
        Ok(from) if !from.as_os_str().is_empty() && !from.to_string_lossy().starts_with("..") => {
            Ok(real)
        }
        _ => Err(format!("{file} is outside the Chat's Worktree.").into()),
    }
}

fn text_of(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

/// The images chat:send takes, read from the Chat's Worktree.
fn pictures(root: &str, images: &[Value]) -> Tool<Vec<Value>> {
    let mut pictures = Vec::new();
    for (index, file) in images.iter().enumerate() {
        let real = attachment(root, file)?;
        let Some(mime) = image_mime(&real) else {
            let file = file.as_str().unwrap_or_default();
            return Err(format!("{file} isn't a PNG, JPEG, GIF or WebP image.").into());
        };
        let bytes = std::fs::read(&real).map_err(|error| error.to_string())?;
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        let name = real
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        pictures.push(json!({
            "id": format!("mcp-{index}"),
            "name": name,
            "dataUrl": format!("data:{mime};base64,{data}"),
            "path": real.to_string_lossy(),
        }));
    }
    Ok(pictures)
}

impl Profile {
    /// local-mcp-host.cjs callerName.
    fn caller_name(
        &self,
        core: &mut Core,
        caller: &str,
        publication: &Publication<'_>,
    ) -> Option<String> {
        let project = project_of_key(caller);
        let input = json!({"projectPath": project, "chatId": caller});
        let (state, _, session) = self.tool_chat(core, &input, publication).ok()?;
        let branch = state["worktrees"][jsjson::property_key(session.get("worktree_id"))]["name"]
            .as_str()
            .map_or_else(|| "unknown branch".to_owned(), str::to_owned);
        let title = ["title", "generatedTitle"]
            .iter()
            .find_map(|field| text_of(&session[*field]))
            .unwrap_or_else(|| "Chat".into());
        Some(format!("{} / {branch} / {title}", project_name(project)))
    }

    /// chat_start, inside its operation.
    pub(super) fn start_chat(
        &self,
        core: &mut Core,
        caller: &str,
        input: &Value,
        operation: &str,
        publication: &Publication<'_>,
    ) -> Tool<Value> {
        if let Some(sent) = Self::replayed(core, &format!("send\0{operation}")) {
            return self.started_chat(core, input, &sent);
        }
        let project = input["projectPath"].as_str().unwrap_or_default();
        let chat = input["chatId"].as_str().unwrap_or_default();
        let (state, target, session) = self.tool_chat(core, input, publication)?;
        self.assert_not_waiting(core, &state, caller, chat, target, "send")?;
        if jsjson::truthy(session.get("archived")) {
            return Err("This Chat is archived".into());
        }
        let latest = core.host.turn_settings(chat).unwrap_or_else(|| json!({}));
        let messages = self.chat_messages_of(core, project, target)?;
        let model = text_of(&input["model"])
            .or_else(|| text_of(&latest["model"]))
            .or_else(|| last_user_model(&session, &messages))
            .ok_or("Choose a model for this Chat before starting it")?;
        let provider = [
            &input["provider"],
            &latest["provider"],
            &session["provider"],
        ]
        .into_iter()
        .find_map(text_of)
        .unwrap_or_else(|| "claude".into());
        let effort = present(input.get("effort"))
            .or_else(|| present(latest.get("effort")))
            .cloned();
        let asked = present(input.get("permissionMode")).and_then(Value::as_str);
        let mode = match asked {
            Some(mode) => mode.to_owned(),
            None => match core.sessions.mode(chat) {
                Some(mode) => mode,
                None => self.caller_mode(core, caller).to_owned(),
            },
        };
        let prompt = input["prompt"].as_str().unwrap_or_default();
        let first = Self::once(core, format!("start-mode\0{operation}"), |_| {
            Ok(json!(mode))
        })?;
        self.check_mode(core, caller, &session, &mode, Some(prompt), asked.is_some())?;
        let worktree = &state["worktrees"][jsjson::property_key(session.get("worktree_id"))];
        let root = present(session.get("workspacePath"))
            .or_else(|| present(worktree.get("path")))
            .and_then(Value::as_str)
            .map(str::to_owned);
        let files = input["files"].as_array().cloned().unwrap_or_default();
        let images = input["images"].as_array().cloned().unwrap_or_default();
        let (attached, pictures) = if files.is_empty() && images.is_empty() {
            (Vec::new(), Vec::new())
        } else {
            let root = root.ok_or("This Chat has no Worktree to attach files from.")?;
            let attached = files
                .iter()
                .map(|file| attachment(&root, file).map(|real| real.to_string_lossy().into_owned()))
                .collect::<Tool<Vec<_>>>()?;
            (attached, pictures(&root, &images)?)
        };
        let waits = core.host.runs().contains_key(chat)
            && !milagre_owner_store::chat_host::provider_capabilities(Some(
                text_of(&session["provider"])
                    .as_deref()
                    .unwrap_or(&provider),
            ))
            .steer;
        let sender = self.caller_name(core, caller, publication);
        let from = sender
            .as_ref()
            .map_or_else(|| caller.to_owned(), |name| format!("{name} ({caller})"));
        let shown = if attached.is_empty() {
            prompt.to_owned()
        } else {
            format!("{prompt}\n\nAttached files:\n{}", attached.join("\n"))
        };
        let mut request = latest.as_object().cloned().unwrap_or_default();
        let fields = json!({
            "projectPath": project,
            "sessionId": session["id"],
            "body": prompt,
            "prompt": format!("Message from the agent of Chat {from}, sent with Milagre's chat_start (not the user):\n\n{shown}"),
            "context": {"kind": "chat-message", "from": caller, "fromLabel": sender.as_deref().unwrap_or(caller)},
            "images": pictures,
            "files": attached,
            "provider": provider,
            "model": model,
            "permissionMode": mode,
            "operationId": operation,
        });
        request.extend(fields.as_object().cloned().unwrap_or_default());
        request.shift_remove("effort");
        if let Some(effort) = effort {
            request.insert("effort".into(), effort);
        }
        if first != json!(mode) {
            return Err("Chat permission mode changed; inspect the Chat before retrying".into());
        }
        core.host.compact_window = core.settings.compact_window();
        self.admit_chat_project(core, project)?;
        let sent = core.host.send(&Value::Object(request)).map_err(store);
        self.publish_chat_notices(core, publication)?;
        let sent = json!({"sessionId": sent?.session_id, "waits": waits});
        Self::remember(core, format!("send\0{operation}"), sent.clone());
        self.started_chat(core, input, &sent)
    }

    /// What chat_start answers once its message is sent, after setting the mode it asked for.
    fn started_chat(&self, core: &mut Core, input: &Value, sent: &Value) -> Tool<Value> {
        let project = input["projectPath"].as_str().unwrap_or_default();
        if let Some(asked) = present(input.get("permissionMode")).and_then(Value::as_str) {
            self.change_mode(core, input["chatId"].as_str().unwrap_or_default(), asked)?;
        }
        let chat = format!("{project}#{}", jsjson::property_key(sent.get("sessionId")));
        let mut result = json!({"chatId": chat, "accepted": true});
        if sent["waits"] == json!(true) {
            result["note"] = json!("This Chat's agent can't take a message mid-turn: it starts this one after its running turn ends.");
        }
        Ok(result)
    }
}
