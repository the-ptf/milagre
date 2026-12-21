//! The fixture backend: three computers (this Mac, an offline one and an online one), their Projects and Chats
//! homes, and in them Chats in every state the lists show: running, waiting on an approval, asking, unread, failed,
//! background work, pinned, Done, archived, Subchat families (one opened, one folded), a Routine's Run Chats (one
//! hidden and idle, one hidden but waiting, one kept), PRs in every state, and plan usage (Settings › Usage's
//! accounts, whose defaults fill the sidebar's meters). [`FixtureSource`] serves it through [`DataSource`] the way the daemons would.
//!
//! The Chats named in [`FixtureData::build`] are the screen the sidebar is judged on; the rest come from small
//! tables and a fixed LCG, so every run and test sees the same lists. The All Chats list (pinned rows, then every
//! listed top-level Chat and the opened family's Subchats) holds exactly [`LISTED_ROWS`] rows.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use anyhow::anyhow;

use super::color::{Rgba, hex};
use super::review::fixture::ReviewFixture;
use super::review::pr::{PullRequestDetail, RepoLabel};
use super::review::repo::{GeneratedText, GitChanges};
use super::review::{DiffQuery, PrFileRef};
use super::source::ready;
use super::*;
use crate::logic::diff::git::{DiffFileResult, DiffFilesResult, GitHistory};

/// Rows in the sidebar's All Chats list, pinned ones included, with the fixture's opened families.
pub const LISTED_ROWS: usize = 500;
/// Chats in the Done list: every Done Chat, the two marked minutes ago included.
pub const DONE_CHATS: usize = 2 + DONE_TABLE.len();

/// The Done list after the two Chats marked minutes ago: (scope, title, created and marked Done, minutes ago, how long
/// it ran in seconds, provider), most recently marked first. Across this Mac, the offline atlas and harbor.
const DONE_TABLE: [(usize, &str, i64, i64, i64, Provider); 18] = [
    (HOME, "Mac Disk Cleanup", 95, 41, 1_220, Provider::Claude),
    (MILAGRE, "Reproduce Windows NSIS Daemon crash on first launch", 420, 55, 5_404, Provider::Codex),
    (ADE, "GPUI Settings package (Antigravity)", 240, 77, 3_730, Provider::Antigravity),
    (HOME, "Find 1Password recovery codes", 180, 130, 953, Provider::Claude),
    (FIELDNOTES, "HealthKit workout export drops heart rate", 600, 290, 2_412, Provider::Claude),
    (ORBIT, "Fleet report plan options", 700, 380, 618, Provider::Claude),
    (SITE, "Landing Dawn hero polish", 900, 515, 1_847, Provider::Claude),
    (ADE, "Relay Durable Object duration probe", 1_100, 640, 3_011, Provider::Codex),
    (ADE_COPY, "Subchat bookmark escalation", 1_300, 790, 4_929, Provider::Claude),
    (HARBOR_HOME, "Rotate the Cloudflare token", 1_500, 960, 301, Provider::Claude),
    (FIELDNOTES, "Expo SDK 58 upgrade check", 1_800, 1_210, 7_225, Provider::Claude),
    (NOTES, "Weekly planning notes", 2_000, 1_480, 412, Provider::Antigravity),
    (ADE, "Sidebar filters per device", 2_600, 1_890, 2_655, Provider::Claude),
    (MILAGRE, "Windows installer signing", 3_000, 2_300, 1_533, Provider::Kiro),
    (SITE, "Docs pages from the CLI help", 3_500, 2_760, 3_390, Provider::Claude),
    (ORBIT, "Tailscale tailnet dial from the phone", 4_200, 3_350, 2_046, Provider::Codex),
    (HOME, "Plan the Lisbon trip", 5_000, 4_100, 845, Provider::Claude),
    (ADE, "Archive progress row overlay", 6_000, 5_300, 1_204, Provider::Claude),
];
/// The files `@` offers in every fixture Project.
pub const FILES: [&str; 14] = [
    "src/app.rs",
    "src/workspace/chat/composer/mod.rs",
    "src/workspace/chat/transcript.rs",
    "apps/desktop/app/src/components/PromptComposer.tsx",
    "apps/desktop/app/src/components/PromptEditor.tsx",
    "apps/desktop/app/src/lib/editor-model.ts",
    "packages/shared/src/prompt-parts.mjs",
    "packages/shared/src/prompt-mentions.mjs",
    "assets/hugeicons/magic-wand-01.svg",
    "docs/agents/ui.md",
    "DESIGN.md",
    "README.md",
    "Cargo.toml",
    "scripts/release.sh",
];
/// The fixture's clock: 2026-11-11T10:00:00Z.
pub const NOW: Millis = 1_794_391_200_000;
const MINUTE: Millis = 60_000;
const EPOCH: &str = "3f0c9a52-6d1e-4b7a-9e2f-1c8d5a7b4e60";

pub const THIS_MAC: &str = "Mac Studio";
/// A paired computer that is offline: its states come from the last copy (`computers:recall`), its runs are unknown.
pub const ATLAS: &str = "atlas-mini";
/// A paired computer that is online.
pub const HARBOR: &str = "harbor-studio";

/// One Project (or Chats home) of the fixture: its computer, name, tile, origin and whether it is hidden.
struct ProjectSpec {
    computer: &'static str,
    path: &'static str,
    name: &'static str,
    tile: Option<Rgba>,
    origin: Option<&'static str>,
    hidden: bool,
    git: bool,
    kind: ProjectKind,
}

const fn project(
    computer: &'static str,
    path: &'static str,
    name: &'static str,
    tile: Option<Rgba>,
    origin: Option<&'static str>,
) -> ProjectSpec {
    ProjectSpec { computer, path, name, tile, origin, hidden: false, git: true, kind: ProjectKind::Project }
}

/// A computer's Chats home: the internal repository its Chats without a Project run in.
const fn home(computer: &'static str, path: &'static str) -> ProjectSpec {
    ProjectSpec { computer, path, name: "Chats", tile: None, origin: None, hidden: false, git: true, kind: ProjectKind::ChatsHome }
}

/// Every scope, each computer's in its recent order with its Chats home last.
const PROJECTS: [ProjectSpec; 10] = [
    project(LOCAL, "/fixture/milagre-ade", "milagre-ade", None, Some("github.com/the-ptf/milagre-ade")),
    project(LOCAL, "/fixture/fieldnotes", "fieldnotes", Some(hex("#1f9d6b")), Some("github.com/alex/fieldnotes")),
    project(LOCAL, "/fixture/site", "site", None, Some("github.com/the-ptf/site")),
    ProjectSpec { hidden: true, ..project(LOCAL, "/fixture/scratch", "scratch", None, None) },
    home(LOCAL, "/fixture/chats"),
    project(ATLAS, "/fixture/atlas/milagre", "milagre", Some(hex("#2b4fd6")), Some("github.com/the-ptf/milagre")),
    project(ATLAS, "/fixture/atlas/milagre-ade", "milagre-ade", None, Some("github.com/the-ptf/milagre-ade")),
    project(HARBOR, "/fixture/harbor/orbit", "orbit", Some(hex("#5b46d6")), Some("github.com/acme/orbit")),
    home(HARBOR, "/fixture/harbor/chats"),
    // A plain folder on harbor, outside Git.
    ProjectSpec { git: false, ..project(HARBOR, "/fixture/harbor/notes", "notes", None, None) },
];
const ADE: usize = 0;
const FIELDNOTES: usize = 1;
const SITE: usize = 2;
const SCRATCH: usize = 3;
const HOME: usize = 4;
const MILAGRE: usize = 5;
const ADE_COPY: usize = 6;
const ORBIT: usize = 7;
const HARBOR_HOME: usize = 8;
const NOTES: usize = 9;
/// The scopes filler Chats go to (not the hidden one).
const FILLER_SCOPES: [usize; 9] = [ADE, FIELDNOTES, SITE, HOME, MILAGRE, ADE_COPY, ORBIT, HARBOR_HOME, NOTES];

