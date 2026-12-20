use rune::{Env, Runtime};

use super::layout::{Layout, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH};
use super::sidebar::{CLASSIC_HEIGHT, ROW_INSET};
use super::*;
use crate::app::{State, WINDOW_SIZE};
use crate::logic::marks::ChatMark;

const W: f32 = WINDOW_SIZE.0;
const H: f32 = WINDOW_SIZE.1;

fn runtime(change: impl FnOnce(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    change(&mut state);
    let mut rt = Runtime::new(state, view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt.frame(0.016);
    rt
}

fn rect(rt: &Runtime<State>, key: &str) -> [f32; 4] {
    rt.presented(key).unwrap_or_else(|| panic!("{key} is not drawn")).0
}

fn press(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0);
    rt.frame(1.016);
}

fn store(name: &str) -> std::path::PathBuf {
    std::env::temp_dir().join(format!("milagre-rune-layout-{}-{name}.json", std::process::id()))
}

#[test]
fn the_fixture_fills_the_shell() {
    let rt = runtime(|_| {});
    let model = &rt.state.model;
    assert!(model.rows.len() > 20, "{} rows", model.rows.len());
    assert!(*model.done > 0);
    assert!(!model.usage.is_empty());
    assert!(!model.info.title.is_empty());
    assert!(!model.chat.items.is_empty());
    assert!(model.info.details.iter().any(|d| d.title == "Environment"));
    assert!(model.rows.iter().any(|r| r.mark != ChatMark::Idle));
    assert_eq!(rt.state.open.as_deref(), Some(model.chat.key.as_str()));
}

#[test]
fn cards_float_twelve_points_from_the_edges() {
    let rt = runtime(|_| {});
    assert_eq!(rect(&rt, "top-row"), [0.0, 0.0, W, CHROME_HEIGHT]);
    assert_eq!(rect(&rt, "sidebar"), [GUTTER, CHROME_HEIGHT, SIDEBAR_MIN_WIDTH, H - CHROME_HEIGHT - GUTTER]);
    let left = GUTTER + SIDEBAR_MIN_WIDTH + GUTTER;
    assert_eq!(rect(&rt, "main"), [left, CHROME_HEIGHT, W - left - GUTTER, H - CHROME_HEIGHT]);
    let card = rect(&rt, "card");
    assert_eq!([card[0], card[1], card[0] + card[2]], [left, CHROME_HEIGHT, W - GUTTER]);
    let column = rect(&rt, "chat/column");
    assert_eq!(column[2], crate::theme::appearance::DEFAULT_COLUMN);
    assert!((column[0] + column[2] / 2.0 - (card[0] + card[2] / 2.0)).abs() < 1.0, "the column centres in the Chat area");
}

#[test]
fn the_bar_follows_the_traffic_lights() {
    let rt = runtime(|_| {});
    for (i, key) in ["bar/sidebar", "bar/routines", "bar/search"].iter().enumerate() {
        assert_eq!(rect(&rt, key), [top_bar::BAR_LEFT + i as f32 * 40.0, CHROME_TOP, 32.0, 32.0], "{key}");
    }
    assert_eq!(rect(&rt, "bar/title")[0], main_left(&rt.state) + top_bar::TITLE_INSET);
}

#[test]
fn corner_buttons_keep_the_desktop_order() {
    let rt = runtime(|_| {});
    let keys = ["corner/details", "corner/terminal", "corner/changes", "corner/browser", "corner/canvas"];
    let xs: Vec<f32> = keys.iter().map(|key| rect(&rt, key)[0]).collect();
    for pair in xs.windows(2) {
        assert_eq!(pair[1] - pair[0], CORNER_PITCH);
    }
    let canvas = rect(&rt, "corner/canvas");
    assert_eq!([canvas[0] + canvas[2], canvas[1]], [W - GUTTER, CHROME_TOP]);
}

#[test]
fn rows_sit_inset_in_the_sidebar() {
    let rt = runtime(|_| {});
    let first = rt.state.model.rows[0].key.clone();
    let r = rect(&rt, &first);
    assert_eq!([r[0], r[2], r[3]], [GUTTER + ROW_INSET, SIDEBAR_MIN_WIDTH - 2.0 * ROW_INSET, CLASSIC_HEIGHT]);
}

#[test]
fn the_sidebar_collapses_to_the_rail() {
    let mut rt = runtime(|_| {});
    press(&mut rt, "bar/sidebar");
    assert!(!*rt.state.sidebar_open);
    assert_eq!(rect(&rt, "sidebar")[2], RAIL_WIDTH);
    assert_eq!(rect(&rt, "card")[0], GUTTER + RAIL_WIDTH + GUTTER);
    assert!(rt.presented("sidebar/footer").is_none());
    assert!(rt.presented("rail/new-chat").is_some());
    assert_eq!(rect(&rt, "bar/title")[0], top_bar::BAR_END + top_bar::BAR_GAP, "the title starts after the bar buttons");
    press(&mut rt, "bar/sidebar");
    assert!(*rt.state.sidebar_open);
}

#[test]
fn a_narrow_window_collapses_the_sidebar_until_it_widens() {
    let mut s = State::fixture();
    s.window_resized([1000.0, H]);
    assert!(!*s.sidebar_open);
    s.window_resized([1200.0, H]);
    assert!(*s.sidebar_open, "it opens again when the window widens");
    s.window_resized([1000.0, H]);
    s.toggle_sidebar();
    s.window_resized([1200.0, H]);
    assert!(*s.sidebar_open, "opened by hand while narrow, it stays open");
    s.window_resized([1000.0, H]);
    s.toggle_sidebar();
    s.toggle_sidebar();
    s.window_resized([1200.0, H]);
    assert!(!*s.sidebar_open, "collapsed by hand, it stays collapsed");
}

#[test]
fn details_float_over_the_chat_and_stay_open() {
    let path = store("details");
    let _ = std::fs::remove_file(&path);
    let mut rt = runtime(|s| *s.layout = Layout::load(Some(path.clone())));
    assert!(rt.presented("details").is_none(), "closed by default");
    press(&mut rt, "corner/details");
    let details = rect(&rt, "details");
    assert_eq!([details[0] + details[2], details[1], details[2]], [W - GUTTER, CHROME_HEIGHT, details::WIDTH]);
    let card = rect(&rt, "card");
    assert_eq!(card[0] + card[2], W - GUTTER, "the overlay doesn't take the Chat's width");
    assert!(Layout::load(Some(path.clone())).details_open, "the next launch opens it");
    press(&mut rt, "corner/details");
    assert!(rt.presented("details").is_none());
    assert!(!Layout::load(Some(path.clone())).details_open);
    let _ = std::fs::remove_file(&path);
}

#[test]
fn a_background_tasks_heading_folds_its_section() {
    let mut rt = runtime(|s| s.layout.details_open = true);
    let heading = "details/heading/Background tasks";
    press(&mut rt, heading);
    assert!(rt.state.details_folds.contains("Background tasks"));
    press(&mut rt, heading);
    assert!(rt.state.details_folds.is_empty());
}

#[test]
fn a_panel_card_takes_its_width_from_the_chat() {
    let mut rt = runtime(|_| {});
    press(&mut rt, "corner/changes");
    let card = rect(&rt, "dock/changes");
    assert_eq!([card[0] + card[2], card[1] + card[3]], [W - GUTTER, H - GUTTER]);
    let chat = rect(&rt, "main/chat");
    assert_eq!(chat[1] + chat[3], H, "the Chat area runs to the window's foot");
    assert_eq!(chat[0] + chat[2] + dock::CARD_GAP, card[0]);
    press(&mut rt, "corner/changes");
    assert!(rt.presented("dock/changes").is_none());
}

#[test]
fn the_composer_sits_its_own_margin_above_the_window_foot() {
    let rt = runtime(|_| {});
    let composer = rect(&rt, "composer/dock");
    assert_eq!(composer[1] + composer[3], H - crate::workspace::chat::composer::COMPOSER_BOTTOM);
    let column = rect(&rt, "chat/column");
    assert_eq!([column[0], column[2]], [composer[0], composer[2]], "messages and the composer share the column's edges");
}

#[test]
fn the_terminal_drawer_opens_under_the_chat() {
    let mut rt = runtime(|_| {});
    press(&mut rt, "corner/terminal");
    let drawer = rect(&rt, "terminal");
    assert_eq!([drawer[3], drawer[1] + drawer[3]], [TERMINAL_HEIGHT, H - GUTTER]);
    press(&mut rt, "terminal/hide");
    assert!(!*rt.state.terminal_open);
}

#[test]
fn the_sidebar_edge_resizes_and_resets() {
    let path = store("width");
    let _ = std::fs::remove_file(&path);
    let mut s = State::fixture();
    *s.layout = Layout::load(Some(path.clone()));
    s.layout.drag_sidebar_width(300.4);
    assert_eq!(Layout::load(Some(path.clone())).sidebar_width, SIDEBAR_MIN_WIDTH, "a drag saves when it ends");
    s.layout.commit_sidebar_width(900.0);
    assert_eq!(Layout::load(Some(path.clone())).sidebar_width, SIDEBAR_MAX_WIDTH);
    let mut rt = Runtime::new(s, view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    assert_eq!(rect(&rt, "sidebar")[2], SIDEBAR_MAX_WIDTH);
    let (x, y) = rt.find("sidebar/resize").expect("the edge");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.05);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.1);
    assert_eq!(rt.state.layout.sidebar_width, SIDEBAR_MIN_WIDTH, "a double press resets it");
    let _ = std::fs::remove_file(&path);
}

