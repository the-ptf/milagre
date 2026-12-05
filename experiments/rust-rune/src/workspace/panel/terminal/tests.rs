use alacritty_terminal::index::Side;
use alacritty_terminal::term::TermMode;
use rune::clipboard::MemoryClipboard;
use rune::{App, Env, Key, KeyEvent, Mods, Runtime};

use super::emulator::{Emulator, Pick, Size};
use super::keys::{KeyRoute, control_byte, paste_bytes, route_on, scroll_arrows};
use super::paint::xterm_256;
use super::run::terminal_command;
use super::{BODY, HEIGHT, MIN_HEIGHT};
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::fixture::FixtureSource;
use crate::test_support::cmd;

const OTHER: &str = "/fixture/milagre-ade#72";

struct Run {
    rt: Runtime<State>,
    fixture: FixtureSource,
    clipboard: MemoryClipboard,
    clock: f64,
}

impl Run {
    fn new(change: impl FnOnce(&mut State) + 'static) -> Run {
        let fixture = FixtureSource::new();
        let clipboard = rune::clipboard::memory();
        let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
        rt.use_clipboard(&clipboard);
        let source = fixture.clone();
        rt.update(move |s, _| {
            *s = State::on_fixture(source);
            change(s);
        });
        let mut run = Run { rt, fixture, clipboard, clock: 0.0 };
        run.frames(3);
        run
    }

    /// ⌘J under the strip: the Terminal's tab in front, then Show beside the Chat for the drawer, clicked into.
    fn open() -> Run {
        let mut run = Run::new(|_| {});
        run.key(cmd('j'));
        run.frames(3);
        let tab = run.front_tab();
        assert!(tab.starts_with("terminal:"), "⌘J brings the Terminal's tab forward: {tab}");
        assert_eq!(run.rt.presented_focus_key(), Some(BODY), "the new Terminal takes the keyboard");
        run.rt.update(move |s, _| s.tabs_set_beside(&tab, true));
        run.frames(10);
        run.press(BODY);
        run
    }

    fn front_tab(&self) -> String {
        crate::workspace::tabs::sync::front(&self.rt.state).map(|tab| tab.id()).unwrap_or_default()
    }

    fn tab_ids(&self) -> Vec<String> {
        let s = &self.rt.state;
        s.tabs.current.as_ref().map(|ws| s.tabs.set(&ws.key).tabs.iter().map(|open| open.id()).collect()).unwrap_or_default()
    }

    fn shown(&self) -> Option<bool> {
        crate::workspace::tabs::stage::terminal_stage(&self.rt.state)
    }

    fn frames(&mut self, n: usize) {
        for _ in 0..n {
            self.rt.frame(1.0 / 60.0);
            self.clock += 1.0 / 60.0;
        }
    }

    fn key(&mut self, key: KeyEvent) {
        self.rt.key(key);
        self.frames(3);
    }

    fn type_line(&mut self, line: &str) {
        self.key(KeyEvent { key: Key::Text(line.to_owned()), mods: Mods::default() });
        self.key(KeyEvent { key: Key::Enter, mods: Mods::default() });
    }

    fn press(&mut self, key: &str) {
        let (x, y) = self.rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
        self.rt.pointer_down(x, y);
        self.rt.pointer_up(x, y);
        self.frames(3);
    }

    fn ids(&self) -> Vec<String> {
        let s = &self.rt.state;
        s.terminals.chat(s.open.as_deref()).map(|entry| entry.ids.iter().map(ToString::to_string).collect()).unwrap_or_default()
    }

    fn active(&self) -> String {
        let s = &self.rt.state;
        s.terminals.chat(s.open.as_deref()).and_then(|entry| entry.active.as_deref()).expect("a shown Terminal").to_owned()
    }

    fn screen(&self) -> String {
        let s = &self.rt.state;
        s.terminals.active(s.open.as_deref()).expect("a shown Terminal").emulator.screen_text()
    }

    fn cell_point(&self, col: u16, row: u16) -> (f32, f32) {
        let screen = self.rt.presented("terminal/screen").expect("the screen").0;
        let [cw, ch] = self.rt.state.terminals.metrics.get().expect("metrics").cell;
        (screen[0] + (f32::from(col) + 0.25) * cw, screen[1] + (f32::from(row) + 0.5) * ch)
    }
}

fn ctrl_text(c: char) -> KeyEvent {
    KeyEvent { key: Key::Text(c.to_string()), mods: Mods { ctrl: true, ..Mods::default() } }
}

