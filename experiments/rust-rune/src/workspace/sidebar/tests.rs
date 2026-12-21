use rune::clipboard::MemoryClipboard;
use rune::{App, Env, Key, KeyEvent, Mods, Runtime, Tx};

use super::list::{Entry, Grouping};
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::fixture::{DONE_CHATS, FixtureSource, LISTED_ROWS};
use crate::data::{ChatPatch, HostWrite};

pub(super) const PINNED: &str = "/fixture/milagre-ade#62";
pub(super) const SECOND_PIN: &str = "/fixture/milagre-ade#55";
pub(super) const PARENT: &str = "/fixture/milagre-ade#74";
pub(super) const CHILD: &str = "/fixture/milagre-ade#76";
pub(super) const PLAIN: &str = "/fixture/milagre-ade#73";
pub(super) const OTHER: &str = "/fixture/milagre-ade#72";
pub(super) const REMOTE: &str = "atlas-mini|/fixture/atlas/milagre#63";

/// The window with its app spec (keys, `poll`), on a fixture whose writes the test reads.
pub(super) struct Run {
    pub rt: Runtime<State>,
    pub fixture: FixtureSource,
    pub clipboard: MemoryClipboard,
}

impl Run {
    pub fn new() -> Run {
        let fixture = FixtureSource::new();
        let clipboard = rune::clipboard::memory();
        let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
        rt.use_clipboard(&clipboard);
        let source = fixture.clone();
        rt.update(move |s, _| *s = State::on_fixture(source));
        rt.frame(0.0);
        rt.frame(1.0 / 60.0);
        Run { rt, fixture, clipboard }
    }

    pub fn frame(&mut self) {
        self.rt.frame(1.0 / 60.0);
    }

    pub fn settle(&mut self) {
        for _ in 0..30 {
            self.frame();
        }
    }

    pub fn wait(&mut self, seconds: f64) {
        self.rt.frame(seconds);
        self.frame();
    }

    pub fn shown(&self, key: &str) -> bool {
        self.rt.presented(key).is_some()
    }

    pub fn shown_text(&self, copy: &str) -> bool {
        self.rt.a11y_json().contains(copy)
    }

    pub fn at(&self, key: &str) -> (f32, f32) {
        self.rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"))
    }

    pub fn press(&mut self, key: &str) {
        let (x, y) = self.at(key);
        self.rt.pointer_move(x, y);
        self.rt.pointer_down(x, y);
        self.rt.pointer_up(x, y);
        self.settle();
    }

    pub fn hover(&mut self, key: &str) {
        let (x, y) = self.at(key);
        self.rt.pointer_move(x, y);
        self.settle();
    }

    pub fn open_menu(&mut self, row: &str) {
        let (x, y) = self.at(row);
        self.rt.secondary_down(x, y);
        self.rt.secondary_up(x, y);
        self.settle();
    }

    pub fn key(&mut self, key: KeyEvent) {
        self.rt.key(key);
        self.settle();
    }

    pub fn read<T>(&mut self, f: impl FnOnce(&State) -> T) -> T {
        let mut out = None;
        self.rt.update(|s, _| out = Some(f(s)));
        out.expect("update ran")
    }

    pub fn act(&mut self, f: impl FnOnce(&mut State, &mut Tx)) {
        self.rt.update(f);
        self.settle();
    }

    pub fn writes(&self) -> Vec<HostWrite> {
        self.fixture.writes()
    }

    /// Groups the list by Project with every group folded but `key`'s, so its rows are all drawn.
    pub fn grouped_around(&mut self, key: &str) {
        self.act(|s, _| s.sidebar_set_grouping(super::list::Grouping::Project));
        let (groups, home) = self.read(|s| {
            let mut groups = Vec::new();
            let mut home = None;
            for entry in &s.sidebar.lists.entries {
                match entry {
                    super::list::Entry::Group(group) => groups.push(group.id.clone()),
                    super::list::Entry::Chat { row, .. } if row.key == key => home = groups.last().cloned(),
                    _ => {}
                }
            }
            (groups, home)
        });
        for id in groups.into_iter().filter(|id| Some(id) != home.as_ref()) {
            self.act(move |s, _| s.sidebar_toggle_group(&id));
        }
    }

