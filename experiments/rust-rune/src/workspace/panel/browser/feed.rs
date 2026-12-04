//! What the Browser panel offers besides its own tabs, per Chat, as main's `useChatBrowserTargets` and the Chat's
//! ports give it: pages streamed from a browser the agent started, an attached browser or the Chat's computer's own
//! panel; the other browsers on that computer that could be attached; and the servers the Chat started.

use super::address::same_page;

/// Where a streamed page comes from (`BrowserTarget.source`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TargetSource {
    Agent,
    Attached,
    Panel,
}

impl TargetSource {
    /// `SOURCE_LABEL`.
    pub fn label(self) -> &'static str {
        match self {
            TargetSource::Agent => "Agent's browser",
            TargetSource::Attached => "Attached",
            TargetSource::Panel => "Its computer's panel",
        }
    }
}

/// A page in a browser the panel didn't open (`BrowserTarget`).
#[derive(Clone, Debug, PartialEq)]
pub struct BrowserTarget {
    /// `<browser id>:<page id>`.
    pub id: String,
    pub title: String,
    pub url: String,
    pub browser: String,
    pub source: TargetSource,
}

impl BrowserTarget {
    /// The browser the page is in (`targetBrowserId`).
    pub fn browser_id(&self) -> &str {
        self.id.split_once(':').map_or("", |(browser, _)| browser)
    }
}

/// A browser on the Chat's computer that could be attached (`BrowserCandidate`).
#[derive(Clone, Debug, PartialEq)]
pub struct BrowserCandidate {
    pub id: String,
    pub browser: String,
    pub pages: u32,
    pub title: String,
}

/// A server the Chat started, listening on this computer.
#[derive(Clone, Debug, PartialEq)]
pub struct ChatPort {
    pub port: u16,
    pub command: String,
}

impl ChatPort {
    /// `portUrl` for a port on this computer.
    pub fn url(&self) -> String {
        format!("http://localhost:{}", self.port)
    }
}

/// One Chat's list, as the daemon's `browser:list` and the Chat's ports last said.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Feed {
    pub targets: Vec<BrowserTarget>,
    pub others: Vec<BrowserCandidate>,
    pub ports: Vec<ChatPort>,
    pub error: Option<String>,
    /// The browser being attached or detached, which disables the other attach and detach buttons.
    pub attaching: Option<String>,
}

impl Feed {
    /// The streamed pages the tab row shows: not dismissed and not already open as one of the panel's own tabs.
    pub fn shown_targets<'a>(
        &'a self,
        dismissed: &'a std::collections::HashSet<String>,
        own: &'a [String],
    ) -> impl Iterator<Item = &'a BrowserTarget> {
        self.targets
            .iter()
            .filter(move |target| !dismissed.contains(&target.id) && !own.iter().any(|url| same_page(url) == same_page(&target.url)))
    }

    /// The Chat's servers on a blank tab, lowest port first.
    pub fn servers(&self) -> Vec<&ChatPort> {
        let mut servers: Vec<_> = self.ports.iter().collect();
        servers.sort_by_key(|port| port.port);
        servers
    }
}

/// What the panel asks of the daemon, for the data source to send (`browser:attach`, `browser:detach`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FeedRequest {
    Attach { chat: String, browser: String },
    Detach { chat: String, browser: String },
}

/// A fixture Chat's list: an agent's page and an attached browser streamed in, a browser to attach and two servers.
pub fn fixture() -> Feed {
    Feed {
        targets: vec![
            BrowserTarget {
                id: "chrome-1:page-1".into(),
                title: "Checkout · Storybook".into(),
                url: "http://localhost:6006/?path=/story/checkout".into(),
                browser: "Chrome".into(),
                source: TargetSource::Agent,
            },
            BrowserTarget {
                id: "brave-2:page-4".into(),
                title: "Pull requests".into(),
                url: "https://github.com/pulls".into(),
                browser: "Brave".into(),
                source: TargetSource::Attached,
            },
        ],
        others: vec![BrowserCandidate { id: "arc-3".into(), browser: "Arc".into(), pages: 3, title: "Design review".into() }],
        ports: vec![ChatPort { port: 5173, command: "vite --port 5173".into() }, ChatPort { port: 3000, command: "next dev".into() }],
        error: None,
        attaching: None,
    }
}
