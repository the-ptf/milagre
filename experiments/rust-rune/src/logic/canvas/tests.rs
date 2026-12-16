use std::collections::BTreeMap;

use super::chat_mode::*;
use super::layout::*;
use super::path::*;
use super::*;
use crate::data::{CanvasLink, CanvasProject, Chat, ChatMode, ChatSummary, LinkEnd, Point, RoutineRef, Worktree};

fn worktree(id: u64, name: &str) -> Worktree {
    Worktree::new(id, 1, format!("/repo/{name}"), name)
}

fn session(id: u64, worktree_id: u64) -> Chat {
    let mut chat = Chat::new(id, worktree_id, format!("agent {id}"));
    chat.summary = Some(ChatSummary {
        count: 2,
        first_id: Some(id),
        last_id: Some(id),
        last_at: Some(1000),
        title_line: Some(format!("Chat {id}").into()),
        ..ChatSummary::default()
    });
    chat
}

fn state(worktrees: Vec<Worktree>, sessions: Vec<Chat>) -> ScopeState {
    ScopeState {
        next_id: 100,
        worktrees: worktrees.into_iter().map(|w| (w.id, w)).collect(),
        sessions: sessions.into_iter().map(|s| (s.id, s)).collect(),
        ..ScopeState::default()
    }
}

fn idle(_: ChatId, _: bool) -> ChatMark {
    ChatMark::Idle
}

#[test]
fn only_worktrees_with_a_listed_chat_show() {
    let mut archived = session(11, 2);
    archived.archived = true;
    let mut starter = session(12, 3);
    starter.summary = Some(ChatSummary { count: 0, ..ChatSummary::default() });
    let mut codex = session(13, 4);
    codex.provider_id = Some("codex".into());
    let mut titled = session(14, 4);
    titled.title = Some("Review it".into());
    let mut live = worktree(4, "live");
    live.diff = Some(DiffStat { added: 3, removed: 1 });
    let worktrees = canvas_worktrees(
        &state(
            vec![worktree(1, "main"), worktree(2, "finished"), worktree(3, "starter"), live],
            vec![session(10, 1), archived, starter, codex, titled],
        ),
        idle,
    );
    let shown: Vec<(String, Vec<String>)> =
        worktrees.iter().map(|w| (w.branch.to_string(), w.chats.iter().map(|c| c.title.clone()).collect())).collect();
    assert_eq!(shown, vec![("main".into(), vec!["Chat 10".to_string()]), ("live".into(), vec!["Chat 13".into(), "Review it".into()])]);
    assert_eq!(worktrees[1].diff, Some(DiffStat { added: 3, removed: 1 }));
    assert_eq!(worktrees[1].chats[0].provider, Some(Provider::Codex));
}

#[test]
fn a_hidden_run_chat_shows_only_while_it_waits() {
    let mut hidden = session(10, 2);
    hidden.routine = Some(RoutineRef { routine_id: "r".into(), run_id: "u".into(), hidden: Some(true) });
    let base = state(vec![worktree(1, "main"), worktree(2, "runs")], vec![session(11, 1), hidden]);
    let branches = |mark: ChatMark| {
        canvas_worktrees(&base, |id, _| if id == 10 { mark } else { ChatMark::Idle })
            .iter()
            .map(|w| w.branch.to_string())
            .collect::<Vec<_>>()
    };
    assert_eq!(branches(ChatMark::Idle), ["main"]);
    for mark in [ChatMark::Waiting, ChatMark::Question] {
        assert_eq!(branches(mark), ["main", "runs"]);
    }
    for mark in [ChatMark::Running, ChatMark::Background, ChatMark::Unread, ChatMark::Delegated] {
        assert_eq!(branches(mark), ["main"]);
    }
}

#[test]
fn a_shared_conversation_keeps_its_worktree() {
    let shared = SharedChat { link_id: "link-1".into(), session_id: 7 };
    let mut member = worktree(1, "member");
    member.shared_chat = Some(shared.clone());
    let mut gone = session(10, 2);
    gone.archived = true;
    let worktrees = canvas_worktrees(&state(vec![member, worktree(2, "idle")], vec![gone]), idle);
    assert_eq!(worktrees.len(), 1);
    assert_eq!((worktrees[0].path.as_ref(), worktrees[0].chats.len()), ("/repo/member", 0));
    assert_eq!(worktrees[0].shared_chat, Some(shared));
    assert_eq!(rows_of(&worktrees[0])[0].chat.title, "Shared Link Chat");
}

