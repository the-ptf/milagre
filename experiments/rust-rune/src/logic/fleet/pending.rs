//! Phones and computers waiting for Allow on this computer (`lib/pending-devices.ts`, `PendingDevice`): what they are
//! called, what the question says and how their code is written.

use serde_json::Value;

use super::Secret;

/// A direct pairing waiting for an answer.
#[derive(Clone, PartialEq, Eq)]
pub struct PendingDevice {
    pub key: String,
    pub name: Option<String>,
    pub phone: bool,
    pub code: Option<Secret>,
}

impl std::fmt::Debug for PendingDevice {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PendingDevice").field("name", &self.name).field("phone", &self.phone).finish_non_exhaustive()
    }
}

impl PendingDevice {
    pub fn read(value: &Value) -> Option<PendingDevice> {
        let text = |key: &str| value.get(key).and_then(Value::as_str).filter(|text| !text.is_empty()).map(str::to_owned);
        Some(PendingDevice {
            key: text("key")?,
            name: text("name"),
            phone: value.get("kind").and_then(Value::as_str) == Some("phone"),
            code: text("code").map(Secret::new),
        })
    }

    pub fn read_list(value: &Value) -> Vec<PendingDevice> {
        value.as_array().map(|list| list.iter().filter_map(PendingDevice::read).collect()).unwrap_or_default()
    }

    /// `allowQuestion`; `this` is "this Mac" or "this computer".
    pub fn question(&self, this: &str) -> String {
        if self.phone {
            format!("{} wants to pair with {this}", self.name.as_deref().unwrap_or("A phone"))
        } else {
            format!("{} wants to drive {this}'s chats", self.name.as_deref().unwrap_or("A computer"))
        }
    }

    /// `allowDetail`.
    pub fn detail(&self, this: &str) -> String {
        let check =
            self.code.as_ref().map(|code| format!("Allow it only if it shows {}. ", format_code(code.reveal()))).unwrap_or_default();
        if self.phone {
            format!("{check}It can read and reply to {this}'s chats. You can remove it any time in Settings › Phone & sharing.")
        } else {
            format!(
                "{check}It can do anything this window can, except pair and remove devices. You can remove it any time in Settings › Phone & sharing."
            )
        }
    }
}

/// `formatPairingCode`: "123 456".
pub fn format_code(code: &str) -> String {
    if code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit()) { format!("{} {}", &code[..3], &code[3..]) } else { code.to_owned() }
}

/// The payload of the `devices:pending` push.
pub fn read_push(value: &Value) -> Vec<PendingDevice> {
    value.get("requests").map(PendingDevice::read_list).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn desktop(file: &str) -> Option<String> {
        std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/app/src/lib").join(file)).ok()
    }

    #[test]
    fn the_questions_and_details_are_mains_words() {
        let phone = PendingDevice { key: "k".into(), name: Some("Test phone".into()), phone: true, code: Some(Secret::new("246810")) };
        let computer = PendingDevice { key: "c".into(), name: None, phone: false, code: None };
        assert_eq!(phone.question("this Mac"), "Test phone wants to pair with this Mac");
        assert_eq!(computer.question("this Mac"), "A computer wants to drive this Mac's chats");
        assert!(phone.detail("this Mac").starts_with("Allow it only if it shows 246 810. It can read and reply to this Mac's chats."));
        if let Some(source) = desktop("pending-devices.ts") {
            for words in [
                "wants to pair with ${thisComputer}",
                "wants to drive ${thisComputer}'s chats",
                "Allow it only if it shows",
                "It can read and reply to ${thisComputer}'s chats. You can remove it any time in Settings › Phone & sharing.",
                "It can do anything this window can, except pair and remove devices. You can remove it any time in Settings › Phone & sharing.",
            ] {
                assert!(source.contains(words), "{words:?} is in pending-devices.ts");
            }
        }
        assert_eq!(format_code("042917"), "042 917");
        assert_eq!(format_code("12"), "12");
    }

    #[test]
    fn the_code_stays_out_of_debug_output() {
        let list = PendingDevice::read_list(
            &json!([{ "key": "fixture-pending-phone", "name": "Test phone", "kind": "phone", "code": "246810", "at": 1 }]),
        );
        assert_eq!(list.len(), 1);
        assert!(!format!("{list:?}").contains("246810"));
        assert!(!format!("{list:?}").contains("fixture-pending-phone"));
        assert_eq!(read_push(&json!({ "requests": [{ "key": "a" }] })).len(), 1);
    }
}
