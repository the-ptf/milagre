//! `SECRETS_COPY` and the helpers of `secrets.mjs` the page draws with, word for word.

pub const TITLE: &str = "Secrets";
pub const INTRO: &str = "Save a key once and agents use it one command at a time. After you save a value, Milagre never shows it again.";
pub const USAGE: &str = "Agents run commands with milagre-secrets run --with NAME -- <command>. Every use is logged.";
pub const LOCKED: &str = "Secrets are locked on this computer. Open Milagre on it, or set up a computer key for unattended access.";
pub const EMPTY: &str = "No secrets yet. Add one here, or save one when an agent asks for it.";
pub const ADD: &str = "Add secret";
pub const IMPORT_ENV: &str = "Import .env file";
pub const REPLACE: &str = "Replace value";
pub const REMOVE: &str = "Delete";
pub const NAME: &str = "Name";
pub const VALUE: &str = "Value";
pub const FILE: &str = "File";
pub const NOTE: &str = "Note";
pub const PROJECTS: &str = "Projects";
pub const ALL_PROJECTS: &str = "All Projects";
pub const CHOSEN_PROJECTS: &str = "Chosen Projects";
pub const NO_PROJECTS: &str = "Choose at least one Project.";
pub const AMBIENT: (&str, &str) = (
    "Keep in agents' environment",
    "Every command, MCP server and hook the agent starts can read it. Only for tools that need a variable all the time, like NPM_TOKEN.",
);
pub const ASK_EACH_USE: (&str, &str) = ("Ask before each use", "You allow or deny each command, on desktop or phone.");
pub const UNATTENDED: (&str, &str) = (
    "Allow unattended runs",
    "Routines, Heartbeats, babysitting and Angelo tasks can use it with nobody watching. They read issues, PRs and web pages, so allow only what they need.",
);
pub const LOG: &str = "Recent uses";
pub const NO_USES: &str = "Not used in the last 30 days.";
pub const NEVER_USED: &str = "Never used";
pub const EDIT: &str = "Edit";
pub const CHOOSE_FILE: &str = "Choose file…";
pub const VALUE_PLACEHOLDER: &str = "Paste or type the secret";
pub const SKIPPED: &str = "Skipped";

pub const LOGINS_TITLE: &str = "Logins";
pub const LOGINS_INTRO: &str = "A saved login is filled only into its own site in the Browser panel. Agents never get the password back, and can't read that page's script until it moves on.";
pub const LOGINS_EMPTY: &str = "No logins yet. Add one, or import your browser's passwords on a computer.";
pub const ADD_LOGIN: &str = "Add login";
pub const IMPORT_PASSWORDS: &str = "Import passwords…";
pub const IMPORT: &str = "Import";
pub const SITE: &str = "Site address";
pub const SITE_PLACEHOLDER: &str = "https://github.com";
pub const USERNAME: &str = "Username";
pub const PASSWORD: &str = "Password";
pub const REPLACE_PASSWORD: &str = "Replace password";
pub const BAD_SITE: &str = "Use a full address that starts with https://, like https://github.com.";
pub const EXPORT_HELP: &str = "Export from Chrome, Arc or Edge in Settings › Passwords › Export, Safari in File › Export › Passwords, Firefox in Passwords › Export. 1Password and Bitwarden export as CSV.";
pub const DELETE_EXPORT: &str = "The file holds every password in plain text. Delete it once the import is done.";
pub const REMOVE_EXPORT: &str = "Delete the file after importing";
pub const EXPORT_DELETED: &str = "The exported file is deleted.";
pub const NOBODY: &str = "No username";

pub const SHARING_TITLE: &str = "Share with";
pub const SHARING_INTRO: &str = "Secrets you save here are sent to the computers you pick, over the encrypted link between your computers. They can't read values back.";
pub const SHARING_EMPTY: &str = "Pair another computer in Phone & sharing to share secrets with it.";
pub const ONLINE: &str = "Online";
pub const OFFLINE: &str = "Offline";

pub fn remove_confirm(name: &str) -> String {
    format!("Delete {name}? Agents lose it from their next command.")
}

pub fn login_remove_confirm(site: &str, username: &str) -> String {
    let who = if username.is_empty() { String::new() } else { format!("{username} on ") };
    format!("Delete the login for {who}{site}? Agents can't sign in there from their next command.")
}

pub fn last_used(when: &str) -> String {
    format!("Used {when}")
}

pub fn imported(count: usize) -> String {
    format!("Imported {count} {}.", if count == 1 { "secret" } else { "secrets" })
}

pub fn logins_imported(count: usize) -> String {
    format!("Imported {count} {}.", if count == 1 { "login" } else { "logins" })
}

pub fn replaces(name: &str) -> String {
    format!("Replaces the saved {name}.")
}

pub fn changed_on(name: &str) -> String {
    format!("Changed on {name}")
}

pub fn removing(name: &str) -> String {
    format!("Removing from {name} when it's back online")
}