    /// Moves Chat `key` out of its Worktree into its Project's own checkout. A Subchat there nests under its parent
    /// instead of riding in the Worktree's folded row.
    pub fn apart(&mut self, key: &str) {
        self.act(|s, _| {
            let data = &mut s.sidebar.data;
            let chat = data
                .scopes
                .iter_mut()
                .flat_map(|scope| {
                    let scope_key = scope.project.scope();
                    std::sync::Arc::make_mut(&mut scope.state).sessions.values_mut().filter(move |chat| scope_key.chat_key(chat.id) == key)
                })
                .next()
                .expect("a listed Chat");
            chat.worktree_id = u64::MAX;
            s.sidebar.refresh();
        });
    }

    pub fn keys(&mut self) -> Vec<String> {
        self.read(|s| s.sidebar.lists.entries.iter().map(Entry::key).collect())
    }
}

pub(super) fn cmd(c: char, shift: bool) -> KeyEvent {
    KeyEvent { key: Key::Command(c), mods: Mods { cmd: true, shift, ..Mods::default() } }
}

pub(super) fn plain(key: Key) -> KeyEvent {
    KeyEvent { key, mods: Mods::default() }
}

#[test]
fn the_list_holds_every_listed_chat_with_pins_first() {
    let mut run = Run::new();
    let keys = run.keys();
    let riding: Vec<String> =
        run.read(|s| s.sidebar.lists.entries.iter().filter_map(Entry::row).flat_map(|row| row.tab_chats.clone()).collect());
    assert_eq!(riding.len(), 5, "two Worktrees fold their other Chats into one row each");
    assert!(riding.iter().all(|key| !keys.contains(key)), "a Chat riding in its Worktree's row has none of its own");
    assert_eq!(keys.len(), LISTED_ROWS - 3, "the three of them the list showed on their own leave it");
    assert_eq!(&keys[..2], [PINNED, SECOND_PIN]);
    assert!(run.read(|s| s.sidebar.lists.done.len()) == DONE_CHATS);
    assert!(run.shown(PINNED));
    assert!(run.shown("sidebar/footer"));
    assert!(run.shown("sidebar/done"));
}

#[test]
fn an_open_family_nests_its_subchats_and_folds_from_its_toggle() {
    let mut run = Run::new();
    run.apart(CHILD);
    run.grouped_around(PARENT);
    let depth = |run: &mut Run, key: &str| {
        run.read(|s| {
            s.sidebar.lists.entries.iter().find_map(|entry| match entry {
                Entry::Chat { row, depth, .. } if row.key == key => Some(*depth),
                _ => None,
            })
        })
    };
    assert_eq!(depth(&mut run, CHILD), Some(1));
    run.press(&format!("sidebar/family/{PARENT}"));
    assert_eq!(depth(&mut run, CHILD), None);
    assert!(run.writes().contains(&HostWrite::SetFamilyOpen { chat: PARENT.into(), open: false }));
    run.press(&format!("sidebar/family/{PARENT}"));
    assert_eq!(depth(&mut run, CHILD), Some(1));
}

#[test]
fn list_folds_every_family_and_its_root_stands_in_for_an_open_subchat() {
    let mut run = Run::new();
    run.apart(CHILD);
    run.act(|s, _| *s.open = Some(CHILD.into()));
    assert!(!run.keys().contains(&CHILD.to_string()));
    assert_eq!(run.read(|s| s.sidebar_stand_in()).as_deref(), Some(PARENT));
    run.act(|s, _| s.sidebar_set_grouping(super::list::Grouping::Project));
    assert!(run.keys().contains(&CHILD.to_string()));
    assert_eq!(run.read(|s| s.sidebar_stand_in()), None);
}

#[test]
fn the_done_button_on_a_row_marks_it_done() {
    let mut run = Run::new();
    let button = format!("sidebar/done/{PLAIN}");
    assert!(run.shown(&button));
    run.press(&button);
    assert!(run.read(|s| s.sidebar.row(PLAIN).is_some_and(super::list::Row::done)));
    assert!(!run.keys().contains(&PLAIN.to_string()));
}

