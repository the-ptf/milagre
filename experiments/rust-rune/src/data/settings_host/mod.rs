//! [`MemoryHost`]: the daemon methods Settings pages call (through [`super::DataSource::settings_call`]), answered
//! from memory the way the daemon would, so the fixture's pages read, write and show what they wrote. One file per
//! page, each a [`Handler`] that answers the methods it knows and passes on the rest.

pub mod accounts;
pub mod angelo;
pub mod babysit;
pub mod browser;
pub mod btw;
pub mod computers;
pub mod connectors;
pub mod designs;
pub mod devices;
pub mod documents;
pub mod fleet;
pub mod models;
pub mod page_comments;
pub mod projects;
pub mod pull_requests;
pub mod quick;
pub mod secrets;
pub mod simulators;
pub mod skills;
pub mod today;
pub mod updates;
pub mod usage;
pub mod voice;
pub mod worktrees;

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Waker};

use anyhow::anyhow;
use serde_json::Value;

/// One page's methods: `Some` answer for a method it knows, `None` to pass it on.
pub trait Handler {
    fn call(&mut self, computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>>;
}

/// A call the host received: the computer, the method and its arguments.
#[derive(Clone, Debug, PartialEq)]
pub struct Call {
    pub computer: String,
    pub method: String,
    pub args: Value,
}

#[derive(Debug, Default)]
struct Hosts {
    usage: usage::Host,
    models: models::Host,
    accounts: accounts::Host,
    skills: skills::Host,
    connectors: connectors::Host,
    secrets: secrets::Host,
    browser: browser::Host,
    worktrees: worktrees::Host,
    devices: devices::Host,
    computers: computers::Host,
    projects: projects::Host,
    angelo: angelo::Host,
    babysit: babysit::Host,
    voice: voice::Host,
    simulators: simulators::Host,
    designs: designs::Host,
    pull_requests: pull_requests::Host,
    quick: quick::Host,
    btw: btw::Host,
    documents: documents::Host,
    today: today::Host,
    page_comments: page_comments::Host,
    fleet: fleet::Host,
    updates: updates::Host,
}

#[derive(Debug, Default)]
struct Gate {
    open: bool,
    wakers: Vec<Waker>,
}

/// A held call's wait: ready once its method is released.
pub struct Held {
    gate: Arc<Mutex<Gate>>,
}

impl Future for Held {
    type Output = ();

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        let mut gate = self.gate.lock().unwrap_or_else(|p| p.into_inner());
        if gate.open {
            return Poll::Ready(());
        }
        gate.wakers.push(cx.waker().clone());
        Poll::Pending
    }
}

/// Every page's methods behind one call, and the calls received so far.
#[derive(Debug, Default)]
pub struct MemoryHost {
    hosts: Mutex<Hosts>,
    calls: Mutex<Vec<Call>>,
    held: Mutex<HashMap<String, Arc<Mutex<Gate>>>>,
}

impl MemoryHost {
    /// Calls of `method` wait from now until [`MemoryHost::release`], as a slow daemon's would.
    pub fn hold(&self, method: &str) {
        self.held.lock().unwrap_or_else(|p| p.into_inner()).insert(method.into(), Arc::default());
    }

    /// Lets the held calls of `method` answer, and the next ones answer at once.
    pub fn release(&self, method: &str) {
        let gate = self.held.lock().unwrap_or_else(|p| p.into_inner()).remove(method);
        if let Some(gate) = gate {
            let mut gate = gate.lock().unwrap_or_else(|p| p.into_inner());
            gate.open = true;
            gate.wakers.drain(..).for_each(Waker::wake);
        }
    }

    /// The wait a call of `method` makes before it answers, when the method is held.
    pub fn held(&self, method: &str) -> Option<Held> {
        self.held.lock().unwrap_or_else(|p| p.into_inner()).get(method).map(|gate| Held { gate: gate.clone() })
    }

    /// Answers `method` on `computer` as the page's handler does; a method no page knows is an error. Every call but
    /// a streaming viewer's frame pulls is recorded.
    pub fn call(&self, computer: &str, method: &str, args: Value) -> anyhow::Result<Value> {
        if method != "simulator:frame" {
            self.calls.lock().unwrap_or_else(|p| p.into_inner()).push(Call {
                computer: computer.into(),
                method: method.into(),
                args: args.clone(),
            });
        }
        let mut hosts = self.hosts.lock().unwrap_or_else(|p| p.into_inner());
        let hosts = &mut *hosts;
        let handlers: [&mut dyn Handler; 24] = [
            &mut hosts.updates,
            &mut hosts.usage,
            &mut hosts.models,
            &mut hosts.accounts,
            &mut hosts.skills,
            &mut hosts.connectors,
            &mut hosts.secrets,
            &mut hosts.browser,
            &mut hosts.worktrees,
            &mut hosts.devices,
            &mut hosts.computers,
            &mut hosts.projects,
            &mut hosts.angelo,
            &mut hosts.babysit,
            &mut hosts.voice,
            &mut hosts.simulators,
            &mut hosts.designs,
            &mut hosts.pull_requests,
            &mut hosts.quick,
            &mut hosts.btw,
            &mut hosts.documents,
            &mut hosts.today,
            &mut hosts.page_comments,
            &mut hosts.fleet,
        ];
        for handler in handlers {
            if let Some(answer) = handler.call(computer, method, &args) {
                return answer;
            }
        }
        Err(anyhow!("This computer doesn't know {method}."))
    }

    /// Names the Chats that opened the fixture's PRs, once the fixture's Chats have their ids.
    pub fn set_pull_request_chats(&self, chats: Vec<pull_requests::PrChat>) {
        self.hosts.lock().unwrap_or_else(|p| p.into_inner()).pull_requests.chats = chats;
    }

    /// Angelo's sample tasks, started on the fixture's Chats.
    pub fn set_angelo_chats(&self, chats: &[angelo::TaskChat]) {
        self.hosts.lock().unwrap_or_else(|p| p.into_inner()).angelo.start_on(chats);
    }

    pub fn seed_angelo_thread(&self) {
        self.hosts.lock().unwrap_or_else(|p| p.into_inner()).angelo.sample_thread();
    }

    /// The calls received so far, oldest first.
    pub fn calls(&self) -> Vec<Call> {
        self.calls.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    /// The calls of `method` received so far.
    pub fn calls_of(&self, method: &str) -> Vec<Call> {
        self.calls().into_iter().filter(|call| call.method == method).collect()
    }
}
