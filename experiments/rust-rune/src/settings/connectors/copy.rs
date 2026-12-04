//! The Connectors page's words, as main writes them (`connectors.ts`, `linear.ts`, `email.mjs` and the components).

pub const TITLE: &str = "Connectors";
pub const HINT: &str = "Sign in once. Chats on every provider and account you allow use these tools.";
pub const ADD: &str = "Add connector";
pub const TAB_CONNECTORS: &str = "Connectors";
pub const TAB_MCP: &str = "MCP servers";
pub const MILAGRE_MCP: &str = "Milagre MCP";
pub const CUSTOM_MCP: &str = "Custom MCP";
pub const CREATE_MCP_CONFIG: &str = "Create MCP config";
pub const EMPTY_TITLE: &str = "No connectors yet";
pub const EMPTY_BODY: &str = "Give agents your email, Slack, Linear, Notion or any MCP server. You sign in once and every Chat can use it.";
pub const BUILT_IN: &str = "Built in";
pub const GOT_IT: &str = "Got it";
pub const MOVE_HINT: &str = "Everywhere server. Move it to sign in once instead of once per account.";

/// The search titles that live on the MCP servers tab.
pub const MCP_TITLES: [&str; 4] = [TAB_MCP, MILAGRE_MCP, CUSTOM_MCP, CREATE_MCP_CONFIG];
/// The search titles that live in the Linear drawer.
pub const LINEAR_TITLES: [&str; 3] = [LINEAR_TITLE, LINEAR_MOVE_TO_STARTED_TITLE, LINEAR_ADD_WORKSPACE];

pub fn hint_with(computer: &str) -> String {
    format!("{HINT} Sign-ins stay on {computer}.")
}

pub fn browse(count: usize) -> String {
    format!("Browse {count} services")
}

pub fn needs_you(name: &str, app: bool, others: usize) -> String {
    let more = if others > 0 { format!(", and {others} more") } else { String::new() };
    format!("{name} needs you to {}{more}.", if app { "add its app" } else { "sign in" })
}

pub const ACCESS_TITLE: &str = "Agents that can use it";
pub const ACCESS_NONE: &str = "No provider accounts yet. Every account you add gets this connector.";
pub const ACCESS_NOTE: &str = "New accounts get it too. A Chat picks up changes when its next session starts.";
pub const FOR_AGENTS: &str = "For agents";
pub const SIGNING_IN: &str = "Finish signing in in your browser, then come back.";

pub fn needs_app(name: &str) -> String {
    format!("{name} needs an app of its own before Milagre can sign in.")
}

pub fn not_signed_in(name: &str) -> String {
    format!("Milagre isn't signed in to {name}. Agents can't use it until you sign in.")
}

pub fn remove_question(name: &str) -> String {
    format!("Remove {name}? Chats lose its tools and Milagre signs out of it.")
}

pub const MAILBOXES: &str = "Mailboxes";
pub const ADD_MAILBOX: &str = "Add mailbox";

pub const LINEAR_TITLE: &str = "Linear";
pub const LINEAR_HINT: &str =
    "Start chats from Linear issues and see each Worktree's issue. Choose which accounts get its tools in Connectors.";
pub const LINEAR_CONNECTING: &str = "Finish signing in to Linear in your browser.";
pub const LINEAR_MOVE_TO_STARTED_TITLE: &str = "Move issues to In Progress";
pub const LINEAR_MOVE_TO_STARTED_HINT: &str =
    "When a chat starts from an issue that hasn't started yet, move it to its team's first started status.";
pub const LINEAR_ADD_WORKSPACE: &str = "Add workspace";
pub const LINEAR_ADD_WORKSPACE_HINT: &str =
    "Opens a Linear sign-in of its own, so you can use another account. Signing in to a workspace already here signs it in again.";
pub const LINEAR_CONNECTING_WINDOW: &str = "Finish signing in in the Linear window, or use your browser instead.";
pub const LINEAR_USE_BROWSER: &str = "Use my browser instead";
pub const LINEAR_SIGN_IN_REPLACED: &str = "Replaced by a newer Linear sign-in.";

pub fn linear_read_only() -> &'static str {
    "Can't move issues yet. Sign in to this workspace again with Add workspace to allow it."
}

