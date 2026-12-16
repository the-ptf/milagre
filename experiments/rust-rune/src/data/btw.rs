//! A side question about a Chat (`BtwState` in `@milagre/shared/btw`): what `chat:btw`, `chat:btw-read` and
//! `chat:btw-stop` answer, and what `chat:btw-event` (`{ chatId, btw }`) pushes while it runs.

use serde_json::Value;

/// The channel the host pushes side questions on.
pub const BTW_EVENT: &str = "chat:btw-event";

/// `BtwState["status"]`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SideStatus {
    Running,
    Completed,
    Failed,
    Cancelled,
}

/// What the side question shows: the question, the answer so far, the tool it runs, and why it failed.
#[derive(Clone, Debug, PartialEq)]
pub struct SideAnswer {
    pub request_id: String,
    pub chat_id: String,
    pub question: String,
    pub text: String,
    pub status: SideStatus,
    pub error: Option<String>,
    /// The title of the last step still running (`steps.findLast(running).title`).
    pub tool: Option<String>,
}

impl SideAnswer {
    pub fn running(&self) -> bool {
        self.status == SideStatus::Running
    }

    /// `BtwState` from the host; `None` for `null` or a shape it doesn't send.
    pub fn decode(value: &Value) -> Option<SideAnswer> {
        let text = |field: &str| value[field].as_str().map(str::to_owned);
        let status = match value["status"].as_str()? {
            "running" => SideStatus::Running,
            "completed" => SideStatus::Completed,
            "failed" => SideStatus::Failed,
            "cancelled" => SideStatus::Cancelled,
            _ => return None,
        };
        let steps = value["steps"].as_array().map(Vec::as_slice).unwrap_or_default();
        let tool = steps.iter().rev().find(|step| step["status"] == "running").and_then(|step| step["title"].as_str()).map(str::to_owned);
        Some(SideAnswer {
            request_id: text("requestId")?,
            chat_id: text("chatId")?,
            question: text("question").unwrap_or_default(),
            text: text("text").unwrap_or_default(),
            status,
            error: text("error").filter(|error| !error.is_empty()),
            tool,
        })
    }
}

/// The channel one Chat's side-question pushes are kept under, so a push for another Chat never hides its last one.
pub fn btw_channel(chat: &str) -> String {
    format!("{BTW_EVENT}|{chat}")
}

/// The per-Chat channel a push on `channel` is also kept under: a side question's, by the Chat it names.
pub fn keyed_channel(channel: &str, payload: &Value) -> Option<String> {
    (channel == BTW_EVENT).then(|| payload["chatId"].as_str().map(btw_channel)).flatten()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_running_side_question_names_the_last_tool_still_running() {
        let state = json!({
            "requestId": "r1", "chatId": "/work/app#7", "question": "why?", "text": "", "status": "running",
            "steps": [{ "title": "Read app.rs", "status": "completed" }, { "title": "Ran tests", "status": "running" }],
            "provider": "claude", "model": "opus", "startedAt": 1
        });
        let answer = SideAnswer::decode(&state).expect("decodes");
        assert!(answer.running());
        assert_eq!(answer.tool.as_deref(), Some("Ran tests"));
        assert_eq!(SideAnswer::decode(&Value::Null), None);
    }

    #[test]
    fn a_push_is_kept_under_the_chat_it_names() {
        assert_eq!(
            keyed_channel(BTW_EVENT, &json!({ "chatId": "/work/app#7", "btw": null })).as_deref(),
            Some("chat:btw-event|/work/app#7")
        );
        assert_eq!(keyed_channel("usage:changed", &json!({ "chatId": "x" })), None);
    }
}
