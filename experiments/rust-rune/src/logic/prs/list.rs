//! The Pull requests page's list after `packages/shared/src/pull-request-list.mjs`: one computer's
//! `pull-requests:list` answer, the rows merged across computers, the search box's terms, the filters, the sorts,
//! the groups, and the checks and review words a row shows.

use serde_json::Value;

use crate::logic::usage::time::parse_iso_ms;

/// The PR state the hosts read; the other filters apply here (`PullRequestListState`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ListState {
    #[default]
    Open,
    Merged,
    Closed,
    All,
}

impl ListState {
    pub const ALL: [ListState; 4] = [ListState::Open, ListState::Merged, ListState::Closed, ListState::All];

    pub fn id(self) -> &'static str {
        match self {
            ListState::Open => "open",
            ListState::Merged => "merged",
            ListState::Closed => "closed",
            ListState::All => "all",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            ListState::Open => "Open",
            ListState::Merged => "Merged",
            ListState::Closed => "Closed",
            ListState::All => "All",
        }
    }

    pub fn from_id(id: &str) -> Option<ListState> {
        ListState::ALL.into_iter().find(|state| state.id() == id)
    }
}

/// A PR's own state, as GitHub names it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PrState {
    #[default]
    Open,
    Merged,
    Closed,
}

/// The head commit's check rollup (`PullRequestChecksState`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ChecksState {
    Pass,
    Fail,
    Running,
    #[default]
    None,
}

/// Counts from the head commit's check rollup. `total` includes skipped and neutral checks.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Checks {
    pub state: ChecksState,
    pub passed: u32,
    pub failed: u32,
    pub running: u32,
    pub skipped: u32,
    pub total: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReviewDecision {
    Approved,
    ChangesRequested,
    ReviewRequired,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mergeable {
    Mergeable,
    Conflicting,
    Unknown,
}

/// A Project the PR's repository is in, on the computer that answered. `cwd` is a folder `pr:*` commands accept.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ListProject {
    pub path: String,
    pub name: String,
    pub cwd: String,
    pub computer: String,
}

/// A Chat that opened or pushed to the PR, on the computer that answered.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ListChat {
    pub project_path: String,
    pub chat_id: u64,
    pub title: String,
    pub computer: String,
}

/// One PR in the merged list (`PullRequestRow`): the first online computer's copy, with every computer's Projects
/// and Chats.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PrRow {
    pub url: String,
    pub repo: String,
    pub number: u32,
    pub title: String,
    pub state: PrState,
    pub is_draft: bool,
    pub author: Option<String>,
    pub head_ref: String,
    pub additions: u32,
    pub deletions: u32,
    pub created_at: String,
    pub updated_at: String,
    pub merged_at: String,
    pub head_oid: String,
    pub mergeable: Option<Mergeable>,
    pub review_decision: Option<ReviewDecision>,
    pub review_requested: bool,
    pub authored: bool,
    pub labels: Vec<String>,
    pub checks: Checks,
    pub projects: Vec<ListProject>,
    pub chats: Vec<ListChat>,
    pub computer: String,
    pub computers: Vec<String>,
    pub offline: bool,
}

/// One computer's answer (`PullRequestList`). `errors` name repositories or reads that failed.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PrList {
    pub viewer: Option<String>,
    pub items: Vec<PrRow>,
    pub errors: Vec<String>,
}

/// One check on a PR's head commit, for the checks card (`PullRequestListCheck`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Check {
    pub name: String,
    pub workflow: Option<String>,
    pub state: CheckState,
    pub url: Option<String>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CheckState {
    Pass,
    Fail,
    Running,
    Skipped,
    Neutral,
}

fn text(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or_default().to_owned()
}

fn some_text(value: &Value, key: &str) -> Option<String> {
    value[key].as_str().filter(|text| !text.is_empty()).map(str::to_owned)
}