#[test]
fn a_drag_selects_across_messages() {
    let mut rt = runtime(|_| {});
    let texts: Vec<String> = rt
        .state
        .model
        .chat
        .items
        .iter()
        .enumerate()
        .filter(|(_, it)| !matches!(it, super::model::TranscriptItem::Activity { .. }))
        .map(|(i, _)| format!("chat/item/{i}"))
        .collect();
    let [.., from, to] = texts.as_slice() else { panic!("two messages") };
    let (a, b) = (rect(&rt, from), rect(&rt, to));
    rt.pointer_down(a[0] + 1.0, a[1] + 4.0);
    rt.frame(0.016);
    rt.pointer_move(b[0] + b[2] - 1.0, b[1] + b[3] - 4.0);
    rt.frame(0.016);
    rt.pointer_up(b[0] + b[2] - 1.0, b[1] + b[3] - 4.0);
    rt.frame(0.016);
    let selected = rt.selected_text().expect("a selection");
    assert!(selected.lines().filter(|l| !l.trim().is_empty()).count() >= 2, "{selected:?}");
}

#[test]
fn pressing_a_row_opens_it() {
    let mut rt = runtime(|_| {});
    let second = rt.state.model.rows[1].key.clone();
    let (x, y) = rt.find(&second).expect("second row");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0);
    assert_eq!(rt.state.open.as_deref(), Some(second.as_str()));
}