/// The Chat the window opens on, whose transcript is [`super::transcript_fixture`]'s.
const SHOWN: &str = "Fix Linux onboarding intro hang";

/// What a Chat's live turn waits on, if it has one.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Live {
    #[default]
    Idle,
    Working,
    /// An approval for this command.
    Approval(&'static str),
    /// A question.
    Question(&'static str),
}

/// One Chat to build. Times are minutes before [`NOW`].
#[derive(Clone, Debug)]
struct Spec {
    scope: usize,
    title: String,
    created: i64,
    count: usize,
    live: Live,
    unread: bool,
    outcome: Option<Outcome>,
    pin: Option<f64>,
    done: Option<i64>,
    archived: bool,
    /// The spec this one is a Subchat of.
    parent: Option<usize>,
    /// `Some(hidden)` for a Chat a Routine's Run made.
    routine: Option<Option<bool>>,
    prs: Vec<u32>,
    provider: Provider,
    /// Background subagents still at work.
    background: usize,
    /// Background commands still running.
    commands: Vec<&'static str>,
    /// How long it ran, first message to last, in seconds (else up to half an hour, from its age).
    ran: Option<i64>,
}

impl Default for Spec {
    fn default() -> Self {
        Spec {
            scope: ADE,
            title: String::new(),
            created: 0,
            count: 12,
            live: Live::Idle,
            unread: false,
            outcome: Some(Outcome::Completed),
            pin: None,
            done: None,
            archived: false,
            parent: None,
            routine: None,
            prs: Vec::new(),
            provider: Provider::Claude,
            background: 0,
            commands: Vec::new(),
            ran: None,
        }
    }
}

/// One scope of the fixture: its Project, its state and its PRs.
#[derive(Clone, Debug)]
pub struct FixtureScope {
    pub project: Project,
    pub state: ScopeState,
    pub pull_requests: PullRequestSnapshot,
}

impl FixtureScope {
    pub fn scope(&self) -> ScopeKey {
        self.project.scope()
    }
}

/// Everything the fixture knows, built once.
pub struct FixtureData {
    pub computers: ComputersSnapshot,
    pub scopes: Vec<FixtureScope>,
    /// `chat:runs` of each computer that answers (an offline one does not).
    pub runs: BTreeMap<Arc<str>, ChatRuns>,
    /// The Subchat families this Mac opened, by the parent's Chat key (the desktop keeps them in
    /// `milagre.subchatsOpen`); every other family starts folded.
    pub open_families: Vec<String>,
    /// The Chat the window shows (the Chat column's fixture), by key.
    pub open_chat: String,
    /// The scope `project:current` answers with.
    pub current: usize,
}

impl Default for FixtureData {
    fn default() -> Self {
        Self::new()
    }
}

/// The deterministic draws filler Chats are made from (the spike's first fixture's generator).
struct Lcg(u32);

impl Lcg {
    fn next(&mut self) -> usize {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (self.0 >> 8) as usize
    }
}

impl FixtureData {
    pub fn new() -> Self {
        let mut specs = Self::build();
        let open = specs.iter().position(|spec| spec.title == "Migrate desktop to Rust PoC").expect("the opened family's parent");
        let shown = |specs: &[Spec]| specs.iter().filter(|spec| shown_in_list(specs, spec, open)).count();
        // Filler: plain listed Chats, older than every named one, until the list holds LISTED_ROWS rows.
        const TOPICS: [&str; 12] = [
            "Relay Durable Object backoff",
            "Sidebar undo toast on iPad",
            "Workout export to HealthKit",
            "Landing page Lighthouse budget",
            "Live Activity for rest timer",
            "Forced-close receipts",
            "Settings search index",
            "Chat switch panel flash",
            "Storage cleanup worktrees",
            "Browser upload tool",
            "Routines visual pass",
            "Perf harness soak",
        ];
        let mut lcg = Lcg(0x9e37_79b9);
        let mut n = shown(&specs);
        while n < LISTED_ROWS {
            let scope = FILLER_SCOPES[lcg.next() % FILLER_SCOPES.len()];
            let topic = TOPICS[lcg.next() % TOPICS.len()];
            let (live, unread, outcome) = match lcg.next() % 12 {
                0 => (Live::Working, false, None),
                1 => (Live::Approval("cargo test --workspace"), false, None),
                2 => (Live::Question("Keep the old behaviour behind a setting?"), false, None),
                3 => (Live::Idle, false, Some(Outcome::Failed)),
                4 | 5 => (Live::Idle, true, Some(Outcome::Completed)),
                _ => (Live::Idle, false, Some(Outcome::Completed)),
            };
            // A third have PRs: one mostly, two or three on every fourth of those (the row then says "+2", "+3").
            let prs = if lcg.next().is_multiple_of(3) {
                let first = 900 + (lcg.next() % 200) as u32;
                let count = match n % 8 {
                    0 | 4 => 2,
                    2 => 3,
                    _ => 1,
                };
                (0..count).map(|k| first + k * 7).collect()
            } else {
                Vec::new()
            };
            let provider = match n % 13 {
                0 | 5 => Provider::Codex,
                7 => Provider::Antigravity,
                11 => Provider::Kiro,
                3 => Provider::Grok,
                9 => Provider::OpenCode,
                12 => Provider::Pi,
                _ => Provider::Claude,
            };
            specs.push(Spec {
                scope,
                title: format!("{topic} {n}"),
                created: 600 + n as i64 * 23,
                count: 2 + n % 37,
                live,
                unread,
                outcome,
                prs,
                provider,
                ..Spec::default()
            });
            n += 1;
        }
        debug_assert_eq!(shown(&specs), LISTED_ROWS);
        Self::assemble(&specs, open)
    }

    /// The named Chats. Times are minutes ago; a Subchat is newer than its parent.
    fn build() -> Vec<Spec> {
        let mut specs: Vec<Spec> = Vec::new();
        let mut push = |spec: Spec| {
            specs.push(spec);
            specs.len() - 1
        };
        let named = |scope: usize, title: &str, created: i64| Spec { scope, title: title.to_owned(), created, ..Spec::default() };

        // Pinned: in the Pinned section above All Chats, in their pin order.
        push(Spec {
            pin: Some(0.0),
            prs: vec![1022],
            live: Live::Approval("git push origin release/v0.233"),
            outcome: None,
            ..named(ADE, "Release train v0.233", 2_000)
        });
        push(Spec { pin: Some(1.0), background: 2, ..named(ADE, "Relay Durable Object backoff", 3_000) });

        // The first screen of All Chats.
        let migrate = push(Spec { live: Live::Working, outcome: None, ..named(ADE, "Migrate desktop to Rust PoC", 6) });
        let port = push(Spec { parent: Some(migrate), live: Live::Working, outcome: None, ..named(ADE, "Port the sidebar to GPUI", 5) });
        push(Spec {
            parent: Some(migrate),
            live: Live::Question("Re-export the logic types or convert at the edge?"),
            outcome: None,
            ..named(ADE, "Align the data layer with the app", 4)
        });
        push(Spec { parent: Some(port), unread: true, ..named(ADE, "Sidebar snapshot check", 3) });
        push(Spec {
            live: Live::Approval(super::transcript_fixture::LIVE_COMMAND),
            outcome: None,
            count: super::transcript_fixture::len(),
            prs: vec![1020, 1019],
            ..named(ADE, "Fix Linux onboarding intro hang", 8)
        });
        push(Spec { unread: true, ..named(MILAGRE, "Fix Windows port listener cleanup", 12) });
        push(Spec {
            live: Live::Working,
            outcome: None,
            prs: vec![1015, 1014, 1016, 1020],
            ..named(ADE, "Codebase analysis and fixes", 15)
        });
        push(Spec { outcome: Some(Outcome::Failed), ..named(ADE, "Rust terminal owner migration", 18) });
        push(Spec { live: Live::Question("Which plan should the fleet report use?"), outcome: None, ..named(ORBIT, "Orbit ops", 20) });
        // Working on another computer.
        push(Spec { live: Live::Working, outcome: None, prs: vec![557, 561, 562], ..named(ORBIT, "Tailscale routes for phone", 22) });
        push(Spec { unread: true, ..named(HARBOR_HOME, "Orbit dashboard", 25) });
        // Marked Done minutes ago: at the top of the Done list (one in a Chats home, without a Project).
        push(Spec { done: Some(12), ran: Some(842), prs: vec![1011], ..named(SITE, "Ship the Lighthouse budget", 26) });
        let issues = push(named(ADE, "Identify issues to close", 27));
        push(Spec { parent: Some(issues), ..named(ADE, "Close stale Linear issues", 26) });
        push(Spec {
            parent: Some(issues),
            live: Live::Question("Close the 14 issues older than a year?"),
            outcome: None,
            ..named(ADE, "Triage GitHub issues", 25)
        });
        push(Spec { done: Some(18), ran: Some(62), ..named(HOME, "What's a good name for a CLI?", 28) });
        // On atlas, offline: the rows are greyscale and dimmed, PRs and failure included.
        push(Spec { outcome: Some(Outcome::Failed), prs: vec![1001, 1002], ..named(MILAGRE, "Windows daemon autostart", 29) });
        push(Spec { unread: true, prs: vec![998], ..named(ADE_COPY, "Port the terminal owner to Windows", 35) });
        // A Routine's Run: hidden, but listed while it waits on an approval.
        push(Spec {
            routine: Some(Some(true)),
            live: Live::Approval("npm outdated --json"),
            outcome: None,
            ..named(FIELDNOTES, "Nightly dependency check", 45)
        });
        // The Run before it: hidden and idle, so never listed.
        push(Spec { routine: Some(Some(true)), ..named(FIELDNOTES, "Nightly dependency check", 1_485) });
        // A Run Chat the user kept (pinned once, so the host stopped hiding it).
        push(Spec { routine: Some(Some(false)), prs: vec![1013], ..named(ADE, "Babysit PR #1013", 50) });
        push(Spec { commands: vec!["npm run dev"], ..named(FIELDNOTES, "Live Activity for rest timer", 60) });
        push(Spec { unread: true, provider: Provider::Codex, prs: vec![1010, 1004], ..named(SITE, "Landing page Lighthouse budget", 75) });
        push(Spec { provider: Provider::Kiro, prs: vec![1005], ..named(ADE_COPY, "Chat switch panel flash", 90) });
        push(Spec { provider: Provider::Antigravity, ..named(NOTES, "Meeting notes cleanup", 110) });

        // Done: most recently marked first in the Done list (after the two above).
        for (scope, title, created, done, ran, provider) in DONE_TABLE {
            push(Spec { done: Some(done), ran: Some(ran), provider, ..named(scope, title, created) });
        }
        // Archived, and never listed.
        for (i, scope) in FILLER_SCOPES.iter().take(5).enumerate() {
            push(Spec { archived: true, ..named(*scope, &format!("Archived experiment {i}"), 20_000 + i as i64) });
        }
        // Chats in the hidden Project: not in the all-Projects sidebar.
        for i in 0..3 {
            push(named(SCRATCH, &format!("Scratch idea {i}"), 400 + i as i64));
        }
        // A Worktree's empty starter Chat in every scope: no message, never listed.
        for scope in 0..PROJECTS.len() {
            push(Spec { count: 0, outcome: None, ..named(scope, "", 30_000) });
        }
        specs
    }

    /// Turns the specs into scopes (ids in creation order), runs and usage.
    fn assemble(specs: &[Spec], open: usize) -> Self {
        let mut scopes: Vec<FixtureScope> = PROJECTS.iter().map(new_scope).collect();
        // Ids grow with time in each scope, as the host's do.
        let mut order: Vec<usize> = (0..specs.len()).collect();
        order.sort_by_key(|&ix| std::cmp::Reverse(specs[ix].created));
        let mut ids = vec![0 as ChatId; specs.len()];
        for &ix in &order {
            let state = &mut scopes[specs[ix].scope].state;
            state.next_id += 1;
            ids[ix] = state.next_id;
        }
        let mut runs: BTreeMap<Arc<str>, ChatRuns> = BTreeMap::new();
        for (ix, spec) in specs.iter().enumerate() {
            let id = ids[ix];
            let parent = spec.parent.map(|parent| ids[parent]);
            let scope = &mut scopes[spec.scope];
            let mut root = ix;
            while let Some(parent) = specs[root].parent {
                root = parent;
            }
            let worktree = worktree_for(&scope.project, ids[root], &specs[root].title);
            let mut chat = chat_for(spec, id, parent, &worktree);
            let shown = spec.title == SHOWN;
            if shown {
                super::transcript_fixture::decorate(&mut chat, NOW);
            }
            for number in &spec.prs {
                let pr = pull_request(&scope.project, *number);
                scope.pull_requests.chats.entry(worktree.path.clone()).or_default().insert(pr.url.clone().into(), Some(pr));
            }
            if spec.live != Live::Idle && !spec.archived && spec.done.is_none() {
                let entry = runs.entry(scope.project.computer.clone()).or_insert_with(|| ChatRuns { seq: 1, ..ChatRuns::default() });
                let run = run_for(spec);
                let run = if shown { super::transcript_fixture::live_run(run, NOW) } else { run };
                entry.runs.insert(scope.scope().chat_key(id), run);
                entry.seq += 1;
            }
            scope.state.worktrees.insert(worktree.id, worktree);
            scope.state.sessions.insert(id, chat);
        }
        let computers = ComputersSnapshot {
            this_mac: THIS_MAC.into(),
            computers: vec![
                Computer {
                    id: ATLAS.into(),
                    name: "atlas".into(),
                    state: ComputerState::Offline,
                    message: Some("Last seen 2 hours ago".into()),
                },
                Computer { id: HARBOR.into(), name: "harbor".into(), state: ComputerState::Online, message: None },
            ],
        };
        // An offline computer's runs can't be read.
        runs.remove(ATLAS);
        let key_of = |ix: usize| scopes[specs[ix].scope].scope().chat_key(ids[ix]);
        let open_families = vec![key_of(open)];
        let shown = specs.iter().position(|spec| spec.title == SHOWN).expect("the Chat on screen");
        let open_chat = key_of(shown);
        Self { computers, scopes, runs, open_families, open_chat, current: ADE }
    }

    pub fn scope_at(&self, scope: &ScopeKey) -> Option<&FixtureScope> {
        self.scopes.iter().find(|fixture| fixture.scope() == *scope)
    }

    fn project_on(&self, computer: &str, path: &str) -> Option<&FixtureScope> {
        self.scopes.iter().find(|fixture| fixture.project.computer.as_ref() == computer && fixture.project.path.as_ref() == path)
    }

    /// `project:recent` on `computer`, with its Chats home last.
    pub fn recent(&self, computer: &str) -> Vec<Project> {
        self.scopes.iter().filter(|fixture| fixture.project.computer.as_ref() == computer).map(|fixture| fixture.project.clone()).collect()
    }

    fn open(&self, fixture: &FixtureScope, with_state: bool) -> OpenProject {
        OpenProject { project: fixture.project.clone(), state: with_state.then(|| fixture.state.clone().into()), stamp: stamp() }
    }

    /// Every message of one Chat, oldest first: alternating user and assistant, as many as its summary counts,
    /// with a tool step on the first reply, the Routine's divider on a Run Chat's first message, and the last
    /// reply ending as the summary says.
    pub fn messages(&self, scope: &ScopeKey, chat: ChatId) -> Option<Vec<ChatMessage>> {
        let session = self.scope_at(scope)?.state.chat(chat)?;
        let summary = session.summary.as_ref()?;
        if scope.chat_key(chat) == self.open_chat {
            return Some(super::transcript_fixture::messages(chat, summary.first_at.unwrap_or(NOW)));
        }
        let mut messages = alternating(chat, summary.count);
        if let (Some(routine), Some(first)) = (&session.routine, messages.first_mut()) {
            first.context = Some(ChatContext::RoutineRun {
                routine_id: routine.routine_id.clone(),
                run_id: routine.run_id.clone(),
                name: "Nightly dependency check".into(),
                at: summary.first_at.unwrap_or(NOW),
                label: Some("Routine · Nightly dependency check".into()),
                quiet: false,
            });
        }
        if let Some(last) = messages.iter_mut().rev().find(|message| message.role == Role::Assistant) {
            last.outcome = summary.last_outcome;
            if last.outcome == Some(Outcome::Failed) {
                last.body = FAILED_REPLY.into();
                last.steps.clear();
            }
        }
        Some(messages)
    }
}

/// Whether a spec is a row of the All Chats list: listed (it has a message; a hidden Run only while it waits),
/// not archived, not Done, not in a hidden Project, and top-level or in the opened family.
fn shown_in_list(specs: &[Spec], spec: &Spec, open: usize) -> bool {
    let waiting = matches!(spec.live, Live::Approval(_) | Live::Question(_));
    let listed = spec.count > 0 && !(spec.routine == Some(Some(true)) && !waiting);
    if !listed || spec.archived || spec.done.is_some() || PROJECTS[spec.scope].hidden {
        return false;
    }
    let mut root = spec.parent;
    while let Some(parent) = root.and_then(|ix| specs[ix].parent) {
        root = Some(parent);
    }
    root.is_none_or(|root| root == open)
}

fn new_scope(spec: &ProjectSpec) -> FixtureScope {
    let project = Project {
        path: spec.path.into(),
        name: spec.name.into(),
        git: spec.git,
        kind: spec.kind,
        hidden: spec.hidden,
        origin: spec.origin.map(Into::into),
        opened_at: Some("2026-11-11T09:00:00.000Z".into()),
        computer: spec.computer.into(),
        tile: spec.tile,
        image: None,
    };
    // Worktree 1 is the Project folder itself.
    let main = Worktree { base: None, ..Worktree::new(1, 1, spec.path, "main") };
    let state = ScopeState {
        messages_in_chats: true,
        next_id: 0,
        worktrees: BTreeMap::from([(1, main)]),
        sessions: BTreeMap::new(),
        persistence: None,
    };
    FixtureScope { project, state, pull_requests: PullRequestSnapshot::default() }
}

fn slug(title: &str) -> String {
    let words: Vec<String> =
        title.split(|c: char| !c.is_ascii_alphanumeric()).filter(|word| !word.is_empty()).take(4).map(str::to_ascii_lowercase).collect();
    if words.is_empty() { "chat".to_owned() } else { words.join("-") }
}

/// A Chat's own Worktree, as Milagre creates one per Chat: `milagre/<slug>` off `main`, with a diff. A plain
/// folder's Chats work in the folder itself.
fn worktree_for(project: &Project, id: ChatId, title: &str) -> Worktree {
    let name = slug(title);
    let worktree_id = id + 1;
    let mut worktree = Worktree::new(
        worktree_id,
        1,
        format!("/fixture/worktrees/{}/{name}-{id}", project.name),
        if project.git { format!("milagre/{name}") } else { project.name.to_string() },
    );
    worktree.base = project.git.then(|| "main".into());
    worktree.generated_branch = project.git.then(|| format!("milagre/{name}").into());
    worktree.diff = (project.git && !project.is_chats_home()).then(|| DiffStat { added: id * 37 % 900, removed: id * 11 % 300 });
    worktree
}

fn chat_for(spec: &Spec, id: ChatId, parent: Option<ChatId>, worktree: &Worktree) -> Chat {
    let first_at = NOW - spec.created * MINUTE;
    let mut chat = Chat::new(id, worktree.id, "main");
    chat.status = if spec.live == Live::Idle { SessionStatus::Stopped } else { SessionStatus::Running };
    chat.provider_id = Some(spec.provider.id().into());
    chat.native_session_id = Some(format!("native-{id}").into());
    if spec.count > 0 {
        chat.summary = Some(ChatSummary {
            count: spec.count,
            first_id: Some(id * 1000),
            last_id: Some(id * 1000 + spec.count as u64 - 1),
            first_at: Some(first_at),
            last_at: Some(first_at + spec.ran.map_or((spec.created / 2).min(30) * MINUTE, |secs| secs * 1000)),
            title_line: Some(spec.title.clone().into()),
            last_outcome: spec.outcome,
            pull_requests: spec.prs.iter().map(|number| pull_request_url(&PROJECTS[spec.scope], *number).into()).collect(),
            last_model: Some(model_of(spec.provider).into()),
            ..ChatSummary::default()
        });
    }
    chat.unread = spec.unread;
    chat.archived = spec.archived;
    chat.pinned = spec.pin.is_some();
    chat.pin_order = spec.pin;
    chat.done_at = spec.done.map(|ago| NOW - ago * MINUTE);
    chat.parent = parent;
    chat.routine =
        spec.routine.map(|hidden| RoutineRef { routine_id: "routine-nightly-deps".into(), run_id: format!("run-{id}").into(), hidden });
    chat.permission_mode = Some(PermissionMode::Ask);
    chat.context_usage = (spec.count > 0).then_some(ContextUsage { used: 18_000.0 + id as f64 * 900.0, size: 200_000.0 });
    chat.subagents = (0..spec.background)
        .map(|i| Subagent {
            id: format!("agent-{id}-{i}").into(),
            background: true,
            title: ["Watch the relay logs", "Replay the burst"][i % 2].into(),
            status: SubagentStatus::Running,
            started_at: first_at + (i as i64 + 1) * MINUTE,
            updated_at: NOW,
            ..Subagent::default()
        })
        .collect();
    chat.background_tasks = spec
        .commands
        .iter()
        .enumerate()
        .map(|(i, command)| BackgroundTask {
            id: format!("task-{id}-{i}").into(),
            kind: "local_bash".into(),
            title: (*command).into(),
            started_at: first_at + MINUTE,
        })
        .collect();
    chat
}

fn model_of(provider: Provider) -> &'static str {
    match provider {
        Provider::Claude => "claude-opus-5-5",
        Provider::Codex => "gpt-5.5-codex",
        Provider::Antigravity => "gemini-3-pro",
        Provider::Kiro => "kiro-auto",
        Provider::Grok => "grok:grok-4.7",
        Provider::OpenCode => "opencode:opencode/big-pickle",
        Provider::Pi => "pi:ollama/qwen3",
    }
}