fn count(value: &Value, key: &str) -> u32 {
    u32::try_from(value[key].as_u64().unwrap_or(0)).unwrap_or(u32::MAX)
}

fn checks(value: &Value) -> Checks {
    let state = match value["state"].as_str() {
        Some("pass") => ChecksState::Pass,
        Some("fail") => ChecksState::Fail,
        Some("running") => ChecksState::Running,
        _ => ChecksState::None,
    };
    Checks {
        state,
        passed: count(value, "passed"),
        failed: count(value, "failed"),
        running: count(value, "running"),
        skipped: count(value, "skipped"),
        total: count(value, "total"),
    }
}

fn item(value: &Value, computer: &str) -> Option<PrRow> {
    let url = some_text(value, "url")?;
    let state = match value["state"].as_str() {
        Some("MERGED") => PrState::Merged,
        Some("CLOSED") => PrState::Closed,
        _ => PrState::Open,
    };
    let mergeable = match value["mergeable"].as_str() {
        Some("MERGEABLE") => Some(Mergeable::Mergeable),
        Some("CONFLICTING") => Some(Mergeable::Conflicting),
        Some("UNKNOWN") => Some(Mergeable::Unknown),
        _ => None,
    };
    let review_decision = match value["reviewDecision"].as_str() {
        Some("APPROVED") => Some(ReviewDecision::Approved),
        Some("CHANGES_REQUESTED") => Some(ReviewDecision::ChangesRequested),
        Some("REVIEW_REQUIRED") => Some(ReviewDecision::ReviewRequired),
        _ => None,
    };
    let list = |key: &str| value[key].as_array().cloned().unwrap_or_default();
    let projects = list("projects")
        .iter()
        .filter_map(|project| {
            Some(ListProject {
                path: some_text(project, "path")?,
                name: text(project, "name"),
                cwd: some_text(project, "cwd").or_else(|| some_text(project, "path"))?,
                computer: computer.to_owned(),
            })
        })
        .collect();
    let chats = list("chats")
        .iter()
        .filter_map(|chat| {
            Some(ListChat {
                project_path: some_text(chat, "projectPath")?,
                chat_id: chat["chatId"].as_u64()?,
                title: text(chat, "title"),
                computer: computer.to_owned(),
            })
        })
        .collect();
    Some(PrRow {
        repo: text(value, "repo"),
        number: count(value, "number"),
        title: text(value, "title"),
        state,
        is_draft: value["isDraft"].as_bool() == Some(true),
        author: value["author"].get("login").and_then(Value::as_str).filter(|login| !login.is_empty()).map(str::to_owned),
        head_ref: text(value, "headRefName"),
        additions: count(value, "additions"),
        deletions: count(value, "deletions"),
        created_at: text(value, "createdAt"),
        updated_at: text(value, "updatedAt"),
        merged_at: text(value, "mergedAt"),
        head_oid: text(value, "headRefOid"),
        mergeable,
        review_decision,
        review_requested: value["reviewRequested"].as_bool() == Some(true),
        authored: value["authored"].as_bool() == Some(true),
        labels: list("labels").iter().filter_map(|label| some_text(label, "name")).collect(),
        checks: checks(&value["checks"]),
        projects,
        chats,
        computer: computer.to_owned(),
        computers: vec![computer.to_owned()],
        offline: false,
        url,
    })
}

