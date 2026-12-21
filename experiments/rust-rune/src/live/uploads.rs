//! Attachments the host can't read where they are, sent ahead of the message as main's desktop sends them
//! (`attachment-uploads.ts`, `@milagre/shared/attachment-upload`): `attachment:upload [{ projectPath, name, base64 }]`,
//! in 512 KiB-of-base64 chunks with `transferId`, `offset` and `totalBytes` past that, answered `{ file: { path } }`
//! or `{ error: { message } }`.
//!
//! A pasted picture has no file, so it is uploaded on every computer (`prepareImageUploads`); on a paired computer
//! every attached file and image is uploaded too, since the paths name files on this one.

use base64::Engine;
use serde_json::{Value, json};

use super::calls::{WRITES, client_message_id, local, started};
use super::writes::{Calls, NOT_SENT, failed, worded};
use crate::data::{DataFuture, OutgoingMessage};
use crate::logic::identity::scopes::computer_of_key;

/// `ATTACHMENT_CHUNK_CHARS`.
pub const CHUNK_CHARS: usize = 512 * 1024;
/// `MAX_ATTACHMENT_BYTES`.
pub const MAX_BYTES: usize = 50 * 1024 * 1024;
/// `executeSend`'s words for attachments that didn't reach the host.
pub const NOT_UPLOADED: &str = "Could not upload attachments";

/// Whether `message` to `owner` carries an attachment the host gets as an upload.
pub fn needed(owner: &str, message: &OutgoingMessage) -> bool {
    let remote = !local(computer_of_key(owner));
    message.images.iter().any(|image| image.data.is_some() || (remote && image.path.is_some())) || (remote && !message.files.is_empty())
}

fn file_path(answer: &Value) -> anyhow::Result<String> {
    if let Some(message) = answer["error"]["message"].as_str() {
        anyhow::bail!("{message}");
    }
    answer["file"]["path"].as_str().map(str::to_owned).ok_or_else(|| anyhow::anyhow!("Attachment upload did not finish. Try again."))
}

/// Uploads `bytes` as `name` for `owner`'s Chats; answers where the host keeps it.
pub async fn upload(commands: &Calls, owner: &str, name: &str, bytes: &[u8]) -> anyhow::Result<String> {
    if bytes.len() > MAX_BYTES {
        anyhow::bail!("Each attachment must be 50 MiB or smaller.");
    }
    let base64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    let computer = computer_of_key(owner);
    if base64.len() <= CHUNK_CHARS {
        let request = json!([{ "projectPath": owner, "name": name, "base64": base64 }]);
        return file_path(&commands.request(WRITES, computer, "attachment:upload", request).await?);
    }
    let transfer = client_message_id();
    let mut answer = Value::Null;
    for start in (0..base64.len()).step_by(CHUNK_CHARS) {
        let chunk = &base64[start..(start + CHUNK_CHARS).min(base64.len())];
        let request = json!([{
            "projectPath": owner,
            "name": name,
            "base64": chunk,
            "transferId": transfer,
            "offset": start / 4 * 3,
            "totalBytes": bytes.len(),
        }]);
        answer = commands.request(WRITES, computer, "attachment:upload", request).await?;
    }
    file_path(&answer)
}

fn name_of(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn read(path: &str) -> anyhow::Result<Vec<u8>> {
    std::fs::read(path).map_err(|_| anyhow::anyhow!("Could not read {}. Choose it again with Attach files.", name_of(path)))
}

/// `message` with every attachment [`needed`] names uploaded and named by where the host keeps it.
pub async fn prepare(commands: &Calls, owner: &str, mut message: OutgoingMessage) -> anyhow::Result<OutgoingMessage> {
    let remote = !local(computer_of_key(owner));
    for image in &mut message.images {
        let path = match (&image.data, &image.path) {
            (Some(data), _) => upload(commands, owner, &image.name, data).await?,
            (None, Some(path)) if remote => upload(commands, owner, &image.name, &read(path)?).await?,
            _ => continue,
        };
        image.path = Some(path.into());
        image.data = None;
    }
    if remote {
        for file in &mut message.files {
            *file = upload(commands, owner, name_of(file), &read(file)?).await?.into();
        }
    }
    Ok(message)
}

/// `method` with the arguments `build` makes of `message`, once its uploads reached the host. A send with nothing to
/// upload starts at once; one with uploads starts them at once, then sends.
pub fn send_after_uploads(
    commands: &Calls,
    owner: &str,
    message: OutgoingMessage,
    method: &'static str,
    build: impl FnOnce(&OutgoingMessage) -> Value + Send + 'static,
) -> DataFuture<Value> {
    send_to_task_after_uploads(commands, owner, None, message, method, build)
}

/// `chat:task-target` before a task Chat's attachments go up (`deliverOutbox`'s `checkTask`): the Chat must still be
/// the task's current one. `task` is the Chat's session id and its task.
pub const TASK_UNCONFIRMED: &str = "Angelo hasn't confirmed this as the task's current Chat. Your reply is still saved.";

/// [`send_after_uploads`] to a Chat that runs an Angelo task, which is checked before anything is uploaded.
pub fn send_to_task_after_uploads(
    commands: &Calls,
    owner: &str,
    task: Option<(u64, String)>,
    message: OutgoingMessage,
    method: &'static str,
    build: impl FnOnce(&OutgoingMessage) -> Value + Send + 'static,
) -> DataFuture<Value> {
    let computer = computer_of_key(owner).to_owned();
    if !needed(owner, &message) {
        return worded(commands.send(WRITES, &computer, method, build(&message)), NOT_SENT);
    }
    let (commands, owner) = (commands.clone(), owner.to_owned());
    started(Box::pin(async move {
        if let Some((session, task)) = task {
            let confirmed = commands.request(WRITES, &computer, "chat:task-target", json!([owner, session, task])).await;
            if !matches!(confirmed, Ok(Value::Bool(true))) {
                anyhow::bail!(TASK_UNCONFIRMED);
            }
        }
        let message = prepare(&commands, &owner, message).await.map_err(|error| failed(NOT_UPLOADED, &error))?;
        commands.request(WRITES, &computer, method, build(&message)).await.map_err(|error| failed(NOT_SENT, &error))
    }))
}
