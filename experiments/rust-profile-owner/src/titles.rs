//! chat-title.cjs `ChatTitles`: a Chat waiting for a title is named once from its first message, off the profile lock.
use super::*;
use milagre_owner_store::chat_host::{title_from_reply, TitleAsk, TitleWork, TITLE_SYSTEM};

/// `models[provider]({ system, prompt, signal, model })` of `createChatTitleModels`: the model's reply, or nothing.
pub trait TitleModel: Send + Sync {
    fn reply(
        &self,
        provider: &str,
        model: Option<&Value>,
        system: &str,
        prompt: &str,
    ) -> Option<String>;

    /// [`TitleModel::reply`] with Node's `signal`: aborted when the 15 s timeout fires, so a model that can stop its
    /// call (end its process or request) does. A model that ignores it is only no longer waited for, as in Node.
    fn reply_with_signal(
        &self,
        provider: &str,
        model: Option<&Value>,
        system: &str,
        prompt: &str,
        _signal: &TitleSignal,
    ) -> Option<String> {
        self.reply(provider, model, system, prompt)
    }
}

/// An `AbortSignal` for one title model call.
#[derive(Default)]
pub struct TitleSignal {
    aborted: Mutex<bool>,
    changed: std::sync::Condvar,
}

impl TitleSignal {
    pub fn aborted(&self) -> bool {
        *locked(&self.aborted)
    }

    /// Waits up to `timeout` for the abort; returns whether it came.
    pub fn wait(&self, timeout: Duration) -> bool {
        let aborted = locked(&self.aborted);
        *self
            .changed
            .wait_timeout_while(aborted, timeout, |aborted| !*aborted)
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .0
    }

    fn abort(&self) {
        *locked(&self.aborted) = true;
        self.changed.notify_all();
    }
}

/// generateChatTitle's `timeoutMs`.
const TITLE_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Default)]
pub(crate) struct Titles {
    pub(crate) model: std::sync::OnceLock<Arc<dyn TitleModel>>,
    pub(crate) owner: std::sync::OnceLock<std::sync::Weak<Profile>>,
    pub(crate) events: std::sync::OnceLock<milagre_owner_wire::EventSink>,
    running: Mutex<HashSet<(PathBuf, i64)>>,
}

/// chat-title.cjs `modelTitle`: the model's title, or none once `timeout` passed, when its call is aborted.
fn ask_model(model: Arc<dyn TitleModel>, ask: TitleAsk, timeout: Duration) -> Option<String> {
    let (sent, answer) = std::sync::mpsc::channel();
    let signal = Arc::new(TitleSignal::default());
    let call = signal.clone();
    std::thread::spawn(move || {
        let _ = sent.send(model.reply_with_signal(
            &ask.provider,
            ask.model.as_ref(),
            TITLE_SYSTEM,
            &ask.prompt,
            &call,
        ));
    });
    match answer.recv_timeout(timeout) {
        Ok(reply) => title_from_reply(&reply?),
        Err(_) => {
            signal.abort();
            None
        }
    }
}

