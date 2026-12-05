//! Messages that exercise every rule of the transcript's markdown, for the `md-*` snapshot scenes and the tests.
//! The rich answer and the diagram and generative UI replies are the GPUI port's (`workspace/chat/fixture.rs`,
//! `genui/fixture.rs`), so the two ports draw the same text.

use super::live::Live;
use crate::app::State;
use crate::workspace::model::TranscriptItem;

/// `LONG_ANSWERS[4]` in the GPUI fixture: headings, a table, a list, file chips, a TypeScript block, a quote, a link.
pub const RICH: &str = r#"## Why the intro hangs on Linux

The star layer waits for `transitionend`, which some compositors never send. The fix is in `apps/desktop/app/src/intro/Dawn.tsx:42`, with the timing in `src/theme/metrics.rs`; `npm test` covers it.

### What fires where

| Platform | Fires `transitionend` | Fallback needed |
| -------- | --------------------- | --------------- |
| macOS    | yes                   | no              |
| Windows  | yes                   | no              |
| Linux    | sometimes             | yes             |

1. Start a **1.2 s** timer when the star mounts.
2. Clear it when `transitionend` arrives first.
3. Call `onReady` from whichever comes first.

```ts
useEffect(() => {
  const fallback = window.setTimeout(onReady, 1200); // compositors that never fire it
  node?.addEventListener("transitionend", onReady, { once: true });
  return () => window.clearTimeout(fallback);
}, [onReady]);
```

> Wayland needs a check by hand: the test runner uses X11.

