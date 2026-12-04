//! The fixture's answers to This Mac and the computer pages's daemon methods (`computers:*`, `resources:*`, `storage:*`, `computer-use:*`), kept in memory.

use serde_json::Value;

use super::Handler;

#[derive(Debug, Default)]
pub struct Host {}

impl Handler for Host {
    fn call(&mut self, computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        let _ = (computer, method, args);
        None
    }
}