fn inside(outer: [f32; 4], inner: [f32; 4]) -> bool {
    inner[0] >= outer[0] - 0.5 && inner[0] + inner[2] <= outer[0] + outer[2] + 0.5
}

#[test]
fn a_narrow_chat_keeps_its_parts_inside_the_column() {
    let rt = runtime(|s| {
        s.open_dock(PanelKind::Changes);
        s.open_dock(PanelKind::Browser);
    });
    let chat = rect(&rt, "main/chat");
    assert!(chat[2] < 360.0, "both panels leave a narrow Chat: {chat:?}");
    let bubbles: Vec<_> = (0..rt.state.model.chat.items.len()).filter_map(|i| rt.presented(&format!("chat/item/{i}/bubble"))).collect();
    assert!(!bubbles.is_empty());
    for (bubble, _) in bubbles {
        assert!(inside(chat, bubble), "bubble {bubble:?} leaves {chat:?}");
    }
    for key in ["composer/send", "pills/agents", "chat/approval/approval-1/deny", "chat/approval/approval-1/once"] {
        assert!(inside(chat, rect(&rt, key)), "{key} leaves the Chat");
    }
    let tabs = rect(&rt, "changes/tabs");
    let refresh = rect(&rt, "changes/refresh");
    assert!(tabs[0] + tabs[2] <= refresh[0] + 0.5, "the PR tabs run under Refresh: {tabs:?} {refresh:?}");
}