See [the compositor notes](https://milagre.cloud/design) for the rest."#;

/// Inline kinds, raw HTML, an image, a nested markdown fence, a diff, a language Rune spells differently, math.
pub const KINDS: &str = r#"Text can be **strong**, _emphasised_, ~~struck~~ and `inline`, with a [web link](https://example.com) and a [file link](/Users/you/Code/app/README.md).

Raw <b>HTML</b> stays text, and an image is a link: ![the build graph](https://example.com/graph.png)

- A list item
  - nested, with `src/lib.rs:7`
- [x] a finished task

```diff
-const timeout = 5000;
+const timeout = 15000;
```

```ini
[server]
port = 8080 ; the dev port
```

```md
A **markdown** fence renders as markdown.
```

```cobol
DISPLAY 'plain text, no grammar'.
```

Euler: $e^{i\pi} + 1 = 0$

---

That's all."#;

/// Headings at every level, wrapped prose with inline code (one chip opening a line), a quote and a rule.
pub const BLOCKS: &str = r#"# Release notes

The relay now reconnects on its own, so a phone that sleeps through a deploy picks up where it left off; `session:closed` still ends the pairing, and `reconnect()` waits a second before each retry so a busy host has room to answer.

`chip.rs` opens this line, and the text after it runs on long enough to wrap onto a second line below the first.

## Second level

Text under the second level.

### Third level

Text under the third level.

#### Fourth level

Text under the fourth level.

> A quote that runs long enough to wrap onto a second line, with `code` inside it so its pitch shows too.

---

The last line, with a [link](https://example.com)."#;

/// Bullets, nested bullets, numbers past nine, nested numbers and tasks.
pub const LISTS: &str = r#"Bullets:

- First bullet
- Second bullet with `code` in it
  - Nested bullet
    - Deeper bullet
- Third bullet

Numbers:

1. One
2. Two, with `npm test` in it
   1. Nested one
   2. Nested two
3. Three

Tasks:

- [ ] An open task
- [x] A finished task

Ten steps:

8. Eight
9. Nine
10. Ten"#;

const FLOWCHART: &str = "```mermaid
flowchart LR
  A[Message] --> B{Fence?}
  B -->|mermaid| C[Diagram]
  B -->|openui| D[Components]
  B -->|other| E[Code block]
  C --> F((Transcript))
  D --> F
  E --> F
```";

const SEQUENCE: &str = "```mermaid
sequenceDiagram
  participant U as User
  participant H as Host
  participant A as Agent
  U->>H: Send message
  H->>A: Start turn
  A-->>H: Stream reply
  H-->>U: Render blocks
```";

const PIE: &str = "```mermaid
pie title Where the time went
  \"Parsing\" : 12
  \"Layout\" : 31
  \"Drawing\" : 57
```";

const STATE: &str = "```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Running: send
  Running --> Idle: done
  Running --> Failed: error
  Failed --> Idle: retry
```";

const BROKEN: &str = "```mermaid
flowchart LR
  A[Start --> B
```";

const UNKNOWN: &str = "```mermaid
not-a-diagram
  A --> B
```";

/// The GPUI port's generative UI reply: every component.
pub const GENUI: &str = "```openui
root = Stack([title, summary, note, prs, progress, bars, trend, actions])
title = Heading(\"Three PRs are waiting on you\")
summary = KeyValue([[\"Open\", \"3\"], [\"Failing CI\", \"1\"], [\"Oldest\", \"4 days\"]])
note = Callout(\"One check is red on #390.\", \"warning\", \"Heads up\")
prs = Table([\"PR\", \"Author\", \"CI\"], [[\"#403 Worktree link line\", \"alex\", \"green\"], [\"#390 Sidebar Links\", \"alex\", \"red\"], [\"#388 Archive progress\", \"sam\", \"green\"]])
progress = Progress(\"Reviewed\", 0.66)
bars = BarChart([\"Mon\", \"Tue\", \"Wed\", \"Thu\", \"Fri\"], [4, 7, 12, 9, 15], \"Merged PRs\")
trend = LineChart([\"Mon\", \"Tue\", \"Wed\", \"Thu\", \"Fri\"], [3, 2, 4, 1, 1], \"Failing checks\")
actions = Stack([approve, later], \"row\")
approve = Button(\"Merge the green ones\", Action([@ToAssistant(\"Merge the PRs whose CI is green\")]))
later = Button(\"Later\", Action([@ToAssistant(\"Not now\")]), \"secondary\")
```";

/// Callouts in every tone.
pub const SMALL: &str = "```openui
root = Stack([Callout(\"Tests pass on macOS.\", \"success\"), Callout(\"The Linux job was cancelled.\", \"danger\", \"CI\"), Callout(\"A plain note.\")])
```";

/// A finished `openui` block with no root: shown as code.
pub const ROOTLESS: &str = "```openui\ntitle = Heading(\"No root here\")\n```";

/// A user's message with a skill, a file, a Chat, a computer and an image.
pub const PROMPT: &str = "/review-pr check @src/markdown/mod.rs against @chat:12 on @computer:Studio, see [Image #1]";

/// A PR description in GitHub's HTML subset.
pub const PR_HTML: &str = "<!-- template -->\n## Summary\n\nFixes the <b>intro</b> on <code>Linux</code>.\n\n<details>\n<summary>Screenshots</summary>\n\n<img src=\"https://github.com/user-attachments/assets/0d6e1f3a-1b2c-4d5e-8f90-a1b2c3d4e5f6\" width=\"300\">\n\n</details>\n\n- [x] Tests";

/// A reply caught mid-stream: the text drawn, then the text as it last held still (a line shorter).
pub const STREAMING: (&str, &str) = (
    "Here is the fix, so far:\n\n```ts\nconst fallback = window.setTimeout(onReady, 1200);\nnode?.addEventListener(\"transitionend\", onReady);\nreturn () => window.clear",
    "Here is the fix, so far:\n\n```ts\nconst fallback = window.setTimeout(onReady, 1200);\nnode?.addEventListener(\"transi",
);

/// Shows the transcript `kind` in the open Chat, the panel closed so the column is wide.
fn show(s: &mut State, kind: &str, running: bool) {
    s.model.edit_chat(|chat| {
        chat.items = transcript(kind);
        chat.running = running;
    });
    s.layout.details_open = false;
}

/// Scene `md`: the rich answer.
pub fn rich(s: &mut State) {
    show(s, "rich", false);
}

/// Scene `md-kinds`: inline kinds, HTML, images, nested markdown, diff, ini, plain code, math.
pub fn kinds(s: &mut State) {
    show(s, "kinds", false);
}

/// Scene `md-blocks`: headings, wrapped prose with inline code, a quote and a rule.
pub fn blocks(s: &mut State) {
    show(s, "blocks", false);
}

/// Scene `md-lists`: bullets, numbers and tasks, nested.
pub fn lists(s: &mut State) {
    show(s, "lists", false);
}

/// Scene `md-diagrams`: four diagrams that draw and two that do not.
pub fn diagrams(s: &mut State) {
    show(s, "diagrams", false);
}

/// Scene `md-genui`: every generative UI component, callouts, a rootless block.
pub fn genui(s: &mut State) {
    show(s, "genui", false);
}

/// Scene `md-prompts`: the user's messages with chips.
pub fn prompts(s: &mut State) {
    show(s, "prompts", false);
}

/// Scene `md-streaming`: a reply caught mid-stream, its code highlighted up to the last pause.
pub fn streaming(s: &mut State) {
    show(s, "streaming", true);
    s.markdown.live = Some(Live::frozen(3, STREAMING.0, STREAMING.1));
}

fn reply(intro: &str, blocks: &[&str]) -> TranscriptItem {
    let mut text = intro.to_string();
    for block in blocks {
        text.push_str("\n\n");
        text.push_str(block);
    }
    TranscriptItem::Assistant(text)
}

/// The transcript of a scene: `rich`, `kinds`, `blocks`, `lists`, `diagrams`, `genui`, `prompts` or `streaming`.
pub fn transcript(kind: &str) -> Vec<TranscriptItem> {
    let ask = |text: &str| TranscriptItem::User(text.to_string());
    match kind {
        "kinds" => vec![ask("Show me every kind of text."), TranscriptItem::Assistant(KINDS.into())],
        "blocks" => vec![ask("Show me every kind of block."), TranscriptItem::Assistant(BLOCKS.into())],
        "lists" => vec![ask("Show me every kind of list."), TranscriptItem::Assistant(LISTS.into())],
        "diagrams" => vec![
            ask("Draw how a reply is routed."),
            reply("Each fence picks its renderer:", &[FLOWCHART]),
            reply("And the exchange behind a send:", &[SEQUENCE, PIE]),
            reply("States, and two that do not draw:", &[STATE, BROKEN, UNKNOWN]),
        ],
        "diagram" => vec![
            ask("Draw how a reply is routed."),
            reply("Each fence picks its renderer:", &[FLOWCHART]),
            reply("This one does not draw:", &[UNKNOWN]),
        ],
        "genui" => vec![
            ask("What is waiting on me?"),
            reply("Three pull requests need you. The table has the detail:", &[GENUI]),
            reply("Short notes read as callouts, and a block with no root shows as code:", &[SMALL, ROOTLESS]),
        ],
        "prompts" => vec![ask(PROMPT), TranscriptItem::Assistant("On it.".into()), ask("/simplify @README.md")],
        "streaming" => vec![
            ask("Fix the intro on Linux."),
            TranscriptItem::Assistant(RICH.into()),
            ask("Now the fallback."),
            TranscriptItem::Assistant(STREAMING.0.into()),
        ],
        _ => vec![ask("Why does the intro hang on Linux?"), TranscriptItem::Assistant(RICH.into())],
    }
}