#[test]
fn the_drawer_opens_a_focused_shell_at_its_prompt() {
    let run = Run::open();
    let s = &run.rt.state;
    assert_eq!(run.shown(), Some(true), "beside the Chat, as the drawer");
    assert_eq!(run.ids().len(), 1, "opening the drawer with no Terminal starts one");
    assert_eq!(run.rt.presented_focus_key(), Some(BODY), "the new Terminal takes the keyboard");
    assert!(s.terminals.focused);
    assert!(run.screen().contains("fix-linux-onboarding-intro-73 git:(main)"), "{}", run.screen());
    let drawer = run.rt.presented("terminal").expect("the drawer").0;
    assert_eq!(drawer[3], HEIGHT);
    let size = s.terminals.grid_size();
    let sizes = run.fixture.terminals().sizes();
    assert_eq!(sizes.last().map(|(_, cols, rows)| (*cols, *rows)), Some((size.cols, size.rows)), "the PTY hears the fitted size");
}

#[test]
fn typed_lines_run_in_the_shell() {
    let mut run = Run::open();
    run.type_line("echo hello rune");
    assert!(run.screen().contains("\nhello rune"), "{}", run.screen());
    run.type_line("nope");
    assert!(run.screen().contains("zsh: command not found: nope"));
    let typed: String = run.fixture.terminals().inputs().into_iter().map(|(_, data)| data).collect();
    assert_eq!(typed, "echo hello rune\rnope\r");
}

#[test]
fn control_keys_reach_the_shell_and_command_keys_stay_with_the_app() {
    let mut run = Run::open();
    run.type_line("sleep 30");
    let id = run.active();
    assert!(run.rt.state.terminals.sessions[id.as_str()].info.busy, "a running program marks the tab busy");
    run.key(ctrl_text('c'));
    assert!(!run.rt.state.terminals.sessions[id.as_str()].info.busy, "^C interrupts it");
    run.key(cmd('b'));
    assert!(!*run.rt.state.sidebar_open, "⌘B still toggles the sidebar from the Terminal");
    let typed: String = run.fixture.terminals().inputs().into_iter().map(|(_, data)| data).collect();
    assert_eq!(typed, "sleep 30\r\x03");
}

#[test]
fn copy_takes_the_selection_and_paste_types_the_clipboard() {
    let mut run = Run::open();
    run.type_line("echo copied");
    let (x0, y) = run.cell_point(0, 1);
    let (x1, _) = run.cell_point(5, 1);
    run.rt.pointer_down(x0, y);
    run.rt.pointer_move(x1 + 4.0, y);
    run.rt.pointer_up(x1 + 4.0, y);
    run.frames(3);
    run.key(cmd('c'));
    assert_eq!(run.clipboard.text().as_deref().map(String::as_str), Some("copied"));
    let s = &run.rt.state;
    assert!(!s.terminals.active(s.open.as_deref()).unwrap().emulator.has_selection(), "copying clears the selection");
    run.clipboard.set_text("ls\nexit");
    run.key(cmd('v'));
    let typed: String = run.fixture.terminals().inputs().into_iter().map(|(_, data)| data).collect();
    assert!(typed.ends_with("ls\rexit"), "{typed:?}");
}

#[test]
fn a_double_press_selects_a_word() {
    let mut run = Run::open();
    run.type_line("echo alpha beta");
    let (x, y) = run.cell_point(7, 1);
    for _ in 0..2 {
        run.rt.pointer_down(x, y);
        run.rt.pointer_up(x, y);
    }
    run.frames(3);
    let s = &run.rt.state;
    assert_eq!(s.terminals.active(s.open.as_deref()).unwrap().emulator.selection_text().as_deref(), Some("beta"));
}

#[test]
fn closing_a_busy_terminal_asks_first() {
    let mut run = Run::open();
    let id = run.active();
    run.type_line("npm run dev");
    run.press(&format!("terminal/tab/{id}/close"));
    assert_eq!(run.ids(), vec![id.clone()], "the first press only arms it");
    assert!(run.rt.find(&format!("terminal/tab/{id}/end")).is_some(), "the tab offers End");
    run.press(&format!("terminal/tab/{id}/end"));
    assert!(run.ids().is_empty());
    assert_eq!(run.shown(), None, "closing the last Terminal closes its tab");
}

