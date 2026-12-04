//! The vectors of `packages/shared/src/routine-flows.test.mjs` against the flow rules.

use super::*;
use crate::data::routines::flow::*;

fn agent(prompt: &str) -> AgentStep {
    AgentStep {
        prompt: prompt.into(),
        provider: None,
        model: None,
        effort: None,
        permission_mode: None,
        chat: ChatUse::Run,
        output: Vec::new(),
        retries: 1,
        on_invalid: OnInvalid::AskOnce,
    }
}

fn step(id: &str, name: &str, body: StepBody) -> FlowStep {
    FlowStep { id: id.into(), name: name.into(), body }
}

/// The pilot: Linear label -> Classify -> If large (Ask) -> Implement -> Open pull request -> Review.
fn pilot() -> Vec<FlowStep> {
    vec![
        step(
            "classify",
            "Classify",
            StepBody::Agent(AgentStep {
                retries: 2,
                output: vec![FlowField::choice("complexity", &["small", "medium", "large"]), FlowField::new("area", FieldType::Text)],
                ..agent("Read {{trigger.issue.title}} and {{trigger.issue.description}}.")
            }),
        ),
        step(
            "if-large",
            "If",
            StepBody::If(IfStep {
                field: "classify.complexity".into(),
                test: Test::Is,
                value: Some("large".into()),
                yes: vec![step(
                    "ask",
                    "Ask before implementing",
                    StepBody::Ask(AskStep { message: "{{classify.area}}".into(), expires_in_hours: 24 }),
                )],
                otherwise: Vec::new(),
            }),
        ),
        step("implement", "Implement", StepBody::Agent(agent("Fix {{trigger.issue.key}} in {{classify.area}}"))),
        step(
            "pr",
            "Open pull request",
            StepBody::PullRequest(PullRequestStep {
                title: "{{trigger.issue.title}}".into(),
                body: String::new(),
                base: None,
                draft: true,
                ask_first: true,
            }),
        ),
        step(
            "review",
            "Review",
            StepBody::Agent(AgentStep {
                chat: ChatUse::Own,
                output: vec![FlowField::choice("verdict", &["approve", "changes"])],
                ..agent("Review {{pr.url}}")
            }),
        ),
    ]
}

fn messages(steps: &[FlowStep], trigger: TriggerKind) -> Vec<String> {
    flow_problems(steps, trigger).into_iter().map(|problem| problem.message).collect()
}

#[test]
fn the_pilot_flow_checks_clean_under_a_linear_trigger() {
    assert!(flow_problems(&pilot(), TriggerKind::Linear).is_empty());
    assert_eq!(check_flow_steps(&pilot(), TriggerKind::Linear).unwrap().len(), 5);
}

#[test]
fn a_step_cant_read_a_field_no_earlier_step_gives_nor_a_paths_field_after_the_if() {
    let mut steps = pilot();
    steps[2] = step("implement", "Implement", StepBody::Agent(agent("{{ask.decision}} {{review.verdict}}")));
    let found = messages(&steps, TriggerKind::Linear);
    assert!(found.iter().any(|message| message.contains("ask.decision")), "{found:?}");
    assert!(found.iter().any(|message| message.contains("review.verdict")), "{found:?}");
}

#[test]
fn linear_steps_need_a_linear_trigger_and_a_review_wait_needs_a_pull_request_first() {
    let steps = vec![
        step("c", "Comment", StepBody::LinearComment(CommentStep { body: "hi".into() })),
        step("w", "Wait", StepBody::Wait(WaitStep { until: Until::PrReview, timeout_hours: 4 })),
    ];
    let found = messages(&steps, TriggerKind::Schedule);
    assert!(found.iter().any(|message| message.contains("needs a Linear trigger")), "{found:?}");
    assert!(found.iter().any(|message| message.contains("pull request must come first")), "{found:?}");
}

#[test]
fn check_flow_steps_rejects_bad_shapes_with_the_steps_name() {
    let err = |steps: Vec<FlowStep>| check_flow_steps(&steps, TriggerKind::Linear).unwrap_err();
    assert!(
        err(vec![step("Bad Id", "x", StepBody::Ask(AskStep { message: String::new(), expires_in_hours: 24 }))]).contains("isn't a step id")
    );
    assert!(err(vec![step("a", "A", StepBody::Agent(agent("")))]).contains("Step \"A\": add a prompt"));
    let one_choice = AgentStep { output: vec![FlowField::choice("c", &["one"])], ..agent("x") };
    assert!(err(vec![step("a", "A", StepBody::Agent(one_choice))]).contains("two choices"));
    assert!(err(Vec::new()).contains("at least one step"));
}