impl PrList {
    /// A computer's `pull-requests:list` answer.
    pub fn parse(value: &Value, computer: &str) -> PrList {
        let items = value["items"].as_array().map(Vec::as_slice).unwrap_or_default();
        PrList {
            viewer: some_text(value, "viewer"),
            items: items.iter().filter_map(|entry| item(entry, computer)).collect(),
            errors: value["errors"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default()
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect(),
        }
    }
}

impl Check {
    /// `pull-requests:checks`' answer.
    pub fn parse_list(value: &Value) -> Vec<Check> {
        let list = value.as_array().map(Vec::as_slice).unwrap_or_default();
        list.iter()
            .filter_map(|check| {
                let state = match check["state"].as_str()? {
                    "pass" => CheckState::Pass,
                    "fail" => CheckState::Fail,
                    "running" => CheckState::Running,
                    "skipped" => CheckState::Skipped,
                    _ => CheckState::Neutral,
                };
                Some(Check {
                    name: some_text(check, "name")?,
                    workflow: some_text(check, "workflow"),
                    state,
                    url: some_text(check, "url"),
                    started_at: some_text(check, "startedAt"),
                    completed_at: some_text(check, "completedAt"),
                })
            })
            .collect()
    }
}

/// `checkDuration`: how long a check ran, as `48s` or `2m 30s`; "running" while it runs, empty without times.
pub fn check_duration(check: &Check) -> String {
    if check.state == CheckState::Running {
        return "running".into();
    }
    let (Some(start), Some(end)) =
        (check.started_at.as_deref().and_then(parse_iso_ms), check.completed_at.as_deref().and_then(parse_iso_ms))
    else {
        return String::new();
    };
    let seconds = ((end - start) as f64 / 1000.0).round() as i64;
    if seconds < 0 {
        return String::new();
    }
    let minutes = seconds / 60;
    if minutes > 0 { format!("{minutes}m {:02}s", seconds % 60) } else { format!("{seconds}s") }
}

/// The sorts the Sort menu offers (`PULL_REQUEST_SORTS`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Sort {
    #[default]
    Updated,
    Readiness,
    Blocked,
    Newest,
    Oldest,
    Largest,
    Smallest,
}

impl Sort {
    pub const ALL: [Sort; 7] = [Sort::Updated, Sort::Readiness, Sort::Blocked, Sort::Newest, Sort::Oldest, Sort::Largest, Sort::Smallest];

    pub fn id(self) -> &'static str {
        match self {
            Sort::Updated => "updated",
            Sort::Readiness => "readiness",
            Sort::Blocked => "blocked",
            Sort::Newest => "newest",
            Sort::Oldest => "oldest",
            Sort::Largest => "largest",
            Sort::Smallest => "smallest",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Sort::Updated => "Recently updated",
            Sort::Readiness => "Merge readiness",
            Sort::Blocked => "Blocked on me",
            Sort::Newest => "Newest",
            Sort::Oldest => "Oldest",
            Sort::Largest => "Largest",
            Sort::Smallest => "Smallest",
        }
    }

    pub fn from_id(id: &str) -> Option<Sort> {
        Sort::ALL.into_iter().find(|sort| sort.id() == id)
    }
}

/// The Filters menu's values (`PullRequestFilters`): each fixed filter by its choice's id.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Filters {
    pub state: ListState,
    pub involvement: &'static str,
    pub author: Option<String>,
    pub label: Option<String>,
    pub draft: &'static str,
    pub review: &'static str,
    pub checks: &'static str,
    pub chat: &'static str,
    pub project: Option<String>,
}

impl Default for Filters {
    fn default() -> Filters {
        Filters {
            state: ListState::Open,
            involvement: "all",
            author: None,
            label: None,
            draft: "all",
            review: "all",
            checks: "all",
            chat: "any",
            project: None,
        }
    }
}

/// One fixed filter's choices: (id, label), the default first.
pub type Choices = &'static [(&'static str, &'static str)];
pub const INVOLVEMENT: Choices = &[("all", "All"), ("review", "Review requested"), ("authored", "Authored")];
pub const DRAFT: Choices = &[("all", "All"), ("hide", "Hide drafts"), ("only", "Only drafts")];
pub const REVIEW: Choices = &[("all", "All"), ("required", "Review required"), ("approved", "Approved"), ("changes", "Changes requested")];
pub const CHECKS: Choices = &[("all", "All"), ("passing", "Passing"), ("failing", "Failing"), ("running", "Running")];
pub const CHAT: Choices = &[("any", "Any"), ("chat", "Opened by a Chat"), ("none", "No Chat")];