fn run_for(spec: &Spec) -> AgentRun {
    let mut run = AgentRun {
        turn_id: Some("turn-1".into()),
        text: "Reading the sidebar and the shared list rules first.".into(),
        model: model_of(spec.provider).into(),
        permission_mode: Some(PermissionMode::Ask),
        started_at: Some(NOW - 2 * MINUTE),
        ..AgentRun::default()
    };
    match spec.live {
        Live::Approval(command) => run.approvals.push(PermissionRequest {
            request_id: "approval-1".into(),
            kind: PermissionKind::Command,
            tool: "Bash".into(),
            title: format!("Run {command}").into(),
            command: Some(command.into()),
            cwd: Some("/fixture".into()),
            allow_for_chat: true,
            ..PermissionRequest::default()
        }),
        Live::Question(question) => run.questions.push(QuestionRequest {
            request_id: "question-1".into(),
            questions: vec![AgentQuestion {
                id: "q1".into(),
                header: "Approach".into(),
                question: question.into(),
                options: vec![
                    QuestionOption { label: "Yes".into(), description: Some("Go ahead as proposed.".into()) },
                    QuestionOption { label: "No".into(), description: None },
                ],
                multi_select: false,
                allow_other: true,
                secret: false,
            }],
            ..QuestionRequest::default()
        }),
        Live::Working | Live::Idle => {}
    }
    run
}

