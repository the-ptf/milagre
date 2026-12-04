//! `leaseOpenCodeServer`: one running server per program and profile, stopped once nothing has used it for a while.
use super::server::{lock, Launch, Server, ServerError, Signal};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::OnceCell;

struct Entry {
    server: Arc<Server>,
    users: usize,
    started: Arc<OnceCell<Result<(), ServerError>>>,
    idle: Option<tokio::task::JoinHandle<()>>,
}

/// `leaseOpenCodeServer`'s map of running servers, one per program and profile.
#[derive(Clone)]
pub struct Servers {
    entries: Arc<Mutex<HashMap<String, Entry>>>,
    idle: Duration,
}

impl Default for Servers {
    fn default() -> Self {
        Servers::new(Duration::from_secs(30))
    }
}

impl std::fmt::Debug for Servers {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Servers")
            .field("running", &lock(&self.entries).len())
            .finish()
    }
}

/// A server in use; [`Lease::release`] hands it back.
pub struct Lease {
    pub server: Arc<Server>,
    servers: Servers,
    key: String,
    released: bool,
}

impl Lease {
    pub fn release(mut self) {
        self.give_back();
    }

    fn give_back(&mut self) {
        if std::mem::replace(&mut self.released, true) {
            return;
        }
        let mut entries = lock(&self.servers.entries);
        let Some(entry) = entries.get_mut(&self.key) else {
            return;
        };
        if !Arc::ptr_eq(&entry.server, &self.server) {
            return;
        }
        entry.users -= 1;
        if entry.users > 0 || entry.server.exited() {
            return;
        }
        let servers = self.servers.clone();
        let key = self.key.clone();
        let server = self.server.clone();
        let idle = self.servers.idle;
        let runtime = tokio::runtime::Handle::try_current()
            .unwrap_or_else(|_| crate::adapter::runtime().handle().clone());
        entry.idle = Some(runtime.spawn(async move {
            tokio::time::sleep(idle).await;
            let stop = {
                let mut entries = lock(&servers.entries);
                match entries.get(&key) {
                    Some(entry) if Arc::ptr_eq(&entry.server, &server) && entry.users == 0 => {
                        entries.remove(&key);
                        true
                    }
                    _ => false,
                }
            };
            if stop {
                server.stop().await;
            }
        }));
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        self.give_back();
    }
}

impl Servers {
    /// Servers that stop once unused for `idle`.
    pub fn new(idle: Duration) -> Self {
        Servers {
            entries: Arc::default(),
            idle,
        }
    }

    /// The shared server for `launch`, started on first use.
    pub async fn lease(&self, launch: &Launch) -> Result<Lease, ServerError> {
        let key = launch.key();
        let (server, started) = {
            let mut entries = lock(&self.entries);
            let fresh = entries.get(&key).is_none_or(|entry| entry.server.exited());
            if fresh {
                let server = Server::new();
                let (_, mut exits) = server.subscribe();
                let servers = self.clone();
                let watched = server.clone();
                let exit_key = key.clone();
                tokio::spawn(async move {
                    while let Some(signal) = exits.recv().await {
                        if matches!(signal, Signal::Exit { .. }) {
                            let mut entries = lock(&servers.entries);
                            if entries
                                .get(&exit_key)
                                .is_some_and(|entry| Arc::ptr_eq(&entry.server, &watched))
                            {
                                if let Some(entry) = entries.remove(&exit_key) {
                                    if let Some(idle) = entry.idle {
                                        idle.abort();
                                    }
                                }
                            }
                            return;
                        }
                    }
                });
                entries.insert(
                    key.clone(),
                    Entry {
                        server,
                        users: 0,
                        started: Arc::new(OnceCell::new()),
                        idle: None,
                    },
                );
            }
            let entry = entries.get_mut(&key).expect("the entry was just made");
            entry.users += 1;
            if let Some(idle) = entry.idle.take() {
                idle.abort();
            }
            (entry.server.clone(), entry.started.clone())
        };
        let lease = Lease {
            server: server.clone(),
            servers: self.clone(),
            key: key.clone(),
            released: false,
        };
        let outcome = started
            .get_or_init(|| async { server.start(launch).await })
            .await
            .clone();
        if let Err(error) = outcome {
            let mut entries = lock(&self.entries);
            if entries
                .get(&key)
                .is_some_and(|entry| Arc::ptr_eq(&entry.server, &server))
            {
                entries.remove(&key);
            }
            drop(entries);
            lease.release();
            return Err(error);
        }
        Ok(lease)
    }

    /// `stopOpenCodeServers`: stops every server, for an owner shutting down.
    pub async fn stop_all(&self) {
        let servers: Vec<Arc<Server>> = lock(&self.entries)
            .drain()
            .map(|(_, entry)| {
                if let Some(idle) = entry.idle {
                    idle.abort();
                }
                entry.server
            })
            .collect();
        for server in servers {
            server.stop().await;
        }
    }

    pub fn running(&self) -> usize {
        lock(&self.entries).len()
    }
}