#[test]
fn a_mark_comes_from_the_runs_with_the_unread_flag() {
    let mut unread = session(10, 1);
    unread.unread = true;
    let seen = std::cell::RefCell::new(Vec::new());
    let worktrees = canvas_worktrees(&state(vec![worktree(1, "main")], vec![unread]), |id, unread| {
        seen.borrow_mut().push((id, unread));
        ChatMark::Running
    });
    assert_eq!(seen.into_inner(), vec![(10, true)]);
    assert_eq!(worktrees[0].chats[0].mark, ChatMark::Running);
}

#[test]
fn status_words_say_what_a_chat_does() {
    let now = 10 * 60_000;
    let chat =
        |mark, failed, last_at: Option<i64>, read_only| CanvasChat { mark, failed, last_at, read_only, ..CanvasChat::new(1, "x", mark) };
    let cases = [
        (chat(ChatMark::Idle, false, None, true), "Read-only history", CanvasTone::Ink3),
        (chat(ChatMark::Waiting, false, None, false), "Waiting for you", CanvasTone::Orange),
        (chat(ChatMark::Question, false, None, false), "Asking you", CanvasTone::Accent),
        (chat(ChatMark::Delegated, false, None, false), "Working on a Delegation", CanvasTone::Accent),
        (chat(ChatMark::Running, false, None, false), "Running", CanvasTone::Accent),
        (chat(ChatMark::Idle, false, Some(now - 25 * 60_000), false), "Idle · 25m ago", CanvasTone::Ink3),
        (chat(ChatMark::Idle, false, Some(now - 1000), false), "Idle · just now", CanvasTone::Ink3),
        (chat(ChatMark::Idle, false, None, false), "Idle", CanvasTone::Ink3),
        (chat(ChatMark::Unread, false, Some(now - 3 * 60_000), false), "Finished · 3m ago", CanvasTone::Accent),
        (chat(ChatMark::Idle, true, Some(now - 3 * 60_000), false), "Failed · 3m ago", CanvasTone::Red),
    ];
    for (chat, label, tone) in cases {
        assert_eq!(canvas_status(&chat, now), (label.to_string(), tone));
    }
}

#[test]
fn the_outline_follows_the_most_urgent_chat() {
    assert_eq!(canvas_attention(&[ChatMark::Question, ChatMark::Waiting]), Some(Attention::Waiting));
    assert_eq!(canvas_attention(&[ChatMark::Running, ChatMark::Question]), Some(Attention::Question));
    assert_eq!(canvas_attention(&[ChatMark::Running, ChatMark::Idle]), None);
}

#[test]
fn the_filter_keeps_and_counts() {
    assert!(CanvasFilter::NeedsYou.matches(ChatMark::Question));
    assert!(!CanvasFilter::NeedsYou.matches(ChatMark::Delegated));
    assert!(CanvasFilter::Running.matches(ChatMark::Delegated));
    assert!(!CanvasFilter::Running.matches(ChatMark::Unread));
    assert!(CanvasFilter::All.matches(ChatMark::Idle));
    let card = |marks: &[ChatMark]| CanvasWorktree {
        id: 1,
        path: "/repo/a".into(),
        branch: "a".into(),
        diff: None,
        chats: marks.iter().map(|mark| CanvasChat::new(1, "x", *mark)).collect(),
        shared_chat: None,
    };
    let worktrees = [card(&[ChatMark::Waiting, ChatMark::Idle]), card(&[ChatMark::Running, ChatMark::Question, ChatMark::Delegated])];
    assert_eq!(canvas_filter_counts(&worktrees), [5, 2, 2]);
}

fn cards(name: &str, rows: &[usize]) -> ProjectCards {
    ProjectCards {
        id: format!("/p/{name}"),
        path: format!("/p/{name}").into(),
        name: name.into(),
        position: None,
        worktrees: rows
            .iter()
            .enumerate()
            .map(|(i, n)| CanvasWorktree {
                id: i as u64 + 1,
                path: format!("/w/{name}/{i}").into(),
                branch: format!("b{i}").into(),
                diff: None,
                chats: (0..*n).map(|k| CanvasChat::new(k as u64 + 1, "c", ChatMark::Idle)).collect(),
                shared_chat: None,
            })
            .collect(),
    }
}

#[test]
fn cards_fill_the_shorter_column_and_size_their_section() {
    assert_eq!(card_height(1), 64.0);
    assert_eq!(card_height(3), 26.0 + 3.0 * 38.0 + 2.0 * 21.0 + 26.0);
    let graph = build(&[cards("a", &[1, 3, 1, 1])], &[], &BTreeMap::new(), &BTreeMap::new(), CanvasFilter::All);
    let section = &graph.sections[0];
    let at: Vec<(f32, f32)> = section.cards.iter().map(|card| (card.x, card.y)).collect();
    assert_eq!(at, vec![(16.0, 52.0), (308.0, 52.0), (16.0, 128.0), (16.0, 204.0)]);
    assert_eq!((section.width, section.height), (600.0, 204.0 + 64.0 + 16.0));
    assert_eq!((section.chat_count, section.worktree_count), (6, 4));
}