fn pull_request_url(project: &ProjectSpec, number: u32) -> String {
    let origin = project.origin.map_or_else(|| format!("github.com/alex/{}", project.name), str::to_owned);
    format!("https://{origin}/pull/{number}")
}

/// A PR in the state its number gives it: the named ones as the screen needs them, the rest by number.
fn pull_request(project: &Project, number: u32) -> PullRequest {
    let spec = PROJECTS.iter().find(|spec| spec.path == project.path.as_ref()).expect("a fixture Project");
    let mut pr = PullRequest {
        number: Some(number),
        title: format!("Pull request {number}"),
        url: pull_request_url(spec, number),
        state: PrState::Open,
        conflict_status_known: Some(true),
        ..PullRequest::default()
    };
    match number {
        1015 => pr.checks = Some(Checks::Failed),
        1014 | 1016 | 1010 | 1013 => pr.state = PrState::Merged,
        1020 => pr.checks = Some(Checks::Running),
        1022 => pr.ready_to_merge = true,
        1005 => pr.has_conflicts = true,
        1019 => {
            pr.is_draft = true;
            pr.has_conflicts = true;
        }
        _ => match number % 4 {
            0 => pr.ready_to_merge = true,
            1 => pr.state = PrState::Merged,
            2 => pr.state = PrState::Closed,
            _ => pr.is_draft = true,
        },
    }
    pr
}

