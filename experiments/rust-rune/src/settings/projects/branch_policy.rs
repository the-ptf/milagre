//! A Project's branch naming (`packages/shared/src/branch-policy.mjs`): the fields, their copy, the template's
//! rendering and the checks the Branches group shows and the host runs before it saves.

use serde_json::{Map, Value, json};

/// The fields in the order main lists them, as the host names them.
pub const FIELDS: [&str; 6] = ["template", "username", "dashesOnly", "baseBranch", "trackBase", "instructions"];

/// The parts `{token}` buttons insert (`BRANCH_TOKENS`).
pub const TOKENS: [&str; 4] = ["username", "ticket", "slug", "suffix"];

pub const TITLE: &str = "Branches";
pub const FOOTER: &str = "Applies to new Worktrees. Existing branches keep their names.";
pub const TEMPLATE_LABEL: &str = "Branch name";
pub const TEMPLATE_HINT: &str = "Built from the parts below. Add ? to skip a missing one, like {ticket?}. Empty uses Milagre's naming.";
pub const TEMPLATE_PLACEHOLDER: &str = "milagre/{slug}-{suffix}";
pub const USERNAME_LABEL: &str = "Username";
pub const USERNAME_HINT: &str = "Fills {username}.";
pub const USERNAME_PLACEHOLDER: &str = "your-name";
pub const DASHES_LABEL: &str = "Dashes only";
pub const DASHES_HINT: &str = "Lowercase letters, numbers and dashes. No slashes.";
pub const BASE_LABEL: &str = "Base branch";
pub const BASE_HINT: &str = "New Chats start from it unless you pick another. Empty uses the current branch.";
pub const BASE_PLACEHOLDER: &str = "Current branch";
pub const TRACK_LABEL: &str = "Track the base branch";
pub const TRACK_HINT: &str = "Off leaves the upstream unset until the first push.";
pub const INSTRUCTIONS_LABEL: &str = "Agent instructions";
pub const INSTRUCTIONS_HINT: &str = "Conventions the agent follows when it names or renames a branch.";
pub const INSTRUCTIONS_PLACEHOLDER: &str = "Use the Linear key when there is one";
pub const EXAMPLE: &str = "Example";
pub const REPOSITORY: &str = "Set in .milagre/worktree.json";
pub const RESET: &str = "Reset to defaults";

/// `BranchPolicy`; the default is `BRANCH_POLICY_DEFAULTS`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Policy {
    pub template: String,
    pub username: String,
    pub dashes_only: bool,
    pub base_branch: String,
    pub track_base: bool,
    pub instructions: String,
}

impl Policy {
    /// The policy in `value`, defaults for what it leaves out.
    pub fn of(value: &Value) -> Policy {
        let text = |field: &str| value[field].as_str().unwrap_or_default().to_string();
        let flag = |field: &str| value[field].as_bool().unwrap_or(false);
        Policy {
            template: text("template"),
            username: text("username"),
            dashes_only: flag("dashesOnly"),
            base_branch: text("baseBranch"),
            track_base: flag("trackBase"),
            instructions: text("instructions"),
        }
    }

    pub fn json(&self) -> Value {
        json!({
            "template": self.template,
            "username": self.username,
            "dashesOnly": self.dashes_only,
            "baseBranch": self.base_branch,
            "trackBase": self.track_base,
            "instructions": self.instructions,
        })
    }
}

/// `branchSlug`: the first five words of `text`, lowercase and dashed, at most 40 characters.
pub fn branch_slug(text: &str) -> String {
    let plain: String =
        crate::settings::search::fold(text).chars().map(|c| if c.is_ascii_lowercase() || c.is_ascii_digit() { c } else { ' ' }).collect();
    let joined = plain.split_whitespace().take(5).collect::<Vec<_>>().join("-");
    joined.chars().take(40).collect::<String>().trim_end_matches('-').to_string()
}

/// `validBranchName`: what Git accepts as a branch name.
pub fn valid_branch_name(branch: &str) -> bool {
    if branch.is_empty()
        || branch.starts_with('-')
        || branch == "@"
        || branch.contains("@{")
        || branch == "HEAD"
        || branch.starts_with("refs/")
    {
        return false;
    }
    if branch.chars().any(|c| (c as u32) < 0x21 || c as u32 == 0x7f || " ~^:?*[\\".contains(c)) {
        return false;
    }
    if branch.contains("..") || branch.starts_with('/') || branch.ends_with('/') || branch.ends_with('.') || branch.contains("//") {
        return false;
    }
    branch.split('/').all(|part| !part.starts_with('.') && !part.ends_with(".lock"))
}

fn dashed(branch: &str) -> bool {
    !branch.is_empty()
        && branch.split('-').all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()))
}

/// `validatePolicyBranch`.
pub fn validate_policy_branch(branch: &str, policy: &Policy) -> Result<String, String> {
    if !valid_branch_name(branch) {
        return Err(format!("{} is not a valid branch name.", Value::String(branch.into())));
    }
    if policy.dashes_only && !dashed(branch) {
        return Err("This Project requires lowercase branch names with letters, numbers and dashes only.".into());
    }
    Ok(branch.to_string())
}

/// One `[-/]?{field}` or `[-/]?{field?}` at the start of `rest`: its length, glue, field and whether it is optional.
fn token_at(rest: &str) -> Option<(usize, &str, &str, bool)> {
    let (glue, body) = match rest.chars().next() {
        Some(c @ ('-' | '/')) if rest[1..].starts_with('{') => (&rest[..c.len_utf8()], &rest[1..]),
        _ => ("", rest),
    };
    let inner = body.strip_prefix('{')?;
    let close = inner.find('}')?;
    let name = &inner[..close];
    let (field, optional) = match name.strip_suffix('?') {
        Some(field) => (field, true),
        None => (name, false),
    };
    TOKENS.contains(&field).then_some((glue.len() + close + 2, glue, field, optional))
}