#[test]
fn new_terminals_add_tabs_and_command_w_closes_the_shown_one() {
    let mut run = Run::open();
    let first = run.active();
    run.press("terminal/new");
    let second = run.active();
    assert_ne!(first, second);
    assert_eq!(run.ids(), vec![first.clone(), second.clone()]);
    run.press(&format!("terminal/tab/{first}"));
    assert_eq!(run.active(), first);
    assert_eq!(run.rt.presented_focus_key(), Some(BODY));
    run.key(cmd('w'));
    assert_eq!(run.ids(), vec![second.clone()]);
    assert_eq!(run.active(), second);
    assert!(run.tab_ids().iter().any(|id| id.ends_with(&format!(":{second}"))), "the other Terminal keeps its tab");
    assert!(!run.tab_ids().iter().any(|id| id.ends_with(&format!(":{first}"))), "the closed one's tab goes");
}

#[test]
fn a_shell_that_exits_leaves_and_the_last_hides_the_drawer() {
    let mut run = Run::open();
    run.type_line("exit");
    assert!(run.ids().is_empty());
    assert_eq!(run.shown(), None);
    run.key(cmd('j'));
    assert_eq!(run.ids().len(), 1, "opening it again starts a fresh shell");
}

#[test]
fn each_chat_keeps_its_own_terminals() {
    let mut run = Run::open();
    let first = run.active();
    let first_tab = run.front_tab();
    run.rt.update(|s, _| *s.open = Some(OTHER.to_owned()));
    run.frames(3);
    assert_eq!(run.shown(), None, "another Chat shows itself, not the first Chat's Terminal");
    run.key(cmd('j'));
    let other = run.active();
    assert_ne!(other, first);
    run.rt.update(|s, _| *s.open = Some("/fixture/milagre-ade#73".to_owned()));
    run.frames(3);
    assert_eq!(run.ids(), vec![first]);
    assert!(run.tab_ids().contains(&first_tab), "its Terminal's tab stays in the strip");
}

#[test]
fn a_chat_with_no_worktree_says_why_it_cannot_open_one() {
    let mut run = Run::new(|s| *s.open = Some("nowhere".to_owned()));
    run.key(cmd('j'));
    assert_eq!(run.shown(), None);
    let toast = run.rt.state.sidebar.book.history.toast().map(|toast| format!("{toast:?}")).unwrap_or_default();
    assert!(toast.contains("Couldn't open a Terminal: This Chat has no Worktree to open a Terminal in."), "{toast}");
}

#[test]
fn the_edge_drags_the_height_within_its_bounds() {
    let mut run = Run::open();
    let (x, y) = run.rt.find("terminal/resize").expect("the edge");
    run.rt.pointer_down(x, y);
    run.rt.pointer_move(x, y - 100.0);
    run.rt.pointer_up(x, y - 100.0);
    run.frames(3);
    assert_eq!(run.rt.state.terminals.height, HEIGHT + 100.0);
    let (x, y) = run.rt.find("terminal/resize").expect("the edge");
    run.rt.pointer_down(x, y);
    run.rt.pointer_move(x, y + 1000.0);
    run.rt.pointer_up(x, y + 1000.0);
    run.frames(3);
    assert_eq!(run.rt.state.terminals.height, MIN_HEIGHT);
}

#[test]
fn a_new_size_reaches_the_pty_once_it_holds() {
    let mut run = Run::open();
    let before = run.fixture.terminals().sizes().len();
    run.rt.update(|s, _| s.terminals.height = HEIGHT + 90.0);
    run.frames(2);
    assert_eq!(run.fixture.terminals().sizes().len(), before, "the size waits 100 ms");
    run.frames(12);
    let sizes = run.fixture.terminals().sizes();
    assert_eq!(sizes.len(), before + 1);
    assert_eq!(sizes.last().map(|(_, _, rows)| *rows), Some(run.rt.state.terminals.grid_size().rows));
}

#[test]
fn an_osc8_link_asks_before_it_opens() {
    let mut run = Run::open();
    let id = run.active();
    run.fixture.terminals().print(&id, "\r\n\x1b]8;;https://milagre.cloud\x1b\\docs\x1b]8;;\x1b\\\r\n");
    run.key(KeyEvent { key: Key::Text(" ".into()), mods: Mods::default() });
    let row = run.screen().lines().position(|line| line.starts_with("docs")).expect("the link") as u16;
    let (x, y) = run.cell_point(1, row);
    run.rt.pointer_move(x, y);
    run.rt.pointer_down(x, y);
    run.rt.pointer_up(x, y);
    run.frames(3);
    assert_eq!(run.rt.state.terminals.confirm_link.as_deref(), Some("https://milagre.cloud"));
    run.press("terminal/link/open");
    assert_eq!(run.rt.take_url_requests(), vec!["https://milagre.cloud".to_owned()]);
    assert!(run.rt.state.terminals.confirm_link.is_none());
}

