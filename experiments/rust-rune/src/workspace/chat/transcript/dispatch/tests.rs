use super::*;
use crate::data::StepKind;
use crate::workspace::chat::transcript::build::reply_parts;

fn step(id: &str, offset: usize) -> ChatStep {
    ChatStep { id: id.into(), kind: Some(StepKind::Other), status: StepStatus::Done, offset: Some(offset), ..ChatStep::default() }
}

fn timed(id: &str, offset: usize, at: i64) -> ChatStep {
    ChatStep { started_at: Some(at), ..step(id, offset) }
}

fn milagre(step: ChatStep, name: &str, detail: Option<&str>) -> ChatStep {
    ChatStep { source_server: Some("milagre".into()), source_name: Some(name.into()), detail: detail.map(Into::into), ..step }
}

fn spawned(id: &str, started_at: i64, parent: Option<&str>) -> Dispatched {
    Dispatched { key: id.into(), agent: Some(DispatchedAgent { started_at, parent_id: parent.map(Into::into) }) }
}

fn subchat(key: &str) -> Dispatched {
    Dispatched { key: key.into(), agent: None }
}

fn group(after: Option<&str>, launches: &[&str], entries: &[usize]) -> DispatchGroup {
    DispatchGroup {
        after_step_id: after.map(Into::into),
        launch_step_ids: launches.iter().map(|id| (*id).into()).collect(),
        entries: entries.to_vec(),
    }
}

fn none() -> BTreeMap<String, i64> {
    BTreeMap::new()
}

#[test]
fn a_card_replaces_launch_calls_together_until_the_parent_writes_again_keeping_children_with_their_parent() {
    let entries = [spawned("one", 10, None), spawned("advisor:2", 20, None), spawned("three", 30, None), spawned("child", 40, Some("one"))];
    let call = milagre(step("call", 0), "create_advisor", Some(r#"{"id":"advisor:2"}"#));
    let parts = reply_parts("Then", &[step("one", 0), call, step("three", 4)]);
    assert_eq!(
        dispatch_groups(&parts, &entries, &none()),
        [group(Some("one"), &["one", "call"], &[0, 3, 1]), group(Some("three"), &["three"], &[2])]
    );
}

#[test]
fn agents_without_a_launch_call_use_the_first_later_timed_step_or_stay_at_the_end_of_their_own_turn() {
    let entries = [spawned("codex", 10, None), spawned("antigravity", 30, None)];
    let steps = [step("legacy", 0), timed("same", 0, 10), timed("read", 0, 20)];
    let parts = reply_parts("Finished.", &steps);
    assert_eq!(dispatch_groups(&parts, &entries, &none()), [group(Some("read"), &[], &[0]), group(None, &[], &[1])]);
    assert_eq!(dispatch_groups(&reply_parts("Finished.", &[]), &entries, &none()), [group(None, &[], &[0, 1])]);
    assert_eq!(dispatch_groups(&[], &entries, &none()), [group(None, &[], &[0, 1])]);
    assert_eq!(dispatch_groups(&reply_parts("", &steps), &entries, &none()), [group(Some("read"), &[], &[0]), group(None, &[], &[1])]);
}

#[test]
fn agents_starting_after_the_last_step_stay_at_the_turn_end_when_earlier_launches_share_a_card() {
    let entries = [spawned("one", 15, None), spawned("two", 20, None), spawned("late", 30, None)];
    let steps: Vec<ChatStep> = ["one", "two", "read"].iter().enumerate().map(|(n, id)| timed(id, 0, 15 + n as i64 * 5)).collect();
    assert_eq!(
        dispatch_groups(&reply_parts("", &steps), &entries, &none()),
        [group(Some("one"), &["one", "two"], &[0, 1]), group(None, &[], &[2])]
    );
}

#[test]
fn a_subchat_question_follows_its_delegation_even_when_the_launch_result_is_missing() {
    let key = "/folder (work)#7";
    let entries = [subchat(key)];
    let detail = format!("Delegation sent to Review (Chat /previous#2). (Chat {key}). Its agent carries it out.");
    let launch = milagre(step("send", 0), "delegate", Some(&detail));
    let later = timed("read", 4, 30);
    assert_eq!(
        dispatch_groups(&reply_parts("Then", &[launch.clone(), later.clone()]), &entries, &none()),
        [group(Some("send"), &["send"], &[0])]
    );
    let missing = ChatStep { detail: None, ..launch };
    let starts = BTreeMap::from([(key.to_owned(), 20)]);
    assert_eq!(dispatch_groups(&reply_parts("Then", &[missing, later]), &entries, &starts), [group(Some("read"), &[], &[0])]);
}

#[test]
fn dispatches_at_one_step_follow_root_start_times_and_keep_each_family_together() {
    let key = "/repo#4";
    let entries = [subchat(key), spawned("second", 20, None), spawned("first", 10, None), spawned("child", 50, Some("first"))];
    let detail = format!("Delegation sent to Review (Chat {key}). Its agent carries it out on studio.");
    let launch = ChatStep { started_at: Some(30), ..milagre(step("delegate", 0), "delegate", Some(&detail)) };
    let parts = reply_parts("", &[launch]);
    let keys = |starts: &BTreeMap<String, i64>| -> Vec<String> {
        dispatch_groups(&parts, &entries, starts)[0].entries.iter().map(|&at| entries[at].key.clone()).collect()
    };
    assert_eq!(keys(&none()), ["first", "child", "second", key]);
    assert_eq!(keys(&BTreeMap::from([(key.to_owned(), 15)])), ["first", "child", key, "second"]);
}
