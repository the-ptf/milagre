# Links

Who may edit which Worktree when Projects are linked: Delegation across canvas Links, shared Chats in Named Links, and existing Worktrees adopted into one shared Chat.

## One agent edits a Worktree

When a Chat in X wants changes in a linked Worktree Y, it sends a Delegation that Y's own agent carries out. X's agent can read Y but never writes to it. So two agents never edit the same files at once, approvals and history stay in Y's Chat, and the agent that already knows Y does the work.

- Changes in Y are asynchronous. X learns the outcome from a Delegation report, or from a Negotiation when both sides must agree.
- Reads of the other side go through Milagre's read-only query tools, not the agent's own file permissions, which Codex's sandbox limits.
- A Delegation inside one Project makes the target a Subchat of the sender.
- The first Delegation a Chat sends to another computer asks the user in that Chat, whatever its permission mode: the card names the computer and the target. Always allow remembers that computer for the Chat; Allow covers one send. A Delegation to a Chat in a higher mode there asks for that mode instead.
- A Delegation to a new Chat may name its provider and model (`delegate` `provider`, `model`), so a Claude Chat can hand work to OpenCode and still get the report back. The receiving computer checks the choice against its own models and picks the recommended one when no model is named; an existing Chat keeps its own provider. A host that predates the field refuses the Delegation instead of starting the wrong agent.

Rejected: giving X's agent write access to Y (two agents in one Worktree, and Y's Chats keep no record of the change); allowing both case by case (every request reopens "who edits?").

The shared Chats below are the only exception, and each owns its Worktrees outright.

## Links to another computer

A canvas Link may join a Worktree here with a Worktree, or a whole Project, on a paired computer in the Fleet. The other end carries `host`, that computer's global hostId (the one every peer and the phone see), with its registry id and absolute path there; never a `<computerId>|` qualified key, which differs per viewer.

- At least one end is on the computer that stores the Link, and only that computer has it: the other computer doesn't learn about it. `canvas:link-add` and `canvas:link-restore` refuse a `host` that isn't a paired computer. Removing the computer drops its Links, and an Always allow given on one of them stops applying; the daemon also hands Core every paired host once `computers.json` is read and after each change, so a Link to a computer unpaired while Milagre was down goes on the next start instead of coming back if that computer is paired again. A paired computer that is offline, or hidden while the Fleet is paused, keeps its Links.
- The remote end can't be checked here, so pruning and the registry keep it while the local end stays valid. The same `project_id` on two computers is two Projects.
- The registry file keeps these Links in `remoteLinks`, apart from `links`, and moves one found in `links` there on its next write. A Milagre from before Fleet Links reads only `links`: it would ignore `host`, prune the Link, or take a remote end for a local Worktree with the same id and path and pass the Shared Chat gate. Rolled back, it never sees them, and its first registry write drops them.
- The agent sees the remote side in `linked_overview` and `<linked_worktrees>` as `<folder> on <computer>` with its qualified Worktree key. Reads of it (`read_linked_file`, `linked_git`, `search_linked_files`, `read_linked_chat`) are refused with that key: work there goes through `delegate`, which routes it to the other computer. Always allow on the Link lets the Chat holding it delegate to that Worktree without the per-computer approval card (a new Worktree there still asks); Delegating to other computers must still be on.
- The canvas and Shared Chat leave these Links out: a shared Chat adopts Worktrees on one computer.

## Named Links

A Named Link is an ordered set of two or more Projects. Its Chats have one transcript and one provider session, saved in the runtime profile. Each Chat works in one folder that holds a link per member Project, named after the Project (with its position added only when two members share a name). A member starts as its main checkout, read-only; the agent's first change there goes through `link_worktree_create`, which makes the Chat's Worktree in that Project and points the link at it. Every member Worktree of one Chat gets the same branch name, so one change across repositories reads as one branch. Sending again, restarting or handing over reuses that set.

