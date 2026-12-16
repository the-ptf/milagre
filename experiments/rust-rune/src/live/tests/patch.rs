use serde_json::{Value, json};

use crate::live::patch::apply_state_patch;

#[test]
fn whole_values_replace() {
    assert_eq!(apply_state_patch(&json!({"a": 1}), Some(&json!({"v": [1, 2]}))), json!([1, 2]));
    assert_eq!(apply_state_patch(&json!({"a": 1}), None), json!({"a": 1}));
    assert_eq!(apply_state_patch(&json!({"a": 1}), Some(&Value::Null)), json!({"a": 1}));
}

#[test]
fn objects_change_add_and_remove_keys() {
    let previous = json!({"next_id": 3, "sessions": {"1": {"title": "a", "unread": false}}, "gone": true});
    let patch =
        json!({"o": {"next_id": {"v": 4}, "sessions": {"o": {"1": {"o": {"unread": {"v": true}}}, "2": {"v": {"id": 2}}}}}, "d": ["gone"]});
    assert_eq!(
        apply_state_patch(&previous, Some(&patch)),
        json!({"next_id": 4, "sessions": {"1": {"title": "a", "unread": true}, "2": {"id": 2}}})
    );
}

#[test]
fn arrays_keep_unchanged_items_and_take_their_length() {
    let previous = json!([{"id": 1}, {"id": 2}, {"id": 3}]);
    let patch = json!({"a": 2, "s": {"1": {"o": {"done": {"v": true}}}}});
    assert_eq!(apply_state_patch(&previous, Some(&patch)), json!([{"id": 1}, {"id": 2, "done": true}]));
    let grown = json!({"a": 4, "s": {"3": {"v": "d"}}});
    assert_eq!(apply_state_patch(&json!(["a"]), Some(&grown)), json!(["a", null, null, "d"]));
    assert_eq!(apply_state_patch(&json!("x"), Some(&json!({"a": 1, "s": {"0": {"v": 9}}}))), json!([9]));
}

#[test]
fn a_patch_on_a_missing_object_builds_it() {
    assert_eq!(apply_state_patch(&Value::Null, Some(&json!({"o": {"k": {"v": 1}}}))), json!({"k": 1}));
}