#[test]
fn ifs_nest_three_deep_at_most() {
    fn nest(depth: u32) -> FlowStep {
        step(
            &format!("if-{depth}"),
            "If",
            StepBody::If(IfStep {
                field: "trigger.issue.key".into(),
                test: Test::IsSet,
                value: None,
                yes: if depth < 4 { vec![nest(depth + 1)] } else { Vec::new() },
                otherwise: Vec::new(),
            }),
        )
    }
    assert!(check_flow_steps(&[nest(1)], TriggerKind::Linear).unwrap_err().contains("nest 3 deep"));
}

#[test]
fn a_step_cannot_overwrite_the_trigger_namespace_or_read_inherited_properties() {
    let mut steps = pilot();
    steps[0].id = "trigger".into();
    assert!(check_flow_steps(&steps, TriggerKind::Linear).unwrap_err().contains("reserved"));
    assert_eq!(fill_template("{{trigger.constructor}}", &Value::object([("trigger", Value::Object(Vec::new()))])), "");
}

#[test]
fn fields_before_sees_the_trigger_earlier_outputs_and_an_earlier_pull_requests_url() {
    let refs: Vec<String> = fields_before(&pilot(), Some("review"), TriggerKind::Linear).into_iter().map(|field| field.ref_).collect();
    assert!(refs.contains(&"trigger.issue.title".to_string()));
    assert!(refs.contains(&"classify.complexity".to_string()));
    assert!(refs.contains(&"pr.url".to_string()));
    assert!(!refs.contains(&"review.verdict".to_string()));
    let first: Vec<String> = fields_before(&pilot(), Some("classify"), TriggerKind::Linear)
        .into_iter()
        .map(|field| field.ref_)
        .filter(|ref_| !ref_.starts_with("trigger."))
        .collect();
    assert!(first.is_empty());
}

#[test]
fn tree_edits_insert_into_a_path_move_remove_an_if_with_its_paths() {
    let mut steps = pilot();
    let comment = new_step(StepKind::LinearComment, &steps);
    steps = insert_step(&steps, &Where::path("if-large", Branch::Otherwise, 0), comment.clone()).unwrap();
    assert_eq!(steps[1].as_if().unwrap().otherwise[0].id, comment.id);
    steps = move_step(&steps, "implement", -1);
    assert_eq!(steps[1].id, "implement");
    steps = remove_step(&steps, "if-large");
    assert_eq!(flatten(&steps).len(), 4);
    assert_eq!(insert_step(&steps, &Where::path("nope", Branch::Yes, 0), comment).unwrap_err(), "No such place in the flow");
}

#[test]
fn new_step_id_never_repeats_an_id() {
    assert_eq!(new_step_id(&pilot(), "Classify"), "classify-2");
    assert_eq!(new_step_id(&pilot(), "Wait for CI"), "wait-for-ci");
}

#[test]
fn fill_template_reads_the_trigger_and_outputs_empty_for_nothing() {
    let event = RunEvent::Linear {
        change: crate::data::routines::LinearEvent::LabelAdded,
        issue: IssueSnapshot {
            key: "MIL-1".into(),
            title: "T".into(),
            description: String::new(),
            url: None,
            labels: vec!["a".into(), "b".into()],
            state: String::new(),
            team: String::new(),
        },
        comment_author: None,
        comment_body: None,
    };
    let values =
        Value::object([("trigger", trigger_values(Some(&event), None)), ("classify", Value::object([("area", Value::text("relay"))]))]);
    assert_eq!(fill_template("{{trigger.issue.key}} {{classify.area}} {{x.y}}|{{trigger.issue.labels}}", &values), "MIL-1 relay |a, b");
}

#[test]
fn test_condition_is_is_not_a_list_of_choices_contains_is_set() {
    let values = Value::object([("classify", Value::object([("complexity", Value::text("Large")), ("ok", Value::Bool(false))]))]);
    assert!(test_condition("classify.complexity", Test::Is, "large", &values));
    assert!(!test_condition("classify.complexity", Test::Is, "small or medium", &values));
    assert!(test_condition("classify.complexity", Test::IsNot, "small, medium", &values));
    assert!(test_condition("classify.complexity", Test::Contains, "arg", &values));
    assert!(!test_condition("classify.ok", Test::IsSet, "", &values));
}

#[test]
fn check_output_types_each_field_and_says_whats_wrong() {
    let fields = vec![
        FlowField::choice("complexity", &["small", "large"]),
        FlowField::new("tests", FieldType::YesNo),
        FlowField::new("count", FieldType::Number),
        FlowField::new("link", FieldType::Link),
    ];
    let good = Value::object([
        ("complexity", Value::text("LARGE")),
        ("tests", Value::text("yes")),
        ("count", Value::text("3")),
        ("link", Value::text("https://x.y/1")),
    ]);
    assert_eq!(
        check_output(&fields, &good).unwrap(),
        vec![
            ("complexity".to_string(), Value::text("large")),
            ("tests".to_string(), Value::Bool(true)),
            ("count".to_string(), Value::Num(3.0)),
            ("link".to_string(), Value::text("https://x.y/1")),
        ]
    );
    let bad = check_output(&fields, &Value::object([("complexity", Value::text("huge")), ("tests", Value::text("maybe"))])).unwrap_err();
    assert!(bad.contains("complexity must be one of small, large; tests must be yes or no; count is missing"), "{bad}");
}

