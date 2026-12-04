use super::*;

const NAMES: [&str; 3] = ["issue.key", "issue.title", "date"];

#[test]
fn each_trigger_lists_its_own_fields() {
    let names = |trigger, event| placeholders_for(trigger, event).iter().map(|p| p.name).collect::<Vec<_>>();
    assert_eq!(names(TriggerKind::Schedule, LinearEvent::Assigned), ["date", "time"]);
    assert_eq!(names(TriggerKind::Linear, LinearEvent::Assigned).len(), 8);
    assert_eq!(names(TriggerKind::Linear, LinearEvent::Comment).len(), 10);
    assert_eq!(names(TriggerKind::Webhook, LinearEvent::Assigned)[2], "body.<path>");
}

#[test]
fn typing_braces_lists_the_names_that_begin_with_what_follows() {
    let query = placeholder_query("Fix {{iss", 9, &NAMES).unwrap();
    assert_eq!((query.start, query.query.as_str(), query.matches.as_slice()), (4, "iss", ["issue.key", "issue.title"].as_slice()));
    assert_eq!(placeholder_query("Fix {{", 6, &NAMES).unwrap().matches.len(), 3);
    assert_eq!(placeholder_query("{{ issue.k", 10, &NAMES).unwrap().matches, ["issue.key"]);
    assert_eq!(placeholder_query("a {{{da", 7, &NAMES).unwrap().start, 2);
    assert_eq!(placeholder_query("{{date}} then", 13, &NAMES), None);
    assert_eq!(placeholder_query("{{date now", 10, &NAMES), None);
    assert_eq!(placeholder_query("plain", 5, &NAMES), None);
    assert_eq!(placeholder_query("{{ISS", 5, &NAMES).unwrap().matches, ["issue.key", "issue.title"]);
}

#[test]
fn inserting_replaces_what_was_typed_and_the_rest_of_the_name() {
    assert_eq!(insert_placeholder("Fix {{iss", 4, 9, "issue.key"), ("Fix {{issue.key}}".into(), 17));
    assert_eq!(insert_placeholder("{{iss|ue.key}} x".replace('|', "").as_str(), 0, 5, "issue.key"), ("{{issue.key}} x".into(), 13));
    assert_eq!(insert_placeholder("{{iss}", 0, 5, "issue.key").0, "{{issue.key}}");
    assert_eq!(insert_placeholder("{{issue", 0, 5, "issue.key").0, "{{issue.key}}");
    assert_eq!(insert_placeholder("Fix ({{) now", 5, 7, "date").0, "Fix ({{date}}) now");
    assert_eq!(dynamic_prefix("body.<path>"), Some("body."));
    assert_eq!(dynamic_prefix("date"), None);
}