/// The id in `choices` equal to `value`, or the default (`oneOf`).
pub fn one_of(choices: Choices, value: Option<&str>) -> &'static str {
    choices.iter().find(|(id, _)| Some(*id) == value).map_or(choices[0].0, |(id, _)| id)
}

/// `activePullRequestFilters`: how many filters differ from the defaults; the state filter is not counted.
pub fn active_filters(filters: &Filters) -> usize {
    let d = Filters::default();
    [
        filters.involvement != d.involvement,
        filters.author.is_some(),
        filters.label.is_some(),
        filters.draft != d.draft,
        filters.review != d.review,
        filters.checks != d.checks,
        filters.chat != d.chat,
        filters.project.is_some(),
    ]
    .into_iter()
    .filter(|on| *on)
    .count()
}

/// The search box split into free words and `label:`, `author:`, `repo:`, `is:draft` terms (`parsePullRequestQuery`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Query {
    pub words: Vec<String>,
    pub labels: Vec<String>,
    pub authors: Vec<String>,
    pub repos: Vec<String>,
    pub not_labels: Vec<String>,
    pub not_authors: Vec<String>,
    pub not_repos: Vec<String>,
    pub draft: Option<bool>,
}

pub fn parse_query(text: &str) -> Query {
    let mut query = Query::default();
    let re = regex::Regex::new(r#"(?i)(-?)(label|author|repo|is):("[^"]*"|\S+)"#).expect("query pattern");
    let rest = re.replace_all(text, |caps: &regex::Captures| {
        let not = !caps[1].is_empty();
        let value = caps[3].trim_start_matches('"').trim_end_matches('"').to_lowercase();
        if value.is_empty() {
            return " ".to_string();
        }
        match caps[2].to_lowercase().as_str() {
            "label" => if not { &mut query.not_labels } else { &mut query.labels }.push(value),
            "author" => if not { &mut query.not_authors } else { &mut query.authors }.push(value),
            "repo" => if not { &mut query.not_repos } else { &mut query.repos }.push(value),
            _ if value == "draft" => query.draft = Some(!not),
            _ => {}
        }
        " ".to_string()
    });
    query.words = rest.to_lowercase().split_whitespace().map(str::to_owned).collect();
    query
}

fn repo_matches(row: &PrRow, repo: &str) -> bool {
    let own = row.repo.to_lowercase();
    own == repo || own.ends_with(&format!("/{repo}"))
}

fn matches_query(row: &PrRow, query: &Query) -> bool {
    let author = row.author.as_deref().unwrap_or("").to_lowercase();
    let haystack = format!("{} #{} {} {} {}", row.title, row.number, row.repo, author, row.head_ref).to_lowercase();
    if !query.words.iter().all(|word| haystack.contains(word.as_str())) {
        return false;
    }
    let labels: Vec<String> = row.labels.iter().map(|label| label.to_lowercase()).collect();
    if !query.labels.iter().all(|label| labels.contains(label)) {
        return false;
    }
    if !query.authors.is_empty() && !query.authors.contains(&author) {
        return false;
    }
    if !query.repos.is_empty() && !query.repos.iter().any(|repo| repo_matches(row, repo)) {
        return false;
    }
    if query.not_labels.iter().any(|label| labels.contains(label)) || query.not_authors.contains(&author) {
        return false;
    }
    if query.not_repos.iter().any(|repo| repo_matches(row, repo)) {
        return false;
    }
    query.draft.is_none_or(|draft| row.is_draft == draft)
}

/// The group a row lists under (`pullRequestGroup`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Group {
    Review,
    Authored,
    Other,
}

impl Group {
    pub const ALL: [Group; 3] = [Group::Review, Group::Authored, Group::Other];