#[test]
fn flow_changes_lists_what_a_draft_adds_removes_and_changes() {
    let mut draft = pilot();
    draft[0] = step("classify", "Classify", StepBody::Agent(AgentStep { prompt: "new".into(), ..pilot()[0].as_agent().unwrap().clone() }));
    draft.remove(4);
    draft.push(new_step(StepKind::LinearComment, &draft));
    assert_eq!(flow_changes(&pilot(), &draft), ["Classify: prompt changed", "Added Comment on Linear", "Removed Review"]);
}

#[test]
fn used_by_counts_the_steps_reading_a_ref() {
    assert_eq!(used_by(&pilot(), "classify.area"), 2);
    assert_eq!(used_by(&pilot(), "classify.complexity"), 1);
}

fn waiting_flow() -> FlowRun {
    let mut state = std::collections::HashMap::new();
    state.insert("classify".to_string(), StepRun::new(StepStatus::Done));
    state.insert("if-large".to_string(), StepRun { taken: Some(Branch::Yes), ..StepRun::new(StepStatus::Done) });
    state.insert("ask".to_string(), StepRun::new(StepStatus::Done));
    state.insert("implement".to_string(), StepRun::new(StepStatus::Done));
    state.insert(
        "pr".to_string(),
        StepRun {
            approval: Some(Approval {
                asked_at: 1,
                expires_at: 2,
                message: String::new(),
                preview: None,
                decision: None,
                decided_at: None,
                reason: None,
            }),
            ..StepRun::new(StepStatus::Waiting)
        },
    );
    FlowRun { revision: 4, steps: pilot(), state, status: FlowStatus::Waiting, dry_run: false }
}

#[test]
fn run_rows_marks_the_path_not_taken_and_flow_run_text_reads_the_run() {
    let flow = waiting_flow();
    let rows = run_rows(&flow);
    let otherwise = rows.iter().find_map(|row| match row {
        RunRow::Path { path: Branch::Otherwise, taken, empty, .. } => Some((*taken, *empty)),
        _ => None,
    });
    assert_eq!(otherwise, Some((false, true)));
    let ask = rows.iter().find_map(|row| match row {
        RunRow::Step { step, status, .. } if step.id == "ask" => Some(*status),
        _ => None,
    });
    assert_eq!(ask, Some(StepStatus::Done));
    assert_eq!(flow_run_text(&flow, None), "Waiting for you at Open pull request");
    assert!(needs_answer(&flow));
    let mut stopped = flow.clone();
    stopped.status = FlowStatus::Failed;
    stopped.state.insert("pr".into(), StepRun::new(StepStatus::Failed));
    assert_eq!(flow_run_text(&stopped, None), "Stopped at Open pull request");
}

#[test]
fn the_words_steps_are_described_in() {
    let if_step = pilot()[1].clone();
    assert_eq!(step_title(&if_step), "If complexity is large");
    let name = |_: Option<crate::data::Provider>, model: &str| model.to_string();
    assert_eq!(step_subtitle(&pilot()[0], &name), "Agent, Run Chat");
    assert_eq!(step_subtitle(&pilot()[4], &name), "Agent, its own Chat");
    assert_eq!(step_subtitle(&pilot()[3], &name), "Action, asks first, draft PR, keeps a receipt");
    assert_eq!(duration_text(45), "45 min");
    assert_eq!(duration_text(90), "1 h 30 min");
    assert_eq!(duration_text(120), "2 h");
    assert_eq!(duration_text(4320), "3 d");
    assert_eq!(placeholders("{{ a.b }} {{a.b}} {{c-d}}"), ["a.b", "c-d"]);
    assert_eq!(
        output_summary(&[("complexity".into(), Value::text("large")), ("tests".into(), Value::Bool(true))]),
        "complexity large, tests yes"
    );
}

#[test]
fn the_instructions_an_agent_gets_for_its_output() {
    assert_eq!(output_instructions(&[]), "When you are done, call the flow_step_output tool once with an empty object.");
    let text = output_instructions(&[FlowField::choice("c", &["a", "b"]), FlowField::new("n", FieldType::Number)]);
    assert!(text.ends_with("- c: one of a, b\n- n: a number"), "{text}");
}

#[test]
fn drafts_check_only_the_shape() {
    let mut steps = pilot();
    steps[0] = step("classify", "Classify", StepBody::Agent(agent("")));
    assert!(check_draft_steps(&steps).is_ok());
    steps.push(step("Bad", "x", StepBody::Agent(agent(""))));
    assert!(check_draft_steps(&steps).is_err());
}