#[test]
fn sections_flow_in_rows_and_keep_saved_places() {
    let projects: Vec<ProjectCards> = ["a", "b", "c", "d"].iter().map(|name| cards(name, &[1, 1])).collect();
    let graph = build(&projects, &[], &BTreeMap::new(), &BTreeMap::new(), CanvasFilter::All);
    let at: Vec<(f32, f32)> = graph.sections.iter().map(|s| (s.x, s.y)).collect();
    assert_eq!(at, vec![(0.0, 0.0), (696.0, 0.0), (0.0, 228.0), (696.0, 228.0)]);
    let mut moved = BTreeMap::new();
    moved.insert(project_node_id("/p/b"), Point::new(40.0, 900.0));
    let mut saved = BTreeMap::new();
    saved.entry("/p/a".to_string()).or_insert_with(BTreeMap::new).insert("/w/a/1".to_string(), Point::new(400.0, 60.0));
    let graph = build(&projects, &[], &saved, &moved, CanvasFilter::All);
    assert_eq!((graph.sections[1].x, graph.sections[1].y), (40.0, 900.0));
    assert_eq!((graph.sections[2].x, graph.sections[2].y), (788.0, 0.0));
    assert_eq!((graph.sections[0].cards[1].x, graph.sections[0].width), (400.0, 692.0));
}

#[test]
fn empty_projects_stay_only_when_kept() {
    let projects = [cards("a", &[1]), cards("empty", &[])];
    assert_eq!(build(&projects, &[], &BTreeMap::new(), &BTreeMap::new(), CanvasFilter::All).sections.len(), 1);
    let kept = build(&projects, &["/p/empty".to_string()], &BTreeMap::new(), &BTreeMap::new(), CanvasFilter::All);
    assert_eq!((kept.sections[1].width, kept.sections[1].height), (308.0, 68.0));
}

#[test]
fn a_filter_dims_cards_with_no_matching_chat() {
    let mut project = cards("a", &[1, 1]);
    project.worktrees[1].chats[0].mark = ChatMark::Running;
    let graph = build(&[project], &[], &BTreeMap::new(), &BTreeMap::new(), CanvasFilter::Running);
    assert_eq!(graph.sections[0].cards.iter().map(|card| card.dimmed).collect::<Vec<_>>(), [true, false]);
}

#[test]
fn node_ids_and_tones_match_main() {
    assert_eq!(project_node_id("/p/a b"), "project:%2Fp%2Fa%20b");
    assert_eq!(worktree_node_id("id", "/w/x"), "worktree:id:%2Fw%2Fx");
    assert_eq!(end_node_id(&LinkEnd::project("id")), "project:id");
    assert_eq!(section_tone("a"), SectionTone::Green);
    assert_eq!(section_tone("b"), SectionTone::Purple);
    assert_eq!(section_tone("c"), SectionTone::Accent);
    assert_eq!(section_tone("ab"), SectionTone::Accent);
}

#[test]
fn handles_sit_half_a_dot_outside_and_snap_within_twenty() {
    let graph = build(&[cards("a", &[1]), cards("b", &[1])], &[], &BTreeMap::new(), &BTreeMap::new(), CanvasFilter::All);
    let card = graph.sections[0].cards[0].id.clone();
    assert_eq!(graph.handle(&card, Side::Left), Some([11.0, 52.0 + 32.0]));
    assert_eq!(graph.handle(&card, Side::Right), Some([16.0 + 276.0 + 5.0, 84.0]));
    assert_eq!(graph.handle(&graph.sections[1].id, Side::Left), Some([404.0 - 5.0, 26.0]));
    assert_eq!(graph.handle_near(300.0, 90.0, SNAP), Some((card.clone(), Side::Right)));
    assert_eq!(graph.handle_near(330.0, 84.0, SNAP), None);
    assert_eq!(graph.sides(&card, &graph.sections[1].id), (Side::Right, Side::Left));
    assert_eq!(graph.sides(&graph.sections[1].id, &card), (Side::Left, Side::Right));
    assert_eq!(graph.end_of(&card), Some(LinkEnd::worktree("/p/a", "/w/a/0")));
}