    pub fn of(row: &PrRow) -> Group {
        if row.review_requested {
            Group::Review
        } else if row.authored {
            Group::Authored
        } else {
            Group::Other
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Group::Review => "review",
            Group::Authored => "authored",
            Group::Other => "other",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Group::Review => "Review requested",
            Group::Authored => "Yours",
            Group::Other => "Others",
        }
    }
}

fn matches_filters(row: &PrRow, filters: &Filters) -> bool {
    let group = Group::of(row);
    let decision = row.review_decision;
    let kept = [
        filters.involvement != "review" || group == Group::Review,
        filters.involvement != "authored" || group == Group::Authored,
        filters.author.as_deref().is_none_or(|author| row.author.as_deref().unwrap_or("") == author),
        filters.label.as_deref().is_none_or(|label| row.labels.iter().any(|own| own == label)),
        filters.draft != "hide" || !row.is_draft,
        filters.draft != "only" || row.is_draft,
        filters.review != "required" || decision == Some(ReviewDecision::ReviewRequired),
        filters.review != "approved" || decision == Some(ReviewDecision::Approved),
        filters.review != "changes" || decision == Some(ReviewDecision::ChangesRequested),
        filters.checks != "passing" || row.checks.state == ChecksState::Pass,
        filters.checks != "failing" || row.checks.state == ChecksState::Fail,
        filters.checks != "running" || row.checks.state == ChecksState::Running,
        filters.chat != "chat" || !row.chats.is_empty(),
        filters.chat != "none" || row.chats.is_empty(),
        filters.project.as_deref().is_none_or(|path| row.projects.iter().any(|project| project.path == path)),
        match filters.state {
            ListState::All => true,
            ListState::Open => row.state == PrState::Open,
            ListState::Merged => row.state == PrState::Merged,
            ListState::Closed => row.state == PrState::Closed,
        },
    ];
    kept.into_iter().all(|on| on)
}

/// `filterPullRequests`.
pub fn filter(rows: &[PrRow], filters: &Filters, text: &str) -> Vec<PrRow> {
    let query = parse_query(text);
    rows.iter().filter(|row| matches_filters(row, filters) && matches_query(row, &query)).cloned().collect()
}

fn readiness(row: &PrRow) -> u8 {
    let checks = row.checks.state;
    let decision = row.review_decision;
    if row.is_draft {
        return 5;
    }
    if checks == ChecksState::Fail || row.mergeable == Some(Mergeable::Conflicting) || decision == Some(ReviewDecision::ChangesRequested) {
        return 4;
    }
    if checks == ChecksState::Running {
        return 3;
    }
    if decision == Some(ReviewDecision::ReviewRequired) {
        return 2;
    }
    if matches!(checks, ChecksState::Pass | ChecksState::None) { 0 } else { 1 }
}

fn blocked(row: &PrRow) -> u8 {
    if row.review_requested {
        return 0;
    }
    let stuck = row.checks.state == ChecksState::Fail
        || row.review_decision == Some(ReviewDecision::ChangesRequested)
        || row.mergeable == Some(Mergeable::Conflicting);
    if row.authored && stuck { 1 } else { 2 }
}

fn time(text: &str) -> i64 {
    parse_iso_ms(text).unwrap_or(0)
}

fn size(row: &PrRow) -> i64 {
    i64::from(row.additions) + i64::from(row.deletions)
}

/// `sortPullRequests`: by `sort`, then most recently updated, then URL.
pub fn sort(rows: &mut [PrRow], sort: Sort) {
    let updated = |a: &PrRow, b: &PrRow| time(&b.updated_at).cmp(&time(&a.updated_at));
    rows.sort_by(|a, b| {
        let first = match sort {
            Sort::Updated => updated(a, b),
            Sort::Readiness => readiness(a).cmp(&readiness(b)),
            Sort::Blocked => blocked(a).cmp(&blocked(b)),
            Sort::Newest => time(&b.created_at).cmp(&time(&a.created_at)),
            Sort::Oldest => time(&a.created_at).cmp(&time(&b.created_at)),
            Sort::Largest => size(b).cmp(&size(a)),
            Sort::Smallest => size(a).cmp(&size(b)),
        };
        first.then_with(|| updated(a, b)).then_with(|| a.url.cmp(&b.url))
    });
}

