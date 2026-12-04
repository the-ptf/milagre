use std::sync::{Arc, Mutex};

use serde_json::Value;

use crate::data::{DataFuture, ready};
use crate::live::calls::Commands;

/// A daemon that records every call (lane, computer, method, arguments) and answers each method with what a test set.
#[derive(Default)]
pub struct Fake {
    sent: Mutex<Vec<(String, String, String, Value)>>,
    answers: Mutex<Vec<(String, Value)>>,
}

impl Fake {
    pub fn new() -> Arc<Fake> {
        Arc::new(Fake::default())
    }

    pub fn answer(&self, method: &str, value: Value) {
        self.answers.lock().unwrap().push((method.into(), value));
    }

    pub fn sent(&self) -> Vec<(String, String, String, Value)> {
        self.sent.lock().unwrap().clone()
    }

    pub fn methods(&self) -> Vec<String> {
        self.sent().into_iter().map(|(_, _, method, _)| method).collect()
    }

    /// The arguments of the last call to `method`.
    pub fn args(&self, method: &str) -> Value {
        self.sent().into_iter().rev().find(|(_, _, m, _)| m == method).map(|(_, _, _, args)| args).unwrap_or(Value::Null)
    }
}

impl Commands for Fake {
    fn request(&self, lane: &str, computer: &str, method: &str, args: Value) -> DataFuture<Value> {
        self.sent.lock().unwrap().push((lane.into(), computer.into(), method.into(), args));
        let answer = self.answers.lock().unwrap().iter().find(|(m, _)| m == method).map(|(_, v)| v.clone());
        ready(Ok(answer.unwrap_or(Value::Null)))
    }

    fn close_lane(&self, _lane: &str) {}
}
