//! `git:changes`, `git:history`, `git:diff-files` and `git:diff-file` (git-ipc.cjs) in the folders of Projects open here
//! and of recent ones. Git runs outside the host's lock, so a slow repository holds nothing else up.
use super::*;
use milagre_git_read::GitReader;

pub(super) const METHODS: &[&str] = milagre_git_read::METHODS;

/// A reader per folder: each keeps the branch lists and commit stats it already read.
pub(super) type Readers = Mutex<HashMap<PathBuf, Arc<GitReader>>>;

impl Profile {
    pub(super) fn git_read(&self, method: &str, args: &[Value]) -> RpcResult {
        let request = match args.first() {
            None | Some(Value::Null) => json!({}),
            Some(request) => request.clone(),
        };
        let folder = self.chat_folder(&request["cwd"])?;
        let reader = {
            let mut readers = locked(&self.git_readers);
            readers.retain(|folder, _| folder.is_dir());
            match readers.get(&folder) {
                Some(reader) => reader.clone(),
                None => {
                    let reader = Arc::new(
                        GitReader::new([folder.clone()])
                            .map_err(|error| failed(error.message))?
                            .with_github("gh"),
                    );
                    readers.insert(folder, reader.clone());
                    reader
                }
            }
        };
        self.runtime
            .block_on(reader.call(method, request))
            .map_err(|error| failed(error.message))
    }

    /// git-ipc.cjs `folder`: a Worktree of a Project open here or a recent Project's folder, by its real path.
    fn chat_folder(&self, cwd: &Value) -> Result<PathBuf, RpcError> {
        let cwd = cwd
            .as_str()
            .filter(|cwd| Path::new(cwd).is_absolute())
            .ok_or_else(|| failed("The chat's folder must be an absolute path."))?;
        let mut known: Vec<String> = self
            .recent()?
            .iter()
            .filter_map(|entry| entry["path"].as_str().map(str::to_owned))
            .collect();
        {
            let mut core = locked(&self.core);
            for project in core.order.clone() {
                if let Some(loaded) = core.loaded.get(&project) {
                    known.extend(paths(loaded.worktrees.iter()));
                }
                if core.host.states.has(&project) {
                    let state = core.host.states.get(&project).map_err(store)?;
                    let worktrees = state.rest.get("worktrees").and_then(Value::as_object);
                    known.extend(paths(worktrees.into_iter().flat_map(Map::values)));
                }
            }
        }
        self.contained(Path::new(cwd))
            .filter(|real| {
                known
                    .iter()
                    .any(|item| std::fs::canonicalize(item).is_ok_and(|item| item == *real))
            })
            .ok_or_else(|| failed("This folder isn't one of the open project's chats."))
    }
}

fn paths<'a>(worktrees: impl Iterator<Item = &'a Value>) -> impl Iterator<Item = String> {
    worktrees
        .filter_map(|worktree| worktree["path"].as_str().map(str::to_owned))
        .collect::<Vec<_>>()
        .into_iter()
}