/// `groupPullRequests`: Review requested, then yours, then the rest; empty groups are left out.
pub fn group(rows: Vec<PrRow>) -> Vec<(Group, Vec<PrRow>)> {
    Group::ALL
        .into_iter()
        .map(|group| (group, rows.iter().filter(|row| Group::of(row) == group).cloned().collect::<Vec<_>>()))
        .filter(|(_, rows)| !rows.is_empty())
        .collect()
}

/// `pullRequestChecksLabel`: `9/9`, `4/9` while running, `1 failed`, or empty with no checks.
pub fn checks_label(checks: &Checks) -> String {
    let counted = checks.total.saturating_sub(checks.skipped);
    if checks.failed > 0 {
        return format!("{} failed", checks.failed);
    }
    if counted > 0 { format!("{}/{counted}", checks.passed) } else { String::new() }
}

/// `pullRequestChecksSummary`: `1 failed · 2 running · 6 passed`.
pub fn checks_summary(checks: &Checks) -> String {
    [(checks.failed, "failed"), (checks.running, "running"), (checks.passed, "passed"), (checks.skipped, "skipped")]
        .into_iter()
        .filter(|(n, _)| *n > 0)
        .map(|(n, word)| format!("{n} {word}"))
        .collect::<Vec<_>>()
        .join(" · ")
}

/// The badge's tone (`pullRequestReviewBadge`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    Green,
    Red,
    Orange,
    Purple,
    Neutral,
}

/// `pullRequestReviewBadge`: the review badge a row shows when it has no Review for me button.
pub fn review_badge(row: &PrRow) -> (&'static str, Tone) {
    match (row.state, row.is_draft, row.review_decision) {
        (PrState::Merged, _, _) => ("Merged", Tone::Purple),
        (PrState::Closed, _, _) => ("Closed", Tone::Red),
        (_, true, _) => ("Draft", Tone::Neutral),
        (_, _, Some(ReviewDecision::ChangesRequested)) => ("Changes requested", Tone::Red),
        (_, _, Some(ReviewDecision::Approved)) => ("Approved", Tone::Green),
        (_, _, Some(ReviewDecision::ReviewRequired)) => ("Review required", Tone::Orange),
        _ => ("No review", Tone::Neutral),
    }
}

/// The one status an open PR's state icon carries in its corner (`PullRequestBadge`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StateBadge {
    Conflict,
    Failed,
    Changes,
    Running,
    Ready,
}

impl StateBadge {
    /// `PULL_REQUEST_BADGES`.
    pub fn label(self) -> &'static str {
        match self {
            StateBadge::Conflict => "Conflicts",
            StateBadge::Failed => "Checks failed",
            StateBadge::Changes => "Changes requested",
            StateBadge::Running => "Checks running",
            StateBadge::Ready => "Approved, checks passed",
        }
    }
}

/// `pullRequestBadge`: the most urgent status of an open PR; `None` when nothing stands out.
pub fn pull_request_badge(row: &PrRow) -> Option<StateBadge> {
    if row.state != PrState::Open {
        return None;
    }
    if row.mergeable == Some(Mergeable::Conflicting) {
        return Some(StateBadge::Conflict);
    }
    if row.checks.state == ChecksState::Fail {
        return Some(StateBadge::Failed);
    }
    if row.review_decision == Some(ReviewDecision::ChangesRequested) {
        return Some(StateBadge::Changes);
    }
    if row.checks.state == ChecksState::Running {
        return Some(StateBadge::Running);
    }
    (row.review_decision == Some(ReviewDecision::Approved) && row.checks.state == ChecksState::Pass).then_some(StateBadge::Ready)
}