#[test]
fn the_shell_picker_lists_the_hosts_shells() {
    let mut run = Run::open();
    let profiles = run.rt.state.terminals.profiles.clone().expect("profiles");
    assert_eq!(profiles.shells.iter().map(|shell| shell.label.to_string()).collect::<Vec<_>>(), ["zsh", "bash", "fish"]);
    run.rt.update(|s, _| super::choose_shell(s, Some("/bin/bash".into())));
    run.frames(3);
    run.press("terminal/new");
    assert!(run.rt.state.terminals.sessions[run.active().as_str()].info.title.contains("bash"));
}

#[test]
fn keys_encode_as_xterm_does() {
    let key = |key: Key, mods: Mods| KeyEvent { key, mods };
    let none = Mods::default();
    let shell = |bytes: &[u8]| KeyRoute::Shell(bytes.to_vec());
    let normal = TermMode::empty();
    assert_eq!(route_on(&key(Key::Up, none), normal, true), shell(b"\x1b[A"));
    assert_eq!(route_on(&key(Key::Up, none), TermMode::APP_CURSOR, true), shell(b"\x1bOA"));
    assert_eq!(route_on(&key(Key::Right, Mods { shift: true, ..none }), normal, true), shell(b"\x1b[1;2C"));
    assert_eq!(route_on(&key(Key::Left, Mods { alt: true, ..none }), normal, true), shell(b"\x1bb"));
    assert_eq!(route_on(&key(Key::Delete, none), normal, true), shell(b"\x1b[3~"));
    assert_eq!(route_on(&key(Key::Function(5), none), normal, true), shell(b"\x1b[15~"));
    assert_eq!(route_on(&key(Key::Tab, Mods { shift: true, ..none }), normal, true), shell(b"\x1b[Z"));
    assert_eq!(route_on(&key(Key::Backspace, none), normal, true), shell(b"\x7f"));
    assert_eq!(route_on(&key(Key::PageUp, Mods { shift: true, ..none }), normal, true), KeyRoute::Page(1));
    assert_eq!(route_on(&key(Key::Text("c".into()), Mods { ctrl: true, ..none }), normal, true), shell(b"\x03"));
    assert_eq!(route_on(&key(Key::Command('c'), Mods { ctrl: true, ..none }), normal, true), shell(b"\x03"));
    assert_eq!(route_on(&cmd('k'), normal, true), KeyRoute::App);
    let off_mac = |c: char, shift: bool| route_on(&key(Key::Command(c), Mods { ctrl: true, shift, ..none }), normal, false);
    assert_eq!(off_mac('c', true), KeyRoute::Copy);
    assert_eq!(off_mac('v', true), KeyRoute::Paste);
    assert_eq!(off_mac('c', false), shell(b"\x03"));
    assert_eq!(control_byte('[', false), Some(0x1b));
    assert_eq!(control_byte('?', false), Some(0x7f));
    assert_eq!(paste_bytes("a\r\nb\nc", normal), "a\rb\rc");
    assert_eq!(paste_bytes("x\x1by", TermMode::BRACKETED_PASTE), "\x1b[200~xy\x1b[201~");
    assert_eq!(scroll_arrows(-2, TermMode::APP_CURSOR), "\x1bOB\x1bOB");
}

#[test]
fn the_emulator_keeps_scrollback_selection_and_links() {
    let mut emulator = Emulator::new(Size { cols: 20, rows: 4 });
    for n in 0..30 {
        emulator.feed(&format!("line {n}\r\n"));
    }
    assert_eq!(emulator.history(), 27);
    emulator.scroll(5);
    assert_eq!(emulator.display_offset(), 5);
    emulator.scroll_to_bottom();
    assert_eq!(emulator.display_offset(), 0);
    emulator.select(0, 0, Side::Left, Pick::Line);
    assert_eq!(emulator.selection_text().as_deref().map(str::trim_end), Some("line 27"));
    emulator.clear_selection();
    assert!(!emulator.has_selection());
    emulator.feed("\x1b]8;;https://a.b\x07go\x1b]8;;\x07");
    assert_eq!(emulator.link_at(0, 3).as_deref(), Some("https://a.b"));
    emulator.feed("\x1b[6n");
    assert_eq!(emulator.take_replies(), vec!["\x1b[4;3R".to_owned()], "a cursor report answers the program");
    assert!(emulator.resize(Size { cols: 10, rows: 2 }));
    assert!(!emulator.resize(Size { cols: 10, rows: 2 }));
}