#[test]
fn the_step_path_turns_at_the_middle_with_rounded_corners() {
    let (points, label) = step_points([0.0, 0.0], Side::Right, [200.0, 100.0], Side::Left);
    assert_eq!(points, vec![[0.0, 0.0], [20.0, 0.0], [100.0, 0.0], [100.0, 100.0], [180.0, 100.0], [200.0, 100.0]]);
    assert_eq!(label, [100.0, 50.0]);
    let (backward, _) = step_points([200.0, 0.0], Side::Left, [0.0, 100.0], Side::Right);
    assert_eq!(backward[2], [100.0, 0.0]);
    let (line, _) = smooth_step([0.0, 0.0], Side::Right, [200.0, 100.0], Side::Left);
    assert_eq!(line.first(), Some(&[0.0, 0.0]));
    assert_eq!(line.last(), Some(&[200.0, 100.0]));
    assert!(line.contains(&[90.0, 0.0]) && line.contains(&[100.0, 10.0]));
    assert!(!line.contains(&[100.0, 0.0]));
    let (same, label) = step_points([0.0, 0.0], Side::Right, [10.0, 100.0], Side::Right);
    assert_eq!(same.len(), 5);
    assert_eq!(label[1], 50.0);
}

#[test]
fn a_press_hits_the_line_within_ten_points() {
    let (line, _) = smooth_step([0.0, 0.0], Side::Right, [200.0, 100.0], Side::Left);
    assert!(hits(&line, [50.0, 8.0]));
    assert!(hits(&line, [104.0, 50.0]));
    assert!(!hits(&line, [50.0, 30.0]));
    assert!(!hits(&line, [150.0, 50.0]));
}

#[test]
fn dashes_flow_along_the_line() {
    let line = [[0.0, 0.0], [20.0, 0.0]];
    assert_eq!(dashes(&line, 6.0, 4.0, 0.0), vec![vec![[0.0, 0.0], [6.0, 0.0]], vec![[10.0, 0.0], [16.0, 0.0]]]);
    let moved = dashes(&line, 6.0, 4.0, -2.0);
    assert_eq!(moved, vec![vec![[2.0, 0.0], [8.0, 0.0]], vec![[12.0, 0.0], [18.0, 0.0]]]);
}

fn project(id: &str, path: &str, name: &str) -> CanvasProject {
    CanvasProject { id: id.into(), path: path.into(), name: name.into(), position: None, state: None }
}

#[test]
fn chat_mode_rules_follow_chat_links() {
    let projects = [project("a", "/a", "alpha"), project("b", "/b", "beta")];
    let link = |a: LinkEnd, b: LinkEnd| CanvasLink::new("l", a, b);
    let wt = |p: &str, path: &str| LinkEnd::worktree(p, path);
    assert_eq!(
        shared_chat_eligibility(&link(LinkEnd::project("a"), wt("b", "/w/b")), &projects),
        Some("Choose a Link between two Worktrees.")
    );
    assert_eq!(
        shared_chat_eligibility(&link(wt("a", "/w/1"), wt("a", "/w/2")), &projects),
        Some("Shared Chat needs Worktrees from different Projects.")
    );
    assert_eq!(shared_chat_eligibility(&link(wt("a", "/w/a"), wt("c", "/w/c")), &projects), Some("A linked Project is unavailable."));
    assert_eq!(
        shared_chat_eligibility(&link(wt("a", "/a"), wt("b", "/w/b")), &projects),
        Some("Create isolated Worktrees first. Main checkouts keep separate Chats.")
    );
    let open = link(wt("a", "/w/a"), wt("b", "/w/b"));
    assert_eq!(shared_chat_eligibility(&open, &projects), None);
    assert_eq!(chat_mode_label(&open), SEPARATE);
    assert_eq!(chat_mode_actions(&open, &projects), vec![(ChatMode::Shared, "Use shared Chat")]);
    let mut shared = open.clone();
    shared.shared_chat = Some(SharedChat { link_id: "n".into(), session_id: 1 });
    assert_eq!(chat_mode_label(&shared), SHARED);
    assert_eq!(chat_mode_actions(&shared, &projects), vec![(ChatMode::Separate, "Use separate Chats")]);
    let mut switching = open.clone();
    switching.transition = Some(ChatMode::Shared);
    assert_eq!(chat_mode_label(&switching), "Switching to shared Chat");
    assert_eq!(
        chat_mode_actions(&switching, &projects),
        vec![(ChatMode::Shared, "Finish switching"), (ChatMode::Separate, "Return to separate Chats")]
    );
    assert_eq!(chat_mode_end_label(&wt("a", "/w/feature"), &projects, None), "alpha / feature");
    assert_eq!(chat_mode_end_label(&wt("z", "/w/feature"), &projects, Some("main")), "Unavailable Project / main");
}