fn without_ticket(slug: &str, ticket: &str) -> String {
    let word = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    let (lower, key) = (slug.to_lowercase(), ticket.to_lowercase());
    let mut out = String::new();
    let mut at = 0;
    while let Some(found) = lower[at..].find(&key) {
        let start = at + found;
        let end = start + key.len();
        if !word(slug[..start].chars().next_back()) && !word(slug[end..].chars().next()) {
            out.push_str(&slug[at..start]);
            out.push(' ');
        } else {
            out.push_str(&slug[at..end]);
        }
        at = end;
    }
    out.push_str(&slug[at..]);
    out
}

/// `formatPolicyBranch`: the branch the template gives for a task; a preview names a missing username "username".
pub fn format_policy_branch(policy: &Policy, slug: &str, ticket: &str, suffix: &str, preview: bool) -> Result<String, String> {
    let template = match (policy.template.is_empty(), policy.dashes_only) {
        (false, _) => policy.template.clone(),
        (true, true) => "{slug}-{suffix}".to_string(),
        (true, false) => "milagre/{slug}-{suffix}".to_string(),
    };
    let task = if template.contains("{ticket") && !ticket.is_empty() { without_ticket(slug, ticket) } else { slug.to_string() };
    let task_slug = branch_slug(&task);
    let value = |field: &str| match field {
        "slug" => {
            if task_slug.is_empty() {
                "chat".to_string()
            } else {
                task_slug.clone()
            }
        }
        "username" => policy.username.clone(),
        "ticket" => ticket.to_lowercase(),
        _ => suffix.to_string(),
    };
    let mut out = String::new();
    let mut at = 0;
    while at < template.len() {
        let rest = &template[at..];
        let Some((len, glue, field, optional)) = token_at(rest) else {
            let c = rest.chars().next().unwrap_or_default();
            out.push(c);
            at += c.len_utf8().max(1);
            continue;
        };
        let filled = value(field);
        if !filled.is_empty() {
            out.push_str(glue);
            out.push_str(&filled);
        } else if preview && field == "username" && !optional {
            out.push_str(glue);
            out.push_str("username");
        } else if !optional {
            return Err(format!("The branch template needs a {field}. Choose one before creating a Worktree, or use {{{field}?}}."));
        }
        at += len;
    }
    validate_policy_branch(&out, policy)
}

/// `validateBranchPolicy`.
pub fn validate_branch_policy(policy: &Policy) -> Result<(), String> {
    if !policy.template.is_empty() {
        let mut leftover = String::new();
        let mut at = 0;
        let template = policy.template.as_str();
        while at < template.len() {
            match token_at(&template[at..]).filter(|(_, glue, _, _)| glue.is_empty()) {
                Some((len, ..)) => at += len,
                None => {
                    let c = template[at..].chars().next().unwrap_or_default();
                    leftover.push(c);
                    at += c.len_utf8().max(1);
                }
            }
        }
        if !template.contains("{slug}") || leftover.contains(['{', '}']) {
            return Err(
                "A branch template must include {slug} and may only use {username}, {ticket}, {suffix} and their optional forms.".into()
            );
        }
    }
    if !policy.base_branch.is_empty() && !valid_branch_name(&policy.base_branch) {
        return Err("Choose a valid default base branch name.".into());
    }
    format_policy_branch(policy, "fix-login", "ENG-123", "ab12", true).map(|_| ())
}

/// `branchPolicyCheck`: the example branch, or why the template can't make one, and a base branch problem.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Check {
    pub preview: String,
    pub template: String,
    pub base_branch: String,
}

pub fn check(policy: &Policy) -> Check {
    let mut result = Check::default();
    if !policy.base_branch.is_empty() && !valid_branch_name(&policy.base_branch) {
        result.base_branch = "Not a valid branch name.".into();
    }
    let without_base = Policy { base_branch: String::new(), ..policy.clone() };
    match validate_branch_policy(&without_base).and_then(|()| format_policy_branch(&without_base, "fix-login", "ENG-123", "ab12", true)) {
        Ok(preview) => result.preview = preview,
        Err(error) => result.template = error,
    }
    result
}

/// `branchPolicyOverrides`: the fields this computer keeps, given what the repository sets and what was saved.
pub fn overrides(local: &Map<String, Value>, repository: &Map<String, Value>, draft: &Policy) -> Map<String, Value> {
    let draft = draft.json();
    let defaults = Policy::default().json();
    let mut out = Map::new();
    for field in FIELDS {
        if repository.contains_key(field) {
            continue;
        }
        if draft[field] != defaults[field] || local.contains_key(field) {
            out.insert(field.into(), draft[field].clone());
        }
    }
    out
}

/// `insertToken`: `{token}` at byte `at`, after a dash unless the text before ends a part; the text and the caret.
pub fn insert_token(value: &str, token: &str, at: usize) -> (String, usize) {
    let mut at = at.min(value.len());
    while !value.is_char_boundary(at) {
        at -= 1;
    }
    let before = &value[..at];
    let glue = if !before.is_empty() && !before.ends_with(['-', '/', '_']) { "-" } else { "" };
    (format!("{before}{glue}{{{token}}}{}", &value[at..]), at + glue.len() + token.len() + 2)
}
