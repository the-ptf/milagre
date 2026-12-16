//! The window's own DevTools messages: ids the page host numbers from [`OWN_MESSAGE_BASE`] so their answers are told
//! apart from the ones a [`super::cdp`] client asked for.

use serde_json::Value;

use super::OWN_MESSAGE_BASE;

/// The message id of `token`.
pub fn message_id(token: u64) -> i64 {
    OWN_MESSAGE_BASE + (token % (OWN_MESSAGE_BASE as u64)) as i64
}

/// The DevTools message that asks `method` with `params` (JSON text) under `token`; `None` when `params` isn't JSON.
pub fn message(token: u64, method: &str, params: &str) -> Option<String> {
    let params: Value = serde_json::from_str(params).ok()?;
    Some(serde_json::json!({ "id": message_id(token), "method": method, "params": params }).to_string())
}

/// What an own message's answer says: its token and the `result` (as JSON text), or the error's message. `None` for
/// an event, or an answer to a message a client sent.
pub fn answer(message: &[u8]) -> Option<(u64, Result<String, String>)> {
    if !message.starts_with(b"{\"id\":") {
        return None;
    }
    let value: Value = serde_json::from_slice(message).ok()?;
    let id = value.get("id")?.as_i64()?;
    if id < OWN_MESSAGE_BASE {
        return None;
    }
    let token = (id - OWN_MESSAGE_BASE) as u64;
    if let Some(error) = value.get("error") {
        let said = error.get("message").and_then(Value::as_str).unwrap_or("The page refused.");
        return Some((token, Err(said.to_owned())));
    }
    Some((token, Ok(value.get("result").cloned().unwrap_or(Value::Null).to_string())))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_own_message_is_answered_under_its_token() {
        let asked = message(7, "Runtime.evaluate", r#"{"expression":"1"}"#).unwrap();
        let asked: Value = serde_json::from_str(&asked).unwrap();
        assert_eq!(asked["id"], OWN_MESSAGE_BASE + 7);
        assert_eq!(asked["params"]["expression"], "1");
        let reply = format!(r#"{{"id":{},"result":{{"result":{{"type":"number","value":1}}}}}}"#, OWN_MESSAGE_BASE + 7);
        assert_eq!(answer(reply.as_bytes()), Some((7, Ok(r#"{"result":{"type":"number","value":1}}"#.to_owned()))));
    }

    #[test]
    fn a_client_s_answer_and_an_event_are_not_ours() {
        assert_eq!(answer(br#"{"id":12,"result":{}}"#), None);
        assert_eq!(answer(br#"{"method":"Page.loadEventFired","params":{}}"#), None);
    }

    #[test]
    fn a_refusal_carries_its_message() {
        let reply = format!(r#"{{"id":{},"error":{{"code":-32000,"message":"No frame"}}}}"#, OWN_MESSAGE_BASE + 3);
        assert_eq!(answer(reply.as_bytes()), Some((3, Err("No frame".to_owned()))));
    }

    #[test]
    fn params_that_are_not_json_make_no_message() {
        assert_eq!(message(1, "Page.enable", "{"), None);
    }
}
