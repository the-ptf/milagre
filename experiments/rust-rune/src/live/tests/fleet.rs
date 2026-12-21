use serde_json::json;

use super::fake::Fake;
use super::{lean_state, snapshot};
use crate::data::LOCAL;
use crate::live::calls::Commands;
use crate::live::daemon::SETTINGS;
use crate::live::store::Reducer;
use crate::logic::fleet::{Access, Choice, Command, Identity, Kind, Request, Scope, Secret};

fn request() -> Request {
    Request {
        member: Identity { id: "pad".into(), name: "Pad".into(), key: Secret::new("k"), last_seen: None, kind: Kind::Phone, host: None },
        code: Secret::new("123456"),
        until: 9,
    }
}

#[test]
fn fleet_commands_reach_the_host_as_main_sends_them() {
    let fake = Fake::new();
    let send = |method: &str, args: serde_json::Value| {
        drop(fake.request(SETTINGS, LOCAL, method, args));
    };
    send("fleet:setting", json!([]));
    send("fleet:setting", json!([true]));
    send("fleet:command", json!([Command::local().json()]));
    send("fleet:command", json!([Command::allow(&request(), &Choice { access: Access::Full, computers: Scope::All }).json()]));
    send("fleet:connect", json!(["fixture-member-harbor"]));
    let sent = fake.sent();
    assert_eq!(sent.iter().map(|(lane, computer, ..)| (lane.as_str(), computer.as_str())).collect::<Vec<_>>(), [(SETTINGS, LOCAL); 5]);
    assert_eq!(sent[1].3, json!([true]));
    assert_eq!(sent[2].3, json!([{ "op": "local" }]));
    assert_eq!(sent[3].3, json!([{ "op": "allow", "id": "pad", "code": "123456", "access": "full", "scope": "all", "role": "member" }]));
    assert_eq!(sent[4].3, json!(["fixture-member-harbor"]));
}

#[test]
fn the_switch_push_moves_its_topic_and_keeps_its_value() {
    let mut reducer = Reducer::default().with_clock(std::sync::Arc::new(|| 42));
    reducer.apply_snapshot(&snapshot(10, lean_state(&[(1, "Parser fix")])), 10).unwrap();
    assert_eq!(reducer.topics.last("fleet:setting"), None);
    reducer.apply_event(11, "fleet:setting", json!(true)).unwrap();
    assert_eq!(reducer.topics.version("fleet:setting"), 1);
    assert_eq!(reducer.topics.last("fleet:setting"), Some(json!(true)));
    reducer.apply_event(12, "fleet:setting", json!(false)).unwrap();
    assert_eq!(reducer.topics.version("fleet:setting"), 2);
    assert_eq!(reducer.topics.last("fleet:setting"), Some(json!(false)));
}

#[test]
fn waiting_devices_are_read_and_answered_with_main_s_methods_and_their_push_is_kept() {
    let fake = Fake::new();
    for (method, args) in [
        ("devices:pending", json!([])),
        ("devices:allow", json!(["fixture-pending-phone"])),
        ("devices:deny", json!(["fixture-pending-laptop"])),
    ] {
        drop(fake.request(SETTINGS, LOCAL, method, args));
    }
    let sent = fake.sent();
    assert_eq!(
        sent.iter().map(|(_, _, method, args)| (method.as_str(), args.clone())).collect::<Vec<_>>(),
        [
            ("devices:pending", json!([])),
            ("devices:allow", json!(["fixture-pending-phone"])),
            ("devices:deny", json!(["fixture-pending-laptop"])),
        ]
    );
    let mut reducer = Reducer::default().with_clock(std::sync::Arc::new(|| 42));
    reducer.apply_snapshot(&snapshot(10, lean_state(&[(1, "Parser fix")])), 10).unwrap();
    reducer.apply_event(11, "devices:pending", json!({ "requests": [{ "key": "fixture-pending-phone" }] })).unwrap();
    assert_eq!(reducer.topics.version("devices:pending"), 1);
    assert_eq!(reducer.topics.last("devices:pending"), Some(json!({ "requests": [{ "key": "fixture-pending-phone" }] })));
}