#[test]
fn the_age_shows_only_with_last_activity() {
    let mut run = Run::new();
    assert!(!run.shown("sidebar/ago"));
    run.act(|s, _| s.sidebar_set_field(crate::logic::lists::chat_row::ChatRowField::LastActivity, true));
    run.settle();
    assert!(run.shown("sidebar/ago"));
}

#[test]
fn grouping_by_project_adds_headings_that_fold() {
    let mut run = Run::new();
    run.act(|s, _| s.sidebar_set_grouping(Grouping::Project));
    let keys = run.keys();
    let heading = keys.iter().find(|key| key.starts_with("sidebar/group/project:")).expect("a heading").clone();
    let before = keys.len();
    assert!(run.shown(&heading));
    run.press(&heading);
    let after = run.keys().len();
    assert!(after < before, "{after} rows after folding, {before} before");
    assert!(run.keys().contains(&heading));
}

#[test]
fn a_hidden_computer_leaves_the_list() {
    let mut run = Run::new();
    assert!(run.keys().iter().any(|key| key == REMOTE));
    run.act(|s, _| s.sidebar_set_computer_hidden("atlas-mini", true));
    assert!(!run.keys().iter().any(|key| key.starts_with("atlas-mini|")));
    assert!(run.writes().contains(&HostWrite::SetComputerHidden { computer: "atlas-mini".into(), hidden: true }));
}

#[test]
fn filters_projects_shows_a_hidden_project_again() {
    let mut run = Run::new();
    let scratch = |run: &mut Run| run.keys().iter().any(|key| key.starts_with("/fixture/scratch#"));
    assert!(!scratch(&mut run));
    assert!(run.read(|s| s.sidebar_filtered()));
    run.press("sidebar/filters");
    assert!(run.shown("filters/projects"));
    assert!(run.shown("filters/show"));
    run.hover("filters/projects");
    let at = run.read(|s| s.sidebar.data.scopes.iter().position(|scope| scope.project.hidden)).expect("a hidden Project");
    run.press(&format!("filters/project-{at}"));
    assert!(scratch(&mut run));
    assert!(run.writes().iter().any(|write| matches!(write, HostWrite::SetProjectHidden { hidden: false, .. })));
}

#[test]
fn the_filters_glyph_is_ink_while_filters_hides_something() {
    let mut run = Run::new();
    let glyph = |run: &Run| {
        let elements = run.rt.elements();
        let button = elements.iter().position(|e| e.key.as_deref() == Some("sidebar/filters")).expect("Filters is drawn");
        let child = elements.iter().find(|e| e.parent == Some(button)).expect("Filters has a glyph");
        child.text_color.unwrap_or(child.fill)
    };
    let t = run.read(|s| s.look(true).t);
    assert!(run.read(|s| s.sidebar_filtered()), "the fixture hides a Project");
    assert_eq!(glyph(&run), t.ink, "text-ink while filtering");
    run.act(|s, _| {
        let hidden: Vec<usize> = (0..s.sidebar.data.scopes.len()).filter(|&i| s.sidebar.data.scopes[i].project.hidden).collect();
        for scope in hidden {
            s.sidebar_set_project_hidden(scope, false);
        }
    });
    assert!(!run.read(|s| s.sidebar_filtered()));
    assert_eq!(glyph(&run), t.ink3, "ink-3 at rest");
}

#[test]
fn filters_show_turns_a_row_fact_on() {
    let mut run = Run::new();
    run.press("sidebar/filters");
    run.hover("filters/show");
    run.press("filters/show-diff");
    assert!(run.read(|s| s.sidebar.show.diff));
    assert_eq!(run.writes().last(), Some(&HostWrite::SetRowField { field: "diff", shown: true }));
}

#[test]
fn the_filters_label_counts_what_it_hides() {
    assert_eq!(super::filters::filters_label(0, 0), "Filters");
    assert_eq!(super::filters::filters_label(1, 2), "Filters (1 computer hidden, 2 Projects hidden)");
}