fn stamp() -> StateStamp {
    StateStamp { version: Some(1), epoch: Some(EPOCH.into()) }
}

/// One Chat's messages, oldest first: user and assistant in turn, ids `chat * 1000 + i`.
/// What a failed turn's reply says: the provider's error.
pub const FAILED_REPLY: &str = "API Error: 529 Overloaded. The provider is at capacity; try again in a minute.";

pub fn alternating(chat: ChatId, count: usize) -> Vec<ChatMessage> {
    const ASKS: [&str; 4] = [
        "Why does the sidebar jump when a Chat finishes?",
        "Run the unit tests and fix whatever fails.",
        "Make the approval buttons 28px like DESIGN.md says.",
        "Ship it.",
    ];
    const REPLIES: [&str; 4] = [
        "Done. The draft is now stored per Chat in `drafts.ts`.",
        "All **412** unit tests pass.",
        "The row height changes when the running ring is replaced by the unread dot. I made both 8px.",
        "Renamed. The old key is read once on startup and migrated, then removed.",
    ];
    (0..count)
        .map(|i| {
            let user = i % 2 == 0;
            let id = chat * 1000 + i as u64;
            if user {
                return ChatMessage::text(id, chat, Role::User, ASKS[i / 2 % ASKS.len()]);
            }
            let mut reply = ChatMessage::text(id, chat, Role::Assistant, REPLIES[i / 2 % REPLIES.len()]);
            reply.outcome = Some(Outcome::Completed);
            reply.model = Some("claude-opus-5-5".into());
            if i == 1 {
                reply.steps.push(ChatStep {
                    id: format!("step-{id}").into(),
                    kind: Some(StepKind::Shell),
                    title: "Ran `cargo test`".into(),
                    status: StepStatus::Done,
                    detail: Some("test result: ok. 412 passed".into()),
                    duration_ms: Some(3_600),
                    offset: Some(0),
                    ..ChatStep::default()
                });
            }
            reply
        })
        .collect()
}

/// `chatPage` (`packages/core/src/chat-pages.cjs`): the newest `turns` user turns before `before`, at most
/// `limit` messages.
pub fn chat_page(messages: Vec<ChatMessage>, page: PageRequest) -> MessagePage {
    let total = messages.len();
    let end = page.before.and_then(|before| messages.iter().position(|m| m.id == before)).unwrap_or(total);
    let (mut start, mut seen) = (end, 0);
    while start > 0 && end - start < page.limit {
        start -= 1;
        if messages[start].role == Role::User {
            seen += 1;
            if seen >= page.turns {
                break;
            }
        }
    }
    MessagePage { has_more: start > 0, total, messages: messages[start..end].to_vec() }
}

/// An answered approval or question: its Chat's key and its request id.
type Answered = (String, Arc<str>);

/// [`FixtureData`] behind the [`DataSource`] calls; every answer is ready at once.
#[derive(Clone, Default)]
pub struct FixtureSource {
    data: Arc<FixtureData>,
    /// The fixture switch for a Mac with no Project yet: `project:current` answers `None` and onboarding shows.
    no_project: bool,
    /// The review panels' fixture: which PR, changes and folder state it plays, and the Git dialog's progress.
    review: Arc<Mutex<ReviewFixture>>,
    /// Settings and keybindings saved while the window runs.
    settings: Arc<MemorySettings>,
    /// The daemon methods Settings pages call, answered from memory.
    host: Arc<settings_host::MemoryHost>,
    recorder: Recorder,
    /// Every [`HostWrite`] sent, in order.
    writes: Arc<std::sync::Mutex<Vec<HostWrite>>>,
    /// Every [`ChatAction`] sent, oldest first (tests read it through [`FixtureSource::actions`]).
    actions: Arc<std::sync::Mutex<Vec<ChatAction>>>,
    terminals: Arc<super::terminal::FakeShells>,
    routines: Arc<super::routines::store::RoutineStore>,
    /// The canvas, its Links and the named Links' Chats.
    canvas: Arc<super::canvas_fixture::CanvasFixture>,
    /// The sidebar choices kept for the next window on this source.
    sidebar_prefs: Arc<Mutex<serde_json::Value>>,
    model_pins: Arc<Mutex<serde_json::Value>>,
    update_snoozes: Arc<Mutex<serde_json::Value>>,
    /// The approvals and questions answered so far, by Chat key and request id: the agent took them, so `chat:runs`
    /// leaves them out.
    resolved: Arc<Mutex<std::collections::BTreeSet<Answered>>>,
    /// What `agent:models` answers, and what it answers once the window reads it again ([`Self::stage_models`]).
    models: Arc<Mutex<(AgentModels, Option<AgentModels>)>>,
    /// While set, `skills:list` hasn't answered: [`DataSource::skills_ready`] is false and the list empty.
    skills_held: Arc<std::sync::atomic::AtomicBool>,
}

impl FixtureSource {
    pub fn new() -> Self {
        Self::built(false)
    }

    /// The fixture of a first launch: the same data, but no current Project, so the window opens on onboarding.
    pub fn without_project() -> Self {
        Self::built(true)
    }

    fn built(no_project: bool) -> Self {
        let mut data = FixtureData::new();
        let canvas = Arc::new(super::canvas_fixture::CanvasFixture::build(&mut data));
        let host = Arc::new(settings_host::MemoryHost::default());
        host.set_pull_request_chats(settings_host::pull_requests::chats_in(&data));
        host.set_angelo_chats(&settings_host::angelo::chats_in(&data));
        Self {
            data: Arc::new(data),
            no_project,
            settings: Arc::default(),
            host,
            recorder: Recorder::default(),
            writes: Arc::default(),
            actions: Arc::default(),
            review: Arc::default(),
            terminals: Arc::default(),
            routines: Arc::default(),
            canvas,
            sidebar_prefs: Arc::default(),
            model_pins: Arc::default(),
            update_snoozes: Arc::default(),
            resolved: Arc::default(),
            models: Arc::new(Mutex::new((fixture_models(), None))),
            skills_held: Arc::default(),
        }
    }