#[test]
fn a_tall_terminal_leaves_the_chat_its_quarter() {
    let rt = runtime(|s| {
        s.terminals.height = 2000.0;
        *s.terminal_open = true;
    });
    let pane = rect(&rt, "main/chat");
    let drawer = rect(&rt, "terminal");
    assert!(drawer[3] <= (pane[3] - GUTTER) * 0.75 + 0.5, "the drawer {drawer:?} takes more than three quarters of {pane:?}");
    let composer = rect(&rt, "composer");
    assert!(composer[1] + composer[3] <= drawer[1] + 0.5, "the composer {composer:?} runs into the drawer {drawer:?}");
    let pills = rect(&rt, "pills");
    assert!(pills[1] + pills[3] <= composer[1] + 0.5);
}

fn fixture_key(title: &str) -> String {
    let source = crate::data::FixtureSource::new();
    source
        .data()
        .scopes
        .iter()
        .find_map(|scope| {
            let chat = scope.state.sessions.values().find(|chat| chat.display_title(&[]) == title)?;
            Some(scope.scope().chat_key(chat.id))
        })
        .unwrap_or_else(|| panic!("no fixture Chat titled {title}"))
}

#[test]
fn subchats_and_done_chats_open_themselves() {
    let mut s = State::fixture();
    for title in ["Sidebar snapshot check", "Align the data layer with the app", "Mac Disk Cleanup"] {
        let key = fixture_key(title);
        s.open_chat(&key);
        assert_eq!(s.open.as_deref(), Some(key.as_str()), "{title}");
        assert_eq!(s.model.info.title, title);
        assert!(!s.model.info.project.is_empty(), "{title} names its Project");
    }
}

#[test]
fn a_resize_builds_the_view_once_per_frame() {
    let mut rt = runtime(|_| {});
    rt.check_live_only(false);
    rt.frame(1.0);
    let (rebuilds, commits) = (rt.stats.rebuilds, rt.stats.commits);
    let mut t = 1.0;
    for step in 1..=10 {
        rt.set_viewport((W + 10.0 * step as f32, H), 2.0);
        t += 0.016;
        rt.frame(t);
    }
    assert_eq!(rt.stats.rebuilds - rebuilds, 10, "one build for each new size, none for the layout that follows");
    assert_eq!(rt.stats.commits - commits, 10);
    assert_eq!(rect(&rt, "window")[2], W + 100.0);
    assert_eq!(rt.state.window(), [W + 100.0, H]);
}

#[test]
fn a_resize_into_a_narrow_window_still_collapses_the_sidebar() {
    let mut rt = runtime(|_| {});
    rt.set_viewport((1000.0, H), 2.0);
    rt.frame(0.032);
    rt.frame(0.048);
    assert!(!*rt.state.sidebar_open);
    assert_eq!(rect(&rt, "window")[2], 1000.0);
    rt.set_viewport((1200.0, H), 2.0);
    rt.frame(0.064);
    rt.frame(0.08);
    assert!(*rt.state.sidebar_open);
}