pub const BUILT_IN_EMAIL: &str = "Agents read sign-in codes and links from your inbox. Read-only.";
pub const BUILT_IN_LINEAR: &str = "Start Chats from issues, show issues on Worktrees and give agents Linear tools.";
pub const CUSTOM_DESCRIPTION: &str = "Any MCP server, by its https address or the command that starts it.";
pub const NAME_HINT: &str = "Name each workspace, like Slack company A. Agents see it with the tools.";
pub const LINEAR_SETUP: &str = "Linear signs in with Milagre's own Linear app: Chats can start from issues, Worktrees show their issue, Routines follow Linear, and agents get its tools.";
pub const LINEAR_MCP_INSTEAD: &str = "Use Linear's MCP server instead";
pub const COMMAND_HINT: &str = "Runs once on the computer for every Chat, and stops when no Chat has used it for a while.";
pub const ARGS_HINT: &str = "One per line.";
pub const EXTRAS: &str = "Headers and OAuth app (optional)";
pub const EXTRAS_APP: &str =
    "Only for a server that can't register Milagre by itself: the client ID and secret of the app you made for it.";

pub fn browser_sign_in(name: &str) -> String {
    format!("Your browser opens to sign in to {name}. Choose the account and the access to allow.")
}

pub const EMAIL_APP_PASSWORD_HINT: &str = "Use an app password, not your account password. Milagre signs in over IMAP, reads only recent messages when an agent asks, and never marks them read.";
pub const EMAIL_CONFIGURE_LABEL: &str = "Configure for me";
pub const EMAIL_CONFIGURE_HINT: &str =
    "An agent opens your provider's app password page, makes one for Milagre and connects the mailbox. You sign in and paste the password.";

/// `guessImapHost` and `appPasswordLink`: a known provider's IMAP server and app password page, by the address.
pub fn email_provider(address: &str) -> (String, Option<(&'static str, &'static str)>) {
    let Some((_, domain)) = address.trim().rsplit_once('@') else { return (String::new(), None) };
    let domain = domain.trim().to_lowercase();
    if domain.is_empty() {
        return (String::new(), None);
    }
    let known: &[(&[&str], &str, &str, Option<&str>)] = &[
        (&["gmail.com", "googlemail.com"], "imap.gmail.com", "Google", Some("https://myaccount.google.com/apppasswords")),
        (&["icloud.com", "me.com", "mac.com"], "imap.mail.me.com", "Apple", Some("https://support.apple.com/en-us/102654")),
        (&["fastmail.com", "fastmail.fm", "messagingengine.com"], "imap.fastmail.com", "Fastmail", None),
        (&["ymail.com"], "imap.mail.yahoo.com", "Yahoo", Some("https://login.yahoo.com/myaccount/security/app-password")),
        (&["aol.com"], "imap.aol.com", "AOL", None),
        (&["zoho.com", "zoho.eu", "zohomail.com", "zohomail.eu"], "imap.zoho.com", "Zoho", None),
    ];
    let yahoo = domain.starts_with("yahoo.");
    let found = known.iter().find(|(domains, _, name, _)| domains.contains(&domain.as_str()) || (yahoo && *name == "Yahoo"));
    match found {
        Some((_, host, name, url)) => (host.to_string(), url.map(|u| (*name, u))),
        None => (format!("imap.{domain}"), None),
    }
}

pub fn submit_label(preset: Option<&super::catalog::Preset>, command_kind: bool, linear_mcp: bool) -> &'static str {
    match preset {
        Some(p) if p.auth == "email" => "Add mailbox",
        Some(p) if p.id == "linear" && !linear_mcp => "Sign in to Linear",
        Some(p) if p.auth == "token" || p.auth == "command" => "Add connector",
        None if command_kind => "Add connector",
        _ => "Add and sign in",
    }
}

pub const MCP_INTRO: &str = "MCP servers that each account’s own config, Projects and plugins load on";
pub const MCP_NEEDS_SIGN_IN: &str = "Needs sign-in";
pub const MCP_YOUR_SERVERS: &str = "Your servers";
pub const MCP_OUTSIDE: &str = "Set up outside Milagre";
pub const MCP_OUTSIDE_NOTE: &str = "Set up outside Milagre. Turn them on or off here; change them where they live.";
pub const MCP_EMPTY_TITLE: &str = "No MCP servers in your accounts";
pub const MCP_EMPTY_BODY: &str = "Add servers in Connectors.";

pub const LOCAL_INTRO: &str =
    "Connect your local tools to Milagre. Choose which Projects, Designs and Connectors each app can use when you enable it.";
pub const LOCAL_LOADING: &str = "Loading client settings…";
pub const LOCAL_FOOTER: &str = "Enabled clients are set up when Milagre starts. Restart a client after enabling it; scope changes apply at once. Access stays on the computer running Milagre.";
pub const LOCAL_CUSTOM_INTRO: &str = "For another app, create a scoped connection and copy its configuration.";
pub const LOCAL_COPY_NOW: &str = "Copy this configuration now. The credential is available only once.";
pub const LOCAL_WRITE: &str = "Allow creating Worktrees and Chats and starting tasks";