#[test]
fn the_done_section_opens_with_its_count() {
    let mut run = Run::new();
    assert!(!run.shown("sidebar/done-list"));
    run.press("sidebar/done");
    assert!(run.shown("sidebar/done-list"));
    let label = run.read(|s| s.sidebar.lists.done.len());
    assert_eq!(label, DONE_CHATS);
    run.press("sidebar/done");
    assert!(!run.shown("sidebar/done-list"));
}

#[test]
fn a_done_row_counts_down_names_its_computer_and_reopens() {
    let mut run = Run::new();
    run.press("sidebar/done");
    let done = run.read(|s| s.sidebar.lists.done[0].key.clone());
    let height = run.rt.presented(&done).expect("the row is drawn").0[3];
    assert_eq!(height, super::done::DONE_ROW_COMPUTER, "two computers put the computer under the title");
    assert!(run.shown("sidebar/countdown"));
    run.hover(&done);
    run.press(&format!("sidebar/reopen/{done}"));
    assert!(matches!(run.writes().last(), Some(HostWrite::PatchChat { chat, patch: ChatPatch::DoneAt(None) }) if *chat == done));
    assert!(!run.read(|s| s.sidebar.lists.done.iter().any(|row| row.key == done)));
    assert!(run.keys().contains(&done));
}

#[test]
fn a_done_rows_menu_has_no_rename() {
    let mut run = Run::new();
    run.press("sidebar/done");
    let done = run.read(|s| s.sidebar.lists.done[0].key.clone());
    run.open_menu(&done);
    assert!(run.shown("menu/reopen"));
    assert!(run.shown("menu/delete"));
    assert!(!run.shown("menu/rename"));
}

#[test]
fn a_notice_goes_after_three_seconds() {
    let mut run = Run::new();
    run.rt.update(|s, _| s.sidebar_reload(PLAIN));
    run.frame();
    let toast = run.rt.presented("sidebar/toast").expect("the toast is drawn").0;
    assert!(toast[0] >= run.read(crate::workspace::main_left), "the toast sits over the Chat, not the sidebar: {toast:?}");
    run.wait(2.5);
    assert!(run.shown("sidebar/toast"));
    run.wait(1.0);
    assert!(!run.shown("sidebar/toast"));
}

#[test]
fn done_shows_a_toast_and_command_z_takes_it_back() {
    let mut run = Run::new();
    run.act(|s, _| s.sidebar_done(PLAIN));
    assert!(!run.keys().contains(&PLAIN.to_owned()));
    assert!(run.shown("sidebar/toast"));
    assert!(run.shown("sidebar/toast-undo"));
    run.key(cmd('z', false));
    assert!(run.keys().contains(&PLAIN.to_owned()));
    assert!(run.shown("sidebar/toast-redo"));
    run.key(cmd('z', true));
    assert!(!run.keys().contains(&PLAIN.to_owned()));
}

#[test]
fn the_toast_undo_button_takes_the_step_back() {
    let mut run = Run::new();
    run.act(|s, _| s.sidebar_pin(PLAIN));
    assert!(run.read(|s| s.sidebar.pin_of(PLAIN).is_some()));
    run.press("sidebar/toast-undo");
    assert!(run.read(|s| s.sidebar.pin_of(PLAIN).is_none()));
}

#[test]
fn the_toast_goes_after_six_seconds() {
    let mut run = Run::new();
    run.act(|s, _| s.sidebar_done(PLAIN));
    assert!(run.shown("sidebar/toast"));
    run.wait(3.0);
    assert!(run.shown("sidebar/toast"));
    run.wait(3.5);
    assert!(!run.shown("sidebar/toast"));
}

#[test]
fn command_z_in_a_text_field_is_the_fields() {
    let mut run = Run::new();
    run.act(|s, _| s.sidebar_done(PLAIN));
    run.press("composer/input");
    run.key(cmd('z', false));
    assert!(!run.keys().contains(&PLAIN.to_owned()));
}

#[test]
fn the_sidebar_names_itself_and_its_rows() {
    let run = Run::new();
    let tree = run.rt.accessibility_json().to_string();
    for label in ["Sidebar", "Chats", "New Chat or Project", "Filters", "Plan usage", "Release train v0.233", "Done, 20"] {
        assert!(tree.contains(label), "{label} is not in the accessibility tree");
    }
}