#[test]
fn the_256_colour_cube_matches_xterm() {
    let rgb = |index: u8| {
        let c = xterm_256(index);
        (c.r, c.g, c.b)
    };
    assert_eq!(rgb(16), (0, 0, 0));
    assert_eq!(rgb(21), (0, 0, 255));
    assert_eq!(rgb(196), (255, 0, 0));
    assert_eq!(rgb(232), (8, 8, 8));
    assert_eq!(rgb(255), (238, 238, 238));
}

fn shell_block_key(run: &Run) -> String {
    let ix = run
        .rt
        .state
        .model
        .chat
        .items
        .iter()
        .position(|item| matches!(item, crate::workspace::model::TranscriptItem::Assistant(body) if body.contains("```sh")))
        .expect("a reply with a shell block");
    format!("chat/item/{ix}/b0/code/1")
}

#[test]
fn a_shell_block_runs_in_a_new_terminal_and_a_failure_names_its_button() {
    let mut run = Run::new(|_| {});
    let block = shell_block_key(&run);
    let button = format!("{block}/run");
    assert!(run.rt.find(&format!("{}/run", block.replace("/code/1", "/code/0"))).is_none(), "a ts block has no Run");
    let tree = format!("{:?}", run.rt.accessibility_tree());
    assert!(tree.contains("Run in Terminal"), "the sh block offers Run before Copy");
    assert!(run.rt.accessibility_action(&button, rune::accesskit::Action::Click, None), "Run takes a click");
    run.frames(3);
    assert!(run.shown().is_some(), "the new Terminal's tab comes forward");
    let typed: String = run.fixture.terminals().inputs().into_iter().map(|(_, data)| data).collect();
    assert_eq!(typed, "npm test -- --only test-onboarding\r");
    run.rt.update(|s, _| *s.open = Some("nowhere".to_owned()));
    run.frames(3);
    assert!(run.rt.accessibility_action(&button, rune::accesskit::Action::Click, None), "Run takes a click");
    run.frames(3);
    let said = "Couldn't run in Terminal: This Chat has no Worktree to open a Terminal in.";
    assert_eq!(run.rt.state.terminals.run_error.as_ref().map(|(at, error)| (at.as_str(), error.as_str())), Some((block.as_str(), said)));
    assert!(format!("{:?}", run.rt.accessibility_tree()).contains(said), "the failure names the button");
}

#[test]
fn a_read_only_chat_offers_no_run_in_terminal() {
    use crate::data::ComputerState;
    use crate::data::fixture::ATLAS;
    let mut run = Run::new(|_| {});
    let button = format!("{}/run", shell_block_key(&run));
    assert!(run.rt.find(&button).is_some());
    let on_atlas = crate::data::ScopeKey::project(ATLAS, "/fixture/atlas/milagre-ade").chat_key(1);
    run.rt.update(move |s, _| *s.open = Some(on_atlas));
    run.frames(1);
    assert!(run.rt.find(&button).is_none(), "an offline computer's Chat is its last copy, with nothing to run");
    run.rt.update(|s, _| {
        if let Some(atlas) = s.sidebar.data.computers.computers.iter_mut().find(|c| c.id.as_ref() == ATLAS) {
            atlas.state = ComputerState::Reconnecting;
        }
    });
    run.frames(1);
    assert!(run.rt.find(&button).is_some(), "a reconnecting computer's Chat still runs");
}

#[test]
fn shell_fences_run_their_trimmed_code() {
    assert_eq!(terminal_command(Some("bash"), "  npm test\r\n"), Some("npm test".to_owned()));
    assert_eq!(terminal_command(Some("ZSH title"), "ls"), Some("ls".to_owned()));
    assert_eq!(terminal_command(Some("rust"), "ls"), None);
    assert_eq!(terminal_command(None, "ls"), None);
    assert_eq!(terminal_command(Some("sh"), "   "), None);
}