fn polled() -> Runtime<State> {
    let mut rt = Runtime::new(State::fixture(), view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = crate::app::spec().poll;
    rt.frame(0.0);
    rt.frame(0.016);
    rt.frame(0.5);
    rt
}

#[test]
fn typing_in_the_composer_builds_neither_the_sidebar_nor_the_transcript() {
    use crate::ui::zone::builds;
    let mut rt = polled();
    rt.update(|_, tx| tx.focus(chat::composer::INPUT, true));
    rt.frame(0.016);
    let (sidebar, transcript, views) = (builds("sidebar"), builds("chat/scroll"), rt.stats.rebuilds);
    for c in "a new prompt".chars() {
        rt.key(rune::KeyEvent { key: rune::Key::Text(c.to_string()), mods: rune::Mods::default() });
        rt.frame(0.016);
    }
    assert_eq!(rt.state.composer.prompt(), "a new prompt");
    assert!(rt.stats.rebuilds > views, "each key builds the view");
    assert_eq!(builds("sidebar"), sidebar, "the sidebar card is kept");
    assert_eq!(builds("chat/scroll"), transcript, "the transcript is kept");
}

#[test]
fn a_sidebar_change_builds_the_sidebar_but_not_the_transcript_or_the_composer() {
    use crate::ui::zone::builds;
    let mut rt = polled();
    let (sidebar, transcript, composer) = (builds("sidebar"), builds("chat/scroll"), builds("composer/dock"));
    let open = rt.state.sidebar.done_open;
    rt.update(|s, _| s.sidebar_toggle_done());
    rt.frame(0.016);
    assert_ne!(rt.state.sidebar.done_open, open);
    assert_eq!(builds("sidebar"), sidebar + 1, "the sidebar card builds once");
    assert_eq!(builds("chat/scroll"), transcript, "the transcript is kept");
    assert_eq!(builds("composer/dock"), composer, "the composer is kept");
}

/// The zones' builds so far: the sidebar card, the transcript and the composer dock.
fn zone_builds() -> [usize; 3] {
    use crate::ui::zone::builds;
    [builds("sidebar"), builds("chat/scroll"), builds("composer/dock")]
}

/// Takes a read of the daemon's model changed by `change`, as the live source hands the window each one, its clock
/// a second on.
fn model_event(rt: &mut Runtime<State>, clock: f64, change: impl FnOnce(&mut ShellModel)) {
    let mut model = rt.state.model.snapshot();
    change(&mut model);
    model.chat.thread.at += 1000;
    model.composer = model::ComposerInputs::of(&model.info, &model.chat, model.composer.pull_requests.clone());
    rt.update(|s, _| {
        s.model.set(model);
    });
    rt.frame(clock);
}

#[test]
fn a_streamed_token_builds_the_transcript_but_neither_the_sidebar_nor_the_composer() {
    let mut rt = polled();
    let [sidebar, transcript, composer] = zone_builds();
    for (i, clock) in [0.6, 0.616, 0.632].into_iter().enumerate() {
        model_event(&mut rt, clock, |m| {
            let run = m.chat.thread.run.as_mut().expect("the fixture's run");
            run.text = format!("{} word{i}", run.text).into();
        });
    }
    let [sidebar_now, transcript_now, composer_now] = zone_builds();
    assert!(transcript_now >= transcript + 3, "each token builds the transcript");
    assert_eq!(sidebar_now, sidebar, "the sidebar card is kept");
    assert_eq!(composer_now, composer, "the composer is kept");
}

#[test]
fn layout_moving_the_composer_leaves_it_as_it_was() {
    let mut rt = polled();
    rt.update(|s, _| s.toggle_sidebar());
    settle(&mut rt);
    let composer = crate::ui::zone::builds("composer/dock");
    model_event(&mut rt, 2.6, |m| {
        let run = m.chat.thread.run.as_mut().expect("the fixture's run");
        run.text = format!("{} word", run.text).into();
    });
    assert_eq!(crate::ui::zone::builds("composer/dock"), composer, "the composer is kept after the sidebar moved it");
}

#[test]
fn the_composer_keeps_what_it_draws_over_the_window_through_a_streamed_token() {
    use crate::workspace::chat::composer::{dictation, scenes};
    type Open = fn(&mut State);
    let cases: [(Open, &str); 3] = [
        (scenes::picker, "composer/picker/row/claude:claude-opus-5-5"),
        (scenes::context_card, "composer/context-body"),
        (dictation::scenes::permission, "composer/dictation/open-settings"),
    ];
    for (open, over) in cases {
        let mut rt = polled();
        rt.update(|s, _| open(s));
        settle(&mut rt);
        assert!(rt.find(over).is_some(), "{over} is drawn");
        let composer = crate::ui::zone::builds("composer/dock");
        for (i, clock) in [2.6, 2.616, 2.632].into_iter().enumerate() {
            model_event(&mut rt, clock, |m| {
                let run = m.chat.thread.run.as_mut().expect("the fixture's run");
                run.text = format!("{} word{i}", run.text).into();
            });
            assert!(rt.find(over).is_some(), "{over} stays drawn");
        }
        assert_eq!(crate::ui::zone::builds("composer/dock"), composer, "the composer is kept with {over} open");
    }
}

#[test]
fn another_chats_status_builds_the_sidebar_but_neither_the_transcript_nor_the_composer() {
    let mut rt = polled();
    rt.update(|s, _| s.toggle_sidebar());
    settle(&mut rt);
    let other = rt
        .state
        .sidebar
        .lists
        .entries
        .iter()
        .filter_map(|entry| entry.row())
        .find(|row| Some(row.key.as_str()) != rt.state.open.as_deref() && row.mark == ChatMark::Idle && row.tab_chats.is_empty());
    let other = other.expect("another idle Chat").key.clone();
    let mark = |rt: &mut Runtime<State>, clock: f64, running: bool| {
        rt.update(|s, _| {
            if running {
                s.sidebar.data.runs.runs.insert(other.clone(), crate::data::AgentRun::default());
            } else {
                s.sidebar.data.runs.runs.remove(&other);
            }
            s.sidebar.refresh();
        });
        rt.frame(clock);
    };
    mark(&mut rt, 2.6, true);
    let [sidebar, transcript, composer] = zone_builds();
    mark(&mut rt, 2.7, false);
    assert_eq!(zone_builds(), [sidebar + 1, transcript, composer], "only the rail builds");
}

#[test]
fn a_model_switch_builds_neither_the_sidebar_nor_the_transcript() {
    let mut rt = polled();
    let [sidebar, transcript, _] = zone_builds();
    model_event(&mut rt, 0.6, |m| {
        let summary = m.info.record.as_mut().and_then(|chat| chat.summary.as_mut()).expect("the open Chat's summary");
        summary.last_model = Some("claude-sonnet-5-5".into());
    });
    assert_eq!(rt.state.model.composer.model.as_deref(), Some("claude-sonnet-5-5"));
    let [sidebar_now, transcript_now, _] = zone_builds();
    assert_eq!((sidebar_now, transcript_now), (sidebar, transcript), "the sidebar card and the transcript are kept");
}

/// The focused element's key, and whether its focus shows (`:focus-visible`).
fn focus(rt: &Runtime<State>) -> Option<(String, bool)> {
    rt.elements().into_iter().find(|e| e.focused).map(|e| (e.key.unwrap_or(e.path), e.focus_visible))
}

fn row_titled(rt: &Runtime<State>, title: &str) -> String {
    rt.state.model.rows.iter().find(|r| r.title == title).unwrap_or_else(|| panic!("no row {title}")).key.clone()
}

fn settle(rt: &mut Runtime<State>) {
    rt.frame(2.0);
    rt.frame(2.016);
    rt.frame(2.5);
}

#[test]
fn an_accessibility_press_on_a_row_hands_focus_to_the_prompt_without_a_ring() {
    use rune::accesskit::{Action, ActionData};
    let mut rt = runtime(|_| {});
    let typed = Some(ActionData::Value("a draft".into()));
    assert!(rt.accessibility_action(chat::composer::INPUT, Action::SetValue, typed));
    settle(&mut rt);
    assert_eq!(focus(&rt), Some((chat::composer::INPUT.to_owned(), true)), "a reader's edit focuses the prompt as the keys do");
    let orbit = row_titled(&rt, "Orbit ops");
    assert!(rt.accessibility_action(&orbit, Action::Click, None));
    settle(&mut rt);
    assert_eq!(rt.state.open.as_deref(), Some(orbit.as_str()));
    let answer = chat::composer::prompt_key(&rt.state);
    assert_ne!(answer, chat::composer::INPUT, "Orbit ops waits on a question, whose answer takes the prompt's place");
    assert_eq!(focus(&rt), Some((answer, false)), "focus goes to the prompt, as main's does");
    assert!(rt.elements().iter().all(|e| !e.focus_visible), "no ring stays on a row");
}

#[test]
fn a_click_on_a_row_hands_focus_to_the_prompt_without_a_ring() {
    let mut rt = runtime(|_| {});
    let other = row_titled(&rt, "Rust terminal owner migration");
    press(&mut rt, &other);
    assert_eq!(rt.state.open.as_deref(), Some(other.as_str()));
    assert_eq!(focus(&rt), Some((chat::composer::INPUT.to_owned(), false)));
}

#[test]
fn the_keys_ring_a_row_and_return_opens_its_chat_in_the_prompt() {
    let mut rt = runtime(|_| {});
    let other = row_titled(&rt, "Rust terminal owner migration");
    let to = other.clone();
    rt.update(move |_, tx| tx.focus(to, true));
    rt.frame(1.0);
    assert_eq!(focus(&rt), Some((other.clone(), true)), "a row the keys reach shows its ring");
    rt.key(rune::KeyEvent { key: rune::Key::Enter, mods: rune::Mods::default() });
    settle(&mut rt);
    assert_eq!(rt.state.open.as_deref(), Some(other.as_str()), "Return presses the row, as a button");
    assert_eq!(focus(&rt), Some((chat::composer::INPUT.to_owned(), true)));
}

#[test]
fn the_transcript_runs_under_the_dock_and_ends_above_it() {
    let key = fixture_key("Release train v0.233");
    let mut rt = runtime(|s| s.open_chat(&key));
    rt.frame(0.032);
    let (card, scroll, dock, foot) = (rect(&rt, "card"), rect(&rt, "chat/scroll"), rect(&rt, "chat/dock"), rect(&rt, "chat/foot"));
    assert_eq!(scroll[1] + scroll[3], card[1] + card[3], "the scroller reaches the card's foot");
    assert_eq!(dock[1] + dock[3], card[1] + card[3], "the dock floats at the foot");
    assert_eq!(
        foot[3],
        dock[3].ceil() + crate::workspace::chat::COMPOSER_GAP,
        "the transcript ends the dock's height and a gap above the foot"
    );
}

#[test]
fn the_wheel_scrolls_the_transcript_over_the_dock_beside_the_pills() {
    let key = fixture_key("Release train v0.233");
    let mut rt = runtime(|s| s.open_chat(&key));
    rt.frame(0.032);
    let (pills, composer) = (rect(&rt, "pills"), rect(&rt, "composer"));
    let before = rect(&rt, "chat/foot");
    rt.wheel(composer[0] + composer[2] - 40.0, pills[1] + pills[3] / 2.0, 400.0);
    rt.frame(0.5);
    rt.frame(1.5);
    assert!(rect(&rt, "chat/foot")[1] > before[1] + 100.0, "the transcript scrolled up from over the empty pills row");
}
