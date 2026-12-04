use std::sync::Arc;

use serde_json::json;

use super::fake::Fake;
use crate::data::routines::RoutineCall;
use crate::live::calls::{Commands, WRITES};
use crate::live::driver::block_on;
use crate::live::routines::{READS, call, list};

#[test]
fn reads_wait_to_be_polled_and_changes_start_at_once_on_the_writes_lane() {
    let fake = Fake::new();
    fake.answer("routines:list", json!({ "routines": [] }));
    let commands: Arc<dyn Commands> = fake.clone();
    let listed = list(commands, "local");
    assert!(fake.sent().is_empty(), "a read runs only when polled");
    assert!(block_on(listed).unwrap().is_empty());
    assert_eq!(fake.methods(), ["routines:enabled:read", "routines:list"]);
    assert!(fake.sent().iter().all(|(lane, ..)| lane == READS));
    let _paused = call(fake.as_ref(), "local", RoutineCall::SetEnabled { id: "r1".into(), enabled: false });
    let (lane, _, method, args) = fake.sent().pop().unwrap();
    assert_eq!((lane.as_str(), method.as_str()), (WRITES, "routines:update"));
    assert_eq!(args, json!(["r1", { "enabled": false }]));
}