- Opening a folder that holds repositories, or one with a `.code-workspace` file (its listed folders count even outside the folder), offers to add them as Projects in one Named Link, named after the workspace file or the folder. Desktop and phone share the rule and copy in `@milagre/shared/project-list`.
- The Chat may edit all of its own Worktrees under its permission mode. Canvas-linked Worktrees outside its set keep the read-only and Delegation rules.
- A Link Chat (Named Link or shared) works like a Project Chat across its members. Where a feature needs one Project, the Chat names a member:
  - Heartbeats target the Link Chat itself. Routine tools take `projectPath`, which must be one of the Link's Projects; `routine_create` requires it, because each Run starts a new Chat in that Project, so a Run Chat (hidden or not) always lives in a Project, never in the Link. A beat stops reaching the Chat once the Link changes Chat mode or returns to separate Chats.
  - Secrets reach it when scoped to a member Project it owns a Worktree in, plus `all` ones ([secrets](secrets.md)).
  - Validation runs each member Worktree the Chat owns whose Project has validation commands, one note per Worktree. After a task it runs only the members whose Project has "Run after each task" on.
  - A new Chat can start from a GitHub issue of any member Project (lists are merged) or a Linear issue.
  - In a Named Link, a Subchat is a new session of the same Link that borrows its parent's member Worktrees instead of making its own. A Shared Chat on the canvas can't start one: it is the only Chat of its adopted Worktrees, and switching back to separate Chats moves exactly that one. A borrowed Worktree never counts as the Subchat's own (secrets, ownership), and Escalations wake the parent as in a Project. Starting a Subchat and releasing a Chat's Worktrees run one at a time per Link, so a Subchat never borrows a Worktree that is being removed.
  - Archiving a Done Link Chat removes its clean member Worktrees, except ones another live session of the Link still uses. A borrowed Worktree goes when its last borrower is archived after its owner, whether that archive is by hand or Done. Removal waits for the archived Chat to stop and is skipped when it doesn't. Adopted (shared Chat on canvas) Worktrees are never removed.
  - A Link Chat's messages can't be edited yet: `chat:edit` refuses a Link Chat before it stops or rewinds anything.
  - It sends and receives Delegations and Negotiations. A Delegation to a Worktree a Link Chat owns must name that Link Chat (`chat` is its ref): the Worktree belongs to that Chat, so `chat: "new"` there is refused with the Link Chat's ref, on this computer and from another one.
- Renaming or changing members affects only Chats started afterwards; a Chat's own set never changes. An unavailable member can still be removed.
- The daemon owns every member repository and records preparation before any Git change. Partial preparation never starts a provider. A missing member blocks new turns without deleting the transcript or shrinking membership.
- A Named Link's Chats design with one member's design system, chosen in its settings (the first member by default); see [designs](designs.md).
- Named Link metadata is stored apart from canvas edges, and neither creates the other. A shared Chat uses an explicit Link scope, never an arbitrary member as owner. Git operations always target an explicitly chosen member Worktree.
- PR actions verify that the selected member Worktree's current branch still has the requested open PR, including when a device sends a queued action after reconnecting. The action starts in an idle Chat and identifies the Worktree in the agent's prompt. Babysit PRs uses the same setting as standalone Chats. Before a Run can fix or push, the host must match the watched PR URL to exactly one member Worktree on the PR's branch. Otherwise the Run reports only.
- Project reconciliation must never create a second editable Chat in a shared Chat's Worktree.
- A Named Link can carry Documents (Notion pages). Every Chat of the link, old and new, gets them from its next turn on top of its own, and removing one removes it everywhere. Canvas Links don't carry Documents, and a Delegation doesn't pass them: the sender cites the URL in its message. See [connectors](connectors.md#documents).

## Shared Chat on existing Worktrees

On a Worktree-to-Worktree canvas Link, the user can pick Shared Chat (desktop or phone, or when desktop creates the Link). Separate Chats stay the default.

- The shared Chat adopts the two existing isolated Worktrees, one per Project, through the same Link scope, store, aliases and access roots. It creates no branches, moves no files, reruns no setup and merges no transcripts. Main checkouts, whole-Project Links and two Worktrees of one Project have no sharing action.
- Earlier Chats in either Worktree stay readable under their own identity and become permanently read-only: no new turns, no Heartbeats, no Undo or Redo (the host refuses restores, even from previews taken before). Both canvas cards open the shared Chat, which has a new provider session and task list.
- One permission mode covers both Worktrees, Ask at first, saved on the host. A stale or arbitrary `permissionMode` on a send can't raise it.
- Transfer refuses while there are active turns, background tasks, queued messages, pending resumptions or an active Heartbeat, including Babysit PR.
- Ownership changes are saved before Project reconciliation, in both directions, so an interrupted switch is finished by retrying (the canvas shows Finish switching). An interrupted adoption blocks provider start meanwhile.
- Switching back keeps the shared conversation read-only and starts new separate Chats; old provider sessions never reactivate. A Link returns to separate Chats before it can be removed.
- Adopted groups are not Named Links: their Worktrees aren't disposable, even when clean, so they can't be deleted as one.
- Read-only governs the Chat and its agent. A user's Terminal in that Worktree is still a manual editing surface, not a sandbox.