impl Profile {
    /// `ChatTitles.name` for every Chat a send or a first read left waiting, one naming per Chat at a time.
    pub(super) fn name_chats(&self, core: &mut Core) {
        for (project, session) in std::mem::take(&mut core.naming) {
            let key = (project.clone(), session);
            if !locked(&self.titles.running).insert(key.clone()) {
                continue;
            }
            let model = self.titles.model.get().cloned();
            let (ask, model) = match (core.host.title_work(&project, session), model) {
                (Ok(TitleWork::Ask(ask)), Some(model)) => (ask, model),
                (Ok(TitleWork::Ask(_)), None) => {
                    locked(&self.titles.running).remove(&key);
                    continue;
                }
                (Ok(TitleWork::Settle), _) => {
                    if let Err(error) = core.host.settle_title(&project, session, None) {
                        eprintln!("Milagre couldn't name a chat: {error}");
                    }
                    locked(&self.titles.running).remove(&key);
                    continue;
                }
                (Ok(TitleWork::Nothing), _) => {
                    locked(&self.titles.running).remove(&key);
                    continue;
                }
                (Err(error), _) => {
                    eprintln!("Milagre couldn't name a chat: {error}");
                    locked(&self.titles.running).remove(&key);
                    continue;
                }
            };
            let (Some(owner), Some(events)) = (self.titles.owner.get(), self.titles.events.get())
            else {
                locked(&self.titles.running).remove(&key);
                continue;
            };
            let (owner, events) = (owner.clone(), events.clone());
            std::thread::spawn(move || {
                let title = ask_model(model, ask, TITLE_TIMEOUT);
                let Some(profile) = owner.upgrade() else {
                    return;
                };
                let _ = events.transaction(|publication| {
                    profile.check_owned()?;
                    let mut core = locked(&profile.core);
                    if core.closed {
                        return Ok(());
                    }
                    if let Err(error) = core.host.settle_title(&project, session, title.as_deref())
                    {
                        eprintln!("Milagre couldn't name a chat: {error}");
                    }
                    profile.publish_chat_notices(&mut core, publication)
                });
                locked(&profile.titles.running).remove(&key);
            });
        }
    }

    /// `ChatTitles.resume` on a Project's first read: the Chats a stopped owner left waiting for a title.
    pub(super) fn resume_titles(&self, core: &mut Core, path: &str, state: &Value) {
        if !core.chats_enabled || !core.titles_resumed.insert(PathBuf::from(path)) {
            return;
        }
        let waiting: Vec<i64> = state["sessions"]
            .as_object()
            .into_iter()
            .flat_map(|sessions| sessions.values())
            .filter(|session| jsjson::truthy(session.get("titlePending")))
            .filter_map(|session| session["id"].as_i64())
            .collect();
        if waiting.is_empty() {
            return;
        }
        if let Err(error) = self.admit_chat_project(core, path) {
            eprintln!("Milagre couldn't name a chat: {}", error.message);
            return;
        }
        core.naming.extend(
            waiting
                .into_iter()
                .map(|session| (PathBuf::from(path), session)),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A model that answers only once its call is aborted, and tells when that happened.
    struct Blocking(std::sync::mpsc::SyncSender<()>);
    impl TitleModel for Blocking {
        fn reply(&self, _: &str, _: Option<&Value>, _: &str, _: &str) -> Option<String> {
            unreachable!("the owner passes the signal")
        }
        fn reply_with_signal(
            &self,
            _: &str,
            _: Option<&Value>,
            _: &str,
            _: &str,
            signal: &TitleSignal,
        ) -> Option<String> {
            while !signal.wait(Duration::from_secs(60)) {}
            let _ = self.0.send(());
            Some(r#"{"title":"Too late"}"#.into())
        }
    }

    struct Quick;
    impl TitleModel for Quick {
        fn reply(&self, _: &str, _: Option<&Value>, _: &str, _: &str) -> Option<String> {
            Some(r#"{"title":"Named in time"}"#.into())
        }
    }

    fn ask() -> TitleAsk {
        TitleAsk {
            provider: "claude".into(),
            model: None,
            prompt: "<first_message>\nhi\n</first_message>".into(),
        }
    }

    #[test]
    fn a_title_call_is_aborted_when_its_timeout_fires() {
        let (told, aborted) = std::sync::mpsc::sync_channel(1);
        assert_eq!(
            ask_model(Arc::new(Blocking(told)), ask(), Duration::ZERO),
            None
        );
        aborted
            .recv_timeout(Duration::from_secs(30))
            .expect("the model saw the abort");
        assert_eq!(
            ask_model(Arc::new(Quick), ask(), Duration::from_secs(30)).as_deref(),
            Some("Named in time")
        );
    }
}