/// What a row's trailing icons the state badge already shows (`pullRequestBadgeShows`): checks and review.
pub fn badge_shows(badge: Option<StateBadge>) -> (bool, bool) {
    let checks = matches!(badge, Some(StateBadge::Failed | StateBadge::Running | StateBadge::Ready));
    let review = matches!(badge, Some(StateBadge::Changes | StateBadge::Ready));
    (checks, review)
}

/// What the Author, Labels and Project submenus offer, from the PRs loaded (`pullRequestFilterValues`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FilterValues {
    pub authors: Vec<String>,
    pub labels: Vec<String>,
    /// (path, name), by name.
    pub projects: Vec<(String, String)>,
}

pub fn filter_values(rows: &[PrRow]) -> FilterValues {
    let mut values = FilterValues::default();
    for row in rows {
        if let Some(author) = row.author.as_ref().filter(|author| !values.authors.contains(author)) {
            values.authors.push(author.clone());
        }
        for label in &row.labels {
            if !values.labels.contains(label) {
                values.labels.push(label.clone());
            }
        }
        for project in &row.projects {
            if !values.projects.iter().any(|(path, _)| *path == project.path) {
                values.projects.push((project.path.clone(), project.name.clone()));
            }
        }
    }
    values.authors.sort();
    values.labels.sort();
    values.projects.sort_by(|a, b| a.1.cmp(&b.1));
    values
}

/// `mergePullRequestLists`: one list from every computer's answer. A PR two computers both see shows once, from
/// the first online computer in `lists` order, with every computer's Projects and Chats.
pub fn merge(lists: &[(&str, Option<&PrList>, bool)]) -> Vec<PrRow> {
    let mut ordered: Vec<&(&str, Option<&PrList>, bool)> = lists.iter().collect();
    ordered.sort_by_key(|(_, _, offline)| *offline);
    let mut rows: Vec<PrRow> = Vec::new();
    for (computer, list, offline) in ordered {
        for item in list.map(|list| list.items.as_slice()).unwrap_or_default() {
            let projects = item.projects.iter().map(|p| ListProject { computer: (*computer).to_owned(), ..p.clone() });
            let chats = item.chats.iter().map(|c| ListChat { computer: (*computer).to_owned(), ..c.clone() });
            if let Some(seen) = rows.iter_mut().find(|row| row.url == item.url) {
                seen.projects.extend(projects);
                seen.chats.extend(chats);
                seen.computers.push((*computer).to_owned());
                continue;
            }
            rows.push(PrRow {
                projects: projects.collect(),
                chats: chats.collect(),
                computer: (*computer).to_owned(),
                computers: vec![(*computer).to_owned()],
                offline: *offline,
                ..item.clone()
            });
        }
    }
    rows
}

/// `reviewForMePrompt`: what Review for me asks Angelo, with the `pr_review_report` step when the review agent is on.
pub fn review_prompt(row: &PrRow, report: bool) -> String {
    let ask = format!(
        "Review pull request {} ({}#{}: {}). Check out its head in a fresh Worktree, read the diff in context, and report findings with file, line, severity (high/medium/low) and a suggested fix. Don't push, comment on GitHub, approve or merge.",
        row.url, row.repo, row.number, row.title
    );
    if report {
        format!(
            "{ask} When you're done, call the milagre pr_review_report tool once with the PR's URL, a one-paragraph summary and every finding (an empty list when you found nothing); Milagre shows them on the PR."
        )
    } else {
        ask
    }
}

/// `mentionsPullRequestUrl`: whether `prompt` names `url` itself, not a longer URL it begins.
pub fn mentions_url(prompt: &str, url: &str) -> bool {
    if url.is_empty() {
        return false;
    }
    prompt.match_indices(url).any(|(at, _)| !prompt[at + url.len()..].chars().next().is_some_and(|c| c.is_ascii_alphanumeric() || c == '/'))
}

#[cfg(test)]
#[path = "list_tests.rs"]
mod tests;