    /// What `agent:models` answers after [`DataSource::read_models_again`] (a CLI update installed new models).
    pub fn stage_models(&self, models: AgentModels) {
        if let Ok(mut held) = self.models.lock() {
            held.1 = Some(models);
        }
    }

    /// Holds `skills:list` back (`true`) or lets it answer; clones of this source share the switch.
    pub fn hold_skills(&self, held: bool) {
        self.skills_held.store(held, std::sync::atomic::Ordering::Relaxed);
    }

    /// The actions sent so far, oldest first.
    pub fn actions(&self) -> Vec<ChatAction> {
        self.actions.lock().map(|sent| sent.clone()).unwrap_or_default()
    }

    /// The same fixture with the review panels playing `review`.
    pub fn with_review(self, review: ReviewFixture) -> Self {
        Self { review: Arc::new(Mutex::new(review)), ..self }
    }

    fn review<T>(&self, read: impl FnOnce(&mut ReviewFixture) -> T) -> T {
        read(&mut self.review.lock().unwrap_or_else(|poisoned| poisoned.into_inner()))
    }

    /// The fake shells behind the Terminals; clones of this source share them.
    pub fn terminals(&self) -> &super::terminal::FakeShells {
        &self.terminals
    }

    fn terminal_place(&self, chat: &str) -> anyhow::Result<(Arc<str>, Arc<str>)> {
        let (scope, id) = chat.rsplit_once('#').ok_or_else(|| anyhow!("This Chat has no Worktree to open a Terminal in."))?;
        let fixture = self.data.scope_at(&ScopeKey(scope.into()));
        let worktree = fixture.and_then(|fixture| fixture.state.worktree_of(fixture.state.chat(id.parse().ok()?)?));
        let path =
            worktree.map(|worktree| worktree.path.clone()).ok_or_else(|| anyhow!("This Chat has no Worktree to open a Terminal in."))?;
        let label = path.rsplit('/').next().unwrap_or(&path).into();
        Ok((path, label))
    }

    pub fn data(&self) -> &FixtureData {
        &self.data
    }

    /// The composer's writes and drafts so far; clones of this source share them.
    pub fn recorder(&self) -> &Recorder {
        &self.recorder
    }

    /// What Settings pages called so far, and the state they wrote.
    pub fn settings_host(&self) -> &settings_host::MemoryHost {
        &self.host
    }

    /// The writes sent so far, in order.
    pub fn writes(&self) -> Vec<HostWrite> {
        self.writes.lock().map(|writes| writes.clone()).unwrap_or_default()
    }

    fn act(&self, action: ChatAction) -> DataFuture<ActionReply> {
        let reply = match &action {
            ChatAction::StopSubagent { id, session: false, .. } if id.as_ref() == "agent-logs" => {
                ActionReply { requires_session_stop: true, ..ActionReply::default() }
            }
            ChatAction::CreateSubchat { parent, .. } => {
                ActionReply { chat_key: Some(format!("{parent}-subchat")), ..ActionReply::default() }
            }
            ChatAction::RespondPermission { chat, request_id, .. } | ChatAction::AnswerQuestion { chat, request_id, .. } => {
                if let Ok(mut resolved) = self.resolved.lock() {
                    resolved.insert((chat.clone(), request_id.clone()));
                }
                ActionReply::default()
            }
            _ => ActionReply::default(),
        };
        if let Ok(mut sent) = self.actions.lock() {
            sent.push(action);
        }
        ready(Ok(reply))
    }

    /// `answer`, held back while `method` is held on the settings host.
    fn held_for<T: Send + 'static>(&self, method: &str, answer: anyhow::Result<T>) -> DataFuture<T> {
        match self.host.held(method) {
            Some(held) => Box::pin(async move {
                held.await;
                answer
            }),
            None => ready(answer),
        }
    }

    fn unresolved(&self, mut runs: ChatRuns) -> ChatRuns {
        let resolved = self.resolved.lock().map(|resolved| resolved.clone()).unwrap_or_default();
        for (chat, request) in &resolved {
            if let Some(run) = runs.runs.get_mut(chat) {
                run.approvals.retain(|item| item.request_id != *request);
                run.questions.retain(|item| item.request_id != *request);
            }
        }
        runs
    }

    fn routine_host(&self, computer: &str) -> anyhow::Result<()> {
        self.reachable(computer)?;
        match self.data.computers.computers.iter().find(|known| known.id.as_ref() == computer) {
            Some(known) if known.state == ComputerState::Offline => Err(anyhow!("{} is offline.", known.name)),
            _ => Ok(()),
        }
    }

    fn reachable(&self, computer: &str) -> anyhow::Result<()> {
        if computer == LOCAL || self.data.computers.computers.iter().any(|known| known.id.as_ref() == computer) {
            Ok(())
        } else {
            Err(anyhow!("No paired computer has the id {computer}."))
        }
    }
}

impl DataSource for FixtureSource {
    fn terminal_profiles(&self, _: Arc<str>) -> DataFuture<super::terminal::TerminalProfiles> {
        ready(Ok(self.terminals.profiles()))
    }

    fn terminal_set_shell(&self, _: Arc<str>, shell: Option<String>) -> DataFuture<super::terminal::TerminalProfiles> {
        ready(self.terminals.set_shell(shell))
    }

    fn terminal_list(&self, chat: Arc<str>) -> DataFuture<Vec<super::terminal::TerminalInfo>> {
        ready(Ok(self.terminals.list(&chat)))
    }

    fn terminal_open(&self, request: super::terminal::OpenTerminal) -> DataFuture<super::terminal::TerminalInfo> {
        ready(self.terminal_place(&request.chat).and_then(|(cwd, label)| self.terminals.open(request, cwd, label)))
    }

    fn terminal_read(&self, _: Arc<str>, id: Arc<str>, after: u64, limit: Option<u64>) -> DataFuture<super::terminal::TerminalRead> {
        ready(self.terminals.read(&id, after, limit))
    }

    fn terminal_input(&self, _: Arc<str>, id: Arc<str>, data: String) -> DataFuture<bool> {
        ready(self.terminals.input(&id, &data))
    }

    fn terminal_resize(&self, _: Arc<str>, id: Arc<str>, cols: u16, rows: u16) -> DataFuture<()> {
        ready(self.terminals.resize(&id, cols, rows))
    }

    fn terminal_close(&self, _: Arc<str>, id: Arc<str>) -> DataFuture<()> {
        ready(self.terminals.close(&id))
    }

    fn computers(&self) -> DataFuture<ComputersSnapshot> {
        ready(Ok(self.data.computers.clone()))
    }

    fn recent_projects(&self, computer: ComputerId) -> DataFuture<Vec<Project>> {
        ready(self.reachable(&computer).map(|()| self.data.recent(&computer)))
    }

    fn current_project(&self) -> DataFuture<Option<OpenProject>> {
        ready(Ok((!self.no_project).then(|| self.data.open(&self.data.scopes[self.data.current], true))))
    }

    fn open_project(&self, computer: ComputerId, folder: Arc<str>) -> DataFuture<OpenProject> {
        let found = self.data.project_on(&computer, &folder).map(|fixture| self.data.open(fixture, true));
        ready(found.ok_or_else(|| anyhow!("{folder} is not a fixture Project.")))
    }

