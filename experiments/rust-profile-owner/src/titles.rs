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

fn ask_model(model: Arc<dyn TitleModel>, ask: TitleAsk) -> Option<String> {
    let (sent, answer) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ =
            sent.send(model.reply(&ask.provider, ask.model.as_ref(), TITLE_SYSTEM, &ask.prompt));
    });
    let reply = answer.recv_timeout(TITLE_TIMEOUT).ok().flatten()?;
    title_from_reply(&reply)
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
                let title = ask_model(model, ask);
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
