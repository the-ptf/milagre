//! The vectors of `packages/shared/src/routine-flow-graph.test.mjs`.

use super::*;
use crate::data::routines::flow::{AgentStep, AskStep, ChatUse, FieldType, FlowField, IfStep, OnInvalid, PullRequestStep, StepBody, Test};
use crate::logic::routines::ops::insert_step;

fn step(id: &str, body: StepBody) -> FlowStep {
    FlowStep { id: id.into(), name: id.into(), body }
}

fn agent(id: &str, output: &[&str]) -> FlowStep {
    step(
        id,
        StepBody::Agent(AgentStep {
            prompt: String::new(),
            provider: None,
            model: None,
            effort: None,
            permission_mode: None,
            chat: ChatUse::Run,
            output: output.iter().map(|name| FlowField::new(*name, FieldType::Text)).collect(),
            retries: 0,
            on_invalid: OnInvalid::Stop,
        }),
    )
}

fn ask(id: &str) -> FlowStep {
    step(id, StepBody::Ask(AskStep { message: String::new(), expires_in_hours: 24 }))
}

fn when(id: &str, yes: Vec<FlowStep>, otherwise: Vec<FlowStep>) -> FlowStep {
    step(id, StepBody::If(IfStep { field: "plan.size".into(), test: Test::Is, value: Some("small".into()), yes, otherwise }))
}

fn flow() -> Vec<FlowStep> {
    let pr = step(
        "pr",
        StepBody::PullRequest(PullRequestStep { title: String::new(), body: String::new(), base: None, draft: true, ask_first: false }),
    );
    vec![
        agent("plan", &["plan", "size"]),
        when("small", vec![agent("implement", &["summary"]), when("green", vec![pr], vec![ask("fix")])], vec![ask("big")]),
        ask("review"),
    ]
}

fn layout(steps: &[FlowStep]) -> Graph {
    layout_flow(steps, &HashSet::new(), Sizes::default())
}

fn node<'a>(graph: &'a Graph, id: &str) -> &'a Node {
    graph.node(id).unwrap_or_else(|| panic!("{id} is laid out"))
}

fn overlaps(a: &Node, b: &Node) -> bool {
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

#[test]
fn paths_sit_side_by_side_yes_on_the_left_and_no_two_nodes_overlap() {
    let graph = layout(&flow());
    assert!(node(&graph, "implement").x < node(&graph, "big").x);
    assert!(node(&graph, "pr").x < node(&graph, "fix").x);
    assert_eq!(node(&graph, "implement").y, node(&graph, "big").y);
    for (index, a) in graph.nodes.iter().enumerate() {
        for b in &graph.nodes[index + 1..] {
            assert!(!overlaps(a, b), "{} overlaps {}", a.id, b.id);
        }
    }
}

#[test]
fn the_step_after_an_if_starts_below_both_of_its_paths() {
    let graph = layout(&flow());
    let review = node(&graph, "review");
    for id in ["pr", "fix", "big"] {
        assert!(review.y > node(&graph, id).y + node(&graph, id).height);
    }
    assert!(graph.merges.iter().any(|merge| merge.id == "merge:small" && merge.y < review.y));
}

#[test]
fn a_folded_path_is_one_node_counting_its_steps_and_the_layout_narrows() {
    let open = layout(&flow());
    let folded = layout_flow(&flow(), &HashSet::from(["small:yes".to_string()]), Sizes::default());
    let collapsed = folded.nodes.iter().find(|entry| entry.kind == NodeKind::Collapsed).expect("a folded node");
    assert_eq!(collapsed.id, "collapsed:small:yes");
    assert_eq!(collapsed.count, 4);
    assert!(folded.node("implement").is_none());
    assert!(folded.bounds.width < open.bounds.width);
    let merge = folded.edges.iter().find(|edge| edge.kind == EdgeKind::Merge && edge.branch == Some(Branch::Yes)).unwrap();
    assert_eq!(merge.place, None);
}

fn ids(steps: &[FlowStep]) -> Vec<&str> {
    steps.iter().map(|step| step.id.as_str()).collect()
}

#[test]
fn an_edges_place_inserts_the_new_step_exactly_there() {
    let steps = flow();
    let graph = layout(&steps);
    let into = graph.edges.iter().find(|edge| edge.to.id == "fix").unwrap();
    let added = insert_step(&steps, into.place.as_ref().unwrap(), ask("added")).unwrap();
    let green = added[1].as_if().unwrap().yes[1].as_if().unwrap();
    assert_eq!(ids(&green.otherwise), ["added", "fix"]);
    let after = graph.edges.iter().find(|edge| edge.kind == EdgeKind::Merge && edge.from.id == "big").unwrap();
    let tail = insert_step(&steps, after.place.as_ref().unwrap(), ask("tail")).unwrap();
    assert_eq!(ids(&tail[1].as_if().unwrap().otherwise), ["big", "tail"]);
    let last = insert_step(&steps, &graph.end.place, ask("last")).unwrap();
    assert_eq!(last.last().unwrap().id, "last");
}

#[test]
fn an_empty_path_gets_a_placeholder_that_adds_to_it() {
    let graph = layout(&[when("check", vec![ask("a")], Vec::new())]);
    let empty = graph.nodes.iter().find(|node| node.kind == NodeKind::Empty).unwrap();
    assert_eq!(empty.place, Some(Where::path("check", Branch::Otherwise, 0)));
}

#[test]
fn a_flow_with_no_steps_is_just_the_trigger() {
    let graph = layout(&[]);
    assert_eq!(graph.nodes.iter().map(|node| node.id.as_str()).collect::<Vec<_>>(), ["trigger"]);
    assert_eq!(graph.end.from.id, "trigger");
    assert!(graph.edges.is_empty());
    assert_eq!(graph.end.place, Where::top(0));
}

fn state(entries: &[(&str, StepStatus, Option<Branch>)]) -> HashMap<String, StepRun> {
    entries.iter().map(|(id, status, taken)| (id.to_string(), StepRun { taken: *taken, ..StepRun::new(*status) })).collect()
}

#[test]
fn run_path_follows_the_side_each_if_took_and_stops_at_the_step_under_way() {
    let path = run_path(
        &flow(),
        &state(&[
            ("plan", StepStatus::Done, None),
            ("small", StepStatus::Done, Some(Branch::Yes)),
            ("implement", StepStatus::Running, None),
        ]),
    );
    let plain: Vec<&str> = path.reached.iter().map(String::as_str).filter(|id| !id.contains(':')).collect();
    assert_eq!(plain, ["trigger", "plan", "small", "implement"]);
    assert!(!path.reached("merge:small"));
    assert_eq!(path.taken_paths, ["small:yes"]);
    let done = run_path(
        &flow(),
        &state(&[
            ("plan", StepStatus::Done, None),
            ("small", StepStatus::Done, Some(Branch::Otherwise)),
            ("big", StepStatus::Done, None),
            ("review", StepStatus::Waiting, None),
        ]),
    );
    assert!(done.reached("merge:small") && done.reached("review") && !done.reached("implement"));
    assert!(done.reached("collapsed:small:otherwise") && !done.reached("collapsed:small:yes"));
}