    fn read_project(&self, computer: ComputerId, path: Arc<str>, with_state: bool) -> DataFuture<OpenProject> {
        let found = self.data.project_on(&computer, &path).map(|fixture| self.data.open(fixture, with_state));
        ready(found.ok_or_else(|| anyhow!("Open this project in Milagre first.")))
    }

    fn read_state(&self, scope: ScopeKey) -> DataFuture<StateRead> {
        let found = self.data.scope_at(&scope).map(|fixture| fixture.state.clone()).or_else(|| self.canvas.state(&scope));
        ready(
            found
                .map(|state| StateRead { state: state.into(), stamp: stamp() })
                .ok_or_else(|| anyhow!("Open the Project before reading its state.")),
        )
    }

    fn chat_runs(&self, computer: ComputerId) -> DataFuture<ChatRuns> {
        if let Err(error) = self.reachable(&computer) {
            return ready(Err(error));
        }
        let result = match self.data.runs.get(&computer) {
            Some(runs) => Ok(self.unresolved(runs.clone())),
            None if self.data.computers.is_offline(&computer) => Err(anyhow!("{} is offline.", self.data.computers.name_of(&computer))),
            None => Ok(ChatRuns::default()),
        };
        ready(result)
    }

    fn chat_messages(&self, scope: ScopeKey, chat: ChatId, page: PageRequest) -> DataFuture<MessagePage> {
        if let Some(page) = self.canvas.messages(&scope, chat, page) {
            return ready(Ok(page));
        }
        let result = match self.data.scope_at(&scope) {
            None => Err(anyhow!("Open the Project before reading its messages.")),
            Some(_) => match self.data.messages(&scope, chat) {
                Some(messages) => Ok(chat_page(messages, page)),
                None => Err(anyhow!("That Chat is no longer in this Project.")),
            },
        };
        ready(result)
    }

    fn pull_requests(&self, scope: ScopeKey) -> DataFuture<PullRequestSnapshot> {
        ready(Ok(self.data.scope_at(&scope).map(|fixture| fixture.pull_requests.clone()).unwrap_or_default()))
    }

    fn cached_usage(&self, computer: ComputerId) -> DataFuture<UsageSnapshot> {
        ready(Ok(super::settings_host::usage::cached(&computer)))
    }

    fn pr_detail(&self, _cwd: Arc<str>, number: u32) -> DataFuture<PullRequestDetail> {
        ready(Ok(self.review(|review| review.pr_detail(number))))
    }

    fn pr_diff_file(&self, _cwd: Arc<str>, file: PrFileRef) -> DataFuture<DiffFileResult> {
        let found = self.review(|review| review.pr_diff_file(&file));
        ready(found.ok_or_else(|| anyhow!("{} is not in the PR.", file.path)))
    }

    fn pr_labels(&self, _cwd: Arc<str>) -> DataFuture<Vec<RepoLabel>> {
        ready(Ok(self.review(|review| review.pr_labels())))
    }

    fn pr_reviewer_candidates(&self, _cwd: Arc<str>) -> DataFuture<Vec<String>> {
        ready(Ok(self.review(|review| review.pr_reviewer_candidates())))
    }

    fn diff_files(&self, cwd: Arc<str>, query: DiffQuery) -> DataFuture<DiffFilesResult> {
        let all = self.review(|review| review.diff_files(&query));
        ready(Ok(self.canvas.member_files(&cwd, &query, all.clone()).unwrap_or(all)))
    }

    fn canvas(&self) -> DataFuture<CanvasSnapshot> {
        ready(Ok(self.canvas.snapshot(&self.data)))
    }

    fn linked_work(&self) -> DataFuture<LinkedWork> {
        ready(Ok(self.canvas.linked_work()))
    }

    fn canvas_write(&self, write: CanvasWrite) -> DataFuture<Option<Vec<CanvasLink>>> {
        ready(self.canvas.write(write))
    }

    fn named_links(&self) -> DataFuture<Vec<NamedLink>> {
        ready(Ok(self.canvas.named_links()))
    }

    fn open_link(&self, id: String) -> DataFuture<OpenLink> {
        ready(self.canvas.open_link(&id))
    }

    fn diff_file(&self, _cwd: Arc<str>, _query: DiffQuery, path: String, _old_path: Option<String>) -> DataFuture<DiffFileResult> {
        ready(Ok(self.review(|review| review.diff_file(&path)).unwrap_or_default()))
    }

    fn history(&self, _cwd: Arc<str>, _base: Option<String>, _recorded: Option<String>, limit: u32) -> DataFuture<GitHistory> {
        ready(Ok(self.review(|review| review.history(limit))))
    }

    fn repo_changes(&self, _cwd: Arc<str>) -> DataFuture<GitChanges> {
        ready(Ok(self.review(|review| review.changes())))
    }

    fn repo_generate(&self, _cwd: Arc<str>) -> DataFuture<GeneratedText> {
        ready(self.review(|review| review.generate()).ok_or_else(|| anyhow!("Couldn't write a message.")))
    }

    fn read_settings(&self) -> DataFuture<SettingsMap> {
        ready(Ok(self.settings.read()))
    }

    fn routines(&self, computer: ComputerId) -> DataFuture<Vec<super::routines::Routine>> {
        self.held_for("routines:list", self.routine_host(&computer).map(|()| self.routines.list(&self.data, &computer)))
    }

    fn routine_call(&self, computer: ComputerId, call: super::routines::RoutineCall) -> DataFuture<super::routines::RoutineReply> {
        let method = call.method();
        self.held_for(method, self.routine_host(&computer).and_then(|()| self.routines.call(&self.data, &computer, call, NOW)))
    }

    fn settings_call(&self, computer: ComputerId, method: String, args: serde_json::Value) -> DataFuture<serde_json::Value> {
        if let Some(held) = self.host.held(&method) {
            let (host, reachable) = (self.host.clone(), self.reachable(&computer));
            return Box::pin(async move {
                held.await;
                reachable.and_then(|()| host.call(&computer, &method, args))
            });
        }
        let pushed = (method == "fleet:setting").then(|| args.get(0).and_then(serde_json::Value::as_bool)).flatten();
        let answer = self.reachable(&computer).and_then(|()| self.host.call(&computer, &method, args));
        if let (Some(enabled), Ok(_)) = (pushed, &answer) {
            self.recorder.push_with("fleet:setting", serde_json::json!(enabled));
        }
        ready(answer)
    }

    fn save_settings(&self, patch: SettingsMap) -> DataFuture<SettingsMap> {
        ready(Ok(self.settings.save(patch)))
    }

    fn read_keybindings(&self, computer: ComputerId) -> DataFuture<crate::logic::keybindings::KeybindingsState> {
        ready(self.reachable(&computer).map(|()| self.settings.keybindings(&computer)))
    }

    fn set_keybinding_command(
        &self,
        computer: ComputerId,
        command: String,
        rules: Vec<crate::logic::keybindings::rules::RuleDraft>,
    ) -> DataFuture<crate::logic::keybindings::KeybindingsState> {
        ready(self.reachable(&computer).map(|()| self.settings.set_command(&computer, &command, &rules)))
    }

    fn reset_keybindings(&self, computer: ComputerId) -> DataFuture<crate::logic::keybindings::KeybindingsState> {
        ready(self.reachable(&computer).map(|()| self.settings.reset(&computer)))
    }
    fn project_files(&self, scope: ScopeKey) -> DataFuture<Vec<Arc<str>>> {
        ready(Ok(if self.data.scope_at(&scope).is_some() { FILES.iter().map(|path| Arc::from(*path)).collect() } else { Vec::new() }))
    }

    fn skills_ready(&self, _scope: &ScopeKey) -> bool {
        !self.skills_held.load(std::sync::atomic::Ordering::Relaxed)
    }