#[test]
fn ages_and_done_countdowns_count_on_every_thirty_seconds_while_they_show() {
    let mut run = Run::new();
    assert!(!run.read(|s| s.timers.pending("sidebar/now")), "no age and no Done list: nothing counts");
    run.press("sidebar/done");
    let before = run.read(|s| (s.sidebar.now, s.sidebar.generation));
    run.wait(super::state::NOW_EVERY - 1.0);
    assert_eq!(run.read(|s| s.sidebar.now), before.0);
    run.wait(1.1);
    let after = run.read(|s| (s.sidebar.now, s.sidebar.generation));
    assert!(after.0 - before.0 >= 30_000, "the countdowns read a clock 30 seconds on");
    assert!(after.1 > before.1, "the rows are drawn again");
    run.press("sidebar/done");
    run.wait(super::state::NOW_EVERY + 0.1);
    assert!(!run.read(|s| s.timers.pending("sidebar/now")), "closing the Done list stops the count");
}

#[test]
fn filters_submenus_and_row_menus_answer_assistive_actions() {
    use rune::accesskit::Action;
    let mut run = Run::new();
    assert!(run.rt.accessibility_action(PINNED, Action::ShowContextMenu, None), "a row offers its menu");
    run.settle();
    assert!(run.read(|s| s.sidebar.menu.is_some()), "the row's menu opens");
    run.key(plain(Key::Escape));
    run.press("sidebar/filters");
    for (id, action) in [("projects", Action::Click), ("show", Action::Expand), ("projects", Action::Expand)] {
        let key = format!("filters/{id}");
        assert!(run.rt.accessibility_action(&key, action, None), "{key} takes {action:?}");
        run.settle();
        assert_eq!(run.read(|s| s.sidebar.filters), Some(Some(id)), "{action:?} on {key} opens it");
        assert!(run.shown(&format!("{key}-sub-menu")) || run.shown(&format!("{key}-sub")), "{key}'s submenu is drawn");
    }
}

#[test]
fn an_idle_window_wakes_only_for_its_spinners_steps_and_its_clocks() {
    let mut run = Run::new();
    for _ in 0..3 {
        run.settle();
    }
    let start = 91.0 / 60.0;
    let mut clock = start;
    let mut wakes = 0;
    while clock - start < 5.0 {
        let Some(due) = run.rt.wake_deadline() else { break };
        let next = due.max(clock + 1.0 / 120.0);
        run.rt.frame(next - clock);
        clock = next;
        wakes += 1;
    }
    let most = 5.0 * (f64::from(crate::ui::SPIN_FPS) + 1.0) + 4.0;
    assert!(f64::from(wakes) <= most, "{wakes} wakes in 5 s of idle, more than a spinner's steps and a clock's ticks ({most})");
}

#[test]
fn the_first_row_sits_below_the_card_edge_when_angelo_is_off() {
    let mut run = Run::new();
    run.rt.update(|s, _| s.angelo.snapshot.enabled = false);
    run.frame();
    run.frame();
    let list = run.rt.presented(super::LIST_SCROLL).expect("the list").0;
    let first = run.rt.presented(&format!("sidebar/item/{PINNED}")).or_else(|| run.rt.presented("sidebar/rows")).expect("the rows").0;
    assert!(first[1] >= list[1] + super::LIST_TOP_INSET - 0.5, "{first:?} under {list:?}");
}

#[test]
fn a_fact_that_does_not_fit_the_second_line_is_out_of_it_whole() {
    let mut run = Run::new();
    run.act(|s, _| super::scenes::long_lines(s));
    let line = run.rt.presented("sidebar/fact-line").expect("a second line").0;
    for key in ["sidebar/diff", "sidebar/linear"] {
        let Some(rect) = run.rt.presented(key).map(|found| found.0) else { continue };
        let inside =
            rect[1] >= line[1] - 0.5 && rect[1] + rect[3] <= line[1] + line[3] + 0.5 && rect[0] + rect[2] <= line[0] + line[2] + 0.5;
        let outside = rect[1] >= line[1] + line[3] - 0.5;
        assert!(inside || outside, "{key} is cut by the line instead of showing whole or not at all");
    }
}