const RESERVED: &[&str] = &[
    "PATH",
    "HOME",
    "SHELL",
    "USER",
    "LOGNAME",
    "TMPDIR",
    "TMP",
    "TEMP",
    "PWD",
    "LANG",
    "TERM",
    "NODE_OPTIONS",
    "NODE_PATH",
    "PYTHONPATH",
    "PYTHONSTARTUP",
    "RUBYOPT",
    "RUBYLIB",
    "PERL5OPT",
    "PERL5LIB",
    "BASH_ENV",
    "ENV",
    "ZDOTDIR",
    "PROMPT_COMMAND",
    "IFS",
    "EDITOR",
    "VISUAL",
    "PAGER",
    "BROWSER",
    "AGENT_BROWSER_SESSION",
    "ELECTRON_RUN_AS_NODE",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
    "REQUESTS_CA_BUNDLE",
    "CURL_CA_BUNDLE",
];
const RESERVED_PREFIXES: [&str; 14] = [
    "LD_",
    "DYLD_",
    "GIT_",
    "SSH_",
    "NPM_CONFIG_",
    "MILAGRE_",
    "ANTHROPIC_",
    "OPENAI_",
    "CLAUDE_",
    "CODEX_",
    "GEMINI_",
    "GOOGLE_GENAI_",
    "KIRO_",
    "XDG_",
];

/// `secretNameProblem`: why a name can't hold a secret, or `None`.
pub fn name_problem(name: &str) -> Option<String> {
    let mut chars = name.chars();
    let shaped = name.len() <= 64
        && chars.next().is_some_and(|c| c.is_ascii_uppercase())
        && chars.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
    if !shaped {
        return Some("Use capital letters, digits and underscores, starting with a letter (64 at most).".into());
    }
    let reserved = RESERVED.contains(&name) || RESERVED_PREFIXES.iter().any(|p| name.starts_with(p)) || name.ends_with("_BASE_URL");
    reserved.then(|| format!("{name} is reserved: it changes how programs, Git or agents run."))
}

/// `secretScopeText`: All Projects, the one origin, or how many.
pub fn scope_text(projects: Option<&[String]>) -> String {
    match projects {
        None => ALL_PROJECTS.into(),
        Some([]) => NO_PROJECTS.into(),
        Some([one]) => one.clone(),
        Some(many) => format!("{} Projects", many.len()),
    }
}

/// `secretFlags`.
pub fn flags(ambient: bool, ask_each_use: bool, unattended: bool) -> Vec<&'static str> {
    [(ambient, "In environment"), (ask_each_use, "Asks each use"), (unattended, "Unattended runs")]
        .into_iter()
        .filter_map(|(on, label)| on.then_some(label))
        .collect()
}

pub const UNATTENDED_FLAG: &str = "Unattended runs";

/// `loginHost`: the origin without its scheme.
pub fn login_host(origin: &str) -> String {
    match origin.find("://") {
        Some(at) if origin[..at].chars().all(|c| c.is_ascii_alphabetic()) => origin[at + 3..].to_string(),
        _ => origin.to_string(),
    }
}

/// `loginSite`: the origin a typed address means (`Ok(None)` while empty), or why it can't be one.
pub fn login_site(site: &str) -> Result<Option<String>, &'static str> {
    let text = site.trim();
    if text.is_empty() {
        return Ok(None);
    }
    let has_scheme =
        text.find("://").is_some_and(|at| at > 0 && text[..at].chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c)));
    let full = if has_scheme { text.to_string() } else { format!("https://{text}") };
    let (scheme, rest) = full.split_once("://").ok_or(BAD_SITE)?;
    let scheme = scheme.to_ascii_lowercase();
    let host_port = rest.split(['/', '?', '#']).next().unwrap_or_default().to_ascii_lowercase();
    let host = host_port.split(':').next().unwrap_or_default();
    let valid = !host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    if !valid {
        return Err(BAD_SITE);
    }
    let local = scheme == "http" && (host == "localhost" || host == "127.0.0.1");
    if scheme != "https" && !local {
        return Err(BAD_SITE);
    }
    let port =
        host_port.split_once(':').map(|(_, p)| p).filter(|p| !(scheme == "https" && *p == "443") && !(scheme == "http" && *p == "80"));
    Ok(Some(match port {
        Some(port) => format!("{scheme}://{host}:{port}"),
        None => format!("{scheme}://{host}"),
    }))
}

fn hash_text(text: &str) -> String {
    let mut hash: u32 = 2_166_136_261;
    for c in text.chars() {
        hash = (hash ^ c as u32).wrapping_mul(16_777_619);
    }
    format!("{hash:08X}")[..6].to_string()
}

/// `loginName`: the name a login is saved under.
pub fn login_name(origin: &str, username: &str) -> String {
    let host = login_host(origin);
    let mut slug = String::new();
    for c in host.chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c.to_ascii_uppercase());
        } else if !slug.ends_with('_') {
            slug.push('_');
        }
    }
    let slug: String = slug.trim_matches('_').chars().take(40).collect();
    let slug = if slug.is_empty() { "SITE".to_string() } else { slug };
    format!("LOGIN_{slug}_{}", hash_text(&format!("{origin}\n{username}")))
}
