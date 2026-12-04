//! [`MemoryHost`]: the daemon methods Settings pages call (through [`super::DataSource::settings_call`]), answered
//! from memory the way the daemon would, so the fixture's pages read, write and show what they wrote. One file per
//! page, each a [`Handler`] that answers the methods it knows and passes on the rest.

pub mod accounts;
pub mod angelo;
pub mod browser;
pub mod computers;
pub mod connectors;
pub mod devices;
pub mod models;
pub mod projects;
pub mod secrets;
pub mod skills;
pub mod usage;
pub mod voice;
pub mod worktrees;

use std::sync::Mutex;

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
    voice: voice::Host,
}

/// Every page's methods behind one call, and the calls received so far.
#[derive(Debug, Default)]
pub struct MemoryHost {
    hosts: Mutex<Hosts>,
    calls: Mutex<Vec<Call>>,
}

impl MemoryHost {
    /// Answers `method` on `computer` as the page's handler does; a method no page knows is an error.
    pub fn call(&self, computer: &str, method: &str, args: Value) -> anyhow::Result<Value> {
        self.calls.lock().unwrap_or_else(|p| p.into_inner()).push(Call {
            computer: computer.into(),
            method: method.into(),
            args: args.clone(),
        });
        let mut hosts = self.hosts.lock().unwrap_or_else(|p| p.into_inner());
        let hosts = &mut *hosts;
        let handlers: [&mut dyn Handler; 13] = [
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
            &mut hosts.voice,
        ];
        for handler in handlers {
            if let Some(answer) = handler.call(computer, method, &args) {
                return answer;
            }
        }
        Err(anyhow!("This computer doesn't know {method}."))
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