    fn skills(&self, scope: ScopeKey) -> DataFuture<Vec<Skill>> {
        if !self.skills_ready(&scope) {
            return ready(Ok(Vec::new()));
        }
        let skill = |name: &str, description: &str, scope: SkillScope, provider: &str| Skill {
            name: name.into(),
            description: description.into(),
            scope,
            provider: provider.into(),
        };
        ready(Ok(vec![
            skill("tldr", "Shorten a long thread to what matters", SkillScope::Bundled, "milagre"),
            skill("frontend-design", "Distinctive, production-grade interfaces", SkillScope::Workspace, "claude"),
            skill("review-pr", "Review a pull request for correctness", SkillScope::User, "codex"),
        ]))
    }

    fn draft(&self, chat_key: Arc<str>) -> DataFuture<Option<Arc<str>>> {
        ready(Ok(self.recorder.draft(&chat_key)))
    }

    fn save_draft(&self, chat_key: Arc<str>, text: Arc<str>) -> DataFuture<()> {
        self.recorder.save_draft(&chat_key, text);
        ready(Ok(()))
    }

    fn disconnected(&self) -> Option<String> {
        self.recorder.host_away()
    }

    fn searches_messages(&self) -> bool {
        self.recorder.searches().is_some()
    }

    fn topic(&self, channel: &str) -> u64 {
        self.recorder.pushes(channel)
    }

    fn last_push(&self, channel: &str) -> Option<serde_json::Value> {
        self.recorder.last_push(channel)
    }

    fn panel_asks(&self, after: u64) -> Vec<(u64, super::panel::PanelAsk)> {
        self.recorder.panel_asks(after)
    }

    fn search_messages(&self, computer: ComputerId, _: String, _: Option<String>, _: bool) -> DataFuture<super::MessageSearch> {
        ready(self.recorder.searches().ok_or_else(|| anyhow!("{computer}'s host doesn't search messages here yet.")))
    }

    fn sidebar_prefs(&self) -> serde_json::Value {
        self.sidebar_prefs.lock().map(|prefs| prefs.clone()).unwrap_or_default()
    }

    fn save_sidebar_prefs(&self, prefs: serde_json::Value) {
        if let Ok(mut kept) = self.sidebar_prefs.lock() {
            *kept = prefs;
        }
    }

    fn update_snoozes(&self) -> serde_json::Value {
        self.update_snoozes.lock().map(|kept| kept.clone()).unwrap_or_default()
    }

    fn save_update_snoozes(&self, snoozes: serde_json::Value) {
        if let Ok(mut kept) = self.update_snoozes.lock() {
            *kept = snoozes;
        }
    }

    fn model_pins(&self) -> serde_json::Value {
        self.model_pins.lock().map(|pins| pins.clone()).unwrap_or_default()
    }

    fn save_model_pins(&self, pins: serde_json::Value) {
        if let Ok(mut kept) = self.model_pins.lock() {
            *kept = pins;
        }
    }

    fn send_message(&self, scope: ScopeKey, chat: ChatId, message: OutgoingMessage) -> DataFuture<()> {
        self.recorder.record(Action::Send { scope, chat, message });
        ready(self.recorder.refusal().map_or(Ok(()), |why| Err(anyhow!(why))))
    }

    fn start_chat(&self, request: NewChatRequest) -> DataFuture<Option<String>> {
        self.recorder.record(Action::StartChat(request));
        ready(self.recorder.refusal().map_or_else(|| Ok(self.recorder.new_chat_key()), |why| Err(anyhow!(why))))
    }

    fn interrupt(&self, scope: ScopeKey, chat: ChatId) -> DataFuture<()> {
        self.recorder.record(Action::Interrupt { scope, chat });
        ready(Ok(()))
    }

    fn send_queued_now(&self, scope: ScopeKey, chat: ChatId, id: Arc<str>) -> DataFuture<()> {
        self.recorder.record(Action::SendQueuedNow { scope, chat, id });
        ready(Ok(()))
    }

    fn remove_queued(&self, scope: ScopeKey, chat: ChatId, id: Arc<str>) -> DataFuture<()> {
        self.recorder.record(Action::RemoveQueued { scope, chat, id });
        ready(Ok(()))
    }

    fn models(&self, _scope: ScopeKey) -> DataFuture<AgentModels> {
        ready(Ok(self.models.lock().map(|held| held.0.clone()).unwrap_or_default()))
    }

    fn avatar(&self, login: Arc<str>) -> DataFuture<Option<Picture>> {
        ready(Ok(Some(crate::pull_requests::avatars::identicon(&login))))
    }

    fn read_models_again(&self) {
        if let Ok(mut held) = self.models.lock()
            && let Some(next) = held.1.take()
        {
            held.0 = next;
        }
    }

    fn write(&self, write: Write) -> DataFuture<ActionReply> {
        match write {
            Write::Composer(action) => self.recorder.record(action),
            Write::Host(write) => {
                if let Ok(mut writes) = self.writes.lock() {
                    writes.push(write);
                }
            }
            Write::Chat(action) => return self.act(action),
            Write::Pr { number, write, .. } => {
                let applied = self.review(|review| review.pr_write(number, &write));
                return ready(applied.map(|()| ActionReply::default()).map_err(|message| anyhow!(message)));
            }
            Write::Repo { write, .. } => {
                let reply = self.review(|review| match write {
                    RepoWrite::Commit { message } => RepoReply::Commit(review.commit(&message)),
                    RepoWrite::Push => RepoReply::Push(review.push()),
                    RepoWrite::OpenPr { title, body } => RepoReply::OpenPr(review.open_pr(&title, &body)),
                });
                return ready(Ok(ActionReply { repo: Some(reply), ..ActionReply::default() }));
            }
        }
        ready(Ok(ActionReply::default()))
    }

    fn checkpoints(&self, chat_key: String) -> DataFuture<Vec<Checkpoint>> {
        let found = self.data.scopes.iter().find_map(|fixture| {
            let chat = fixture.state.sessions.values().find(|chat| fixture.scope().chat_key(chat.id) == chat_key)?;
            Some((chat.id, chat.summary.as_ref().and_then(|summary| summary.first_at).unwrap_or(NOW)))
        });
        let points = match found {
            Some((id, first_at)) if chat_key == self.data.open_chat => super::transcript_fixture::checkpoints(id, first_at),
            _ => Vec::new(),
        };
        ready(Ok(points))
    }

    fn review_threads(&self, _scope: ScopeKey, url: Arc<str>) -> DataFuture<u32> {
        ready(Ok(if url.ends_with("/1020") { 3 } else { 0 }))
    }
}

/// What this computer's Claude reports: the picker shows these instead of the catalog's Claude rows; the providers
/// that report nothing keep the catalog's.
fn fixture_models() -> AgentModels {
    let modern: Vec<Arc<str>> = ["low", "medium", "high", "xhigh", "max"].into_iter().map(Arc::from).collect();
    let model = |id: &str, name: &str, description: &str, recommended: bool, fast_mode: bool| ReportedModel {
        id: id.into(),
        name: name.into(),
        description: description.into(),
        recommended,
        efforts: modern.clone(),
        default_effort: Some("high".into()),
        ultracode: true,
        fast_mode,
        context_window: Some(1_000_000.0),
        ..ReportedModel::default()
    };
    vec![(
        "claude".into(),
        vec![
            model("claude-sonnet-5-5", "Sonnet 5.5", "Most efficient for simpler tasks", false, false),
            model("claude-opus-5-5", "Opus 5.5", "For complex work and everyday tasks", true, true),
            model("claude-fable-5-1", "Fable 5.1", "For your toughest challenges", false, false),
            ReportedModel {
                id: "claude-haiku-4-5".into(),
                name: "Haiku 4.5".into(),
                description: "Fastest for quick answers".into(),
                context_window: Some(200_000.0),
                ..ReportedModel::default()
            },
        ],
    )]
}
