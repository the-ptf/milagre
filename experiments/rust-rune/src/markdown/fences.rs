//! Fence routing: `MarkdownPre` in `apps/desktop/app/src/components/markdown/Markdown.tsx`. A fence whose first info
//! word is `markdown`/`md` renders as markdown, `mermaid` as a diagram, `openui` as generative UI; everything else is
//! a code block, highlighted when [`resolve_code_language`] knows its name (`lib/code-languages.ts`).

use super::stream::is_markdown_fence;
use crate::logic::copy::js;

/// What a fenced block renders as.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FenceKind {
    /// `markdown`, `md`: the same formatting as the answer around it.
    Markdown,
    /// `mermaid`: a diagram (`MermaidBlock`).
    Mermaid,
    /// `openui`: generative UI (`GenerativeUI`).
    GenerativeUi,
    /// Anything else: a code block (`CodeBlock`).
    Code,
}

impl FenceKind {
    /// `isMarkdownFence`, `isMermaidFence`, `isGenuiFence` in `MarkdownPre`'s order.
    pub fn of(info: Option<&str>) -> Self {
        let first = info.map(|info| js::trim(info).split(js::is_space).next().unwrap_or("").to_lowercase());
        if is_markdown_fence(info) {
            FenceKind::Markdown
        } else if info.is_some_and(|info| js::trim(info).eq_ignore_ascii_case("mermaid")) {
            FenceKind::Mermaid
        } else if first.as_deref() == Some("openui") {
            FenceKind::GenerativeUi
        } else {
            FenceKind::Code
        }
    }
}

/// `CODE_LANGUAGES` in `lib/code-languages.ts`: the 40 Shiki language ids the desktop highlights, each with the
/// fence names that mean it. Anything else renders as plain monospace there.
const CODE_LANGUAGES: &[(&str, &[&str])] = &[
    ("typescript", &["ts", "mts", "cts"]),
    ("tsx", &[]),
    ("javascript", &["js", "mjs", "cjs", "node"]),
    ("jsx", &[]),
    ("json", &["json5"]),
    ("jsonc", &[]),
    ("shellscript", &["bash", "sh", "shell", "zsh"]),
    ("shellsession", &["console", "terminal"]),
    ("python", &["py"]),
    ("go", &["golang"]),
    ("rust", &["rs"]),
    ("swift", &[]),
    ("kotlin", &["kt", "kts"]),
    ("java", &[]),
    ("c", &["h"]),
    ("cpp", &["c++", "cc", "cxx", "hpp"]),
    ("csharp", &["cs", "c#"]),
    ("objective-c", &["objc"]),
    ("ruby", &["rb"]),
    ("php", &[]),
    ("css", &[]),
    ("scss", &[]),
    ("html", &["htm"]),
    ("xml", &["svg", "plist"]),
    ("yaml", &["yml"]),
    ("toml", &[]),
    ("ini", &["conf", "properties"]),
    ("sql", &[]),
    ("diff", &["patch"]),
    ("markdown", &["md"]),
    ("docker", &["dockerfile"]),
    ("make", &["makefile"]),
    ("graphql", &["gql"]),
    ("lua", &[]),
    ("dart", &[]),
    ("elixir", &["ex", "exs"]),
    ("zig", &[]),
    ("prisma", &[]),
    ("powershell", &["ps1", "pwsh"]),
    ("vue", &[]),
    ("svelte", &[]),
];

/// `resolveCodeLanguage`: the Shiki language id a fence name means, or `None` for a block the desktop leaves plain.
pub fn resolve_code_language(name: Option<&str>) -> Option<&'static str> {
    let name = name?.to_lowercase();
    CODE_LANGUAGES.iter().find(|(id, aliases)| *id == name || aliases.contains(&name.as_str())).map(|(id, _)| *id)
}

pub(super) const DIFF_FENCE_PREFIX: &str = "milagre-code-";

pub(super) fn original_fence(name: &str) -> &str {
    name.strip_prefix(DIFF_FENCE_PREFIX).filter(|name| matches!(*name, "diff" | "patch")).unwrap_or(name)
}

/// `CodeBlock`'s label: the fence as written in lower case, or `text`.
pub fn code_label(info: Option<&str>) -> String {
    match info.map(str::to_lowercase) {
        Some(label) if !label.is_empty() => label,
        _ => "text".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `code-languages.test.ts`.
    #[test]
    fn fence_names_resolve_to_the_highlighters_language_id() {
        for (name, id) in [
            ("typescript", "typescript"),
            ("ts", "typescript"),
            ("TSX", "tsx"),
            ("sh", "shellscript"),
            ("zsh", "shellscript"),
            ("console", "shellsession"),
            ("yml", "yaml"),
            ("Dockerfile", "docker"),
            ("c++", "cpp"),
            ("patch", "diff"),
        ] {
            assert_eq!(resolve_code_language(Some(name)), Some(id), "{name}");
        }
        for name in [None, Some(""), Some("text"), Some("cobol-2085"), Some("constructor"), Some("__proto__")] {
            assert_eq!(resolve_code_language(name), None, "{name:?}");
        }
    }

    #[test]
    fn fences_route_like_markdown_pre() {
        assert_eq!(FenceKind::of(Some("md")), FenceKind::Markdown);
        assert_eq!(FenceKind::of(Some("Markdown")), FenceKind::Markdown);
        assert_eq!(FenceKind::of(Some(" mermaid ")), FenceKind::Mermaid);
        assert_eq!(FenceKind::of(Some("OpenUI")), FenceKind::GenerativeUi);
        assert_eq!(FenceKind::of(Some("diff")), FenceKind::Code);
        assert_eq!(FenceKind::of(Some("rust")), FenceKind::Code);
        assert_eq!(FenceKind::of(None), FenceKind::Code);
    }

    #[test]
    fn desktop_languages_without_a_local_highlighter_use_the_kit_except_prisma() {
        for (id, _) in CODE_LANGUAGES {
            if !matches!(*id, "ini" | "diff") {
                assert_eq!(rune_kit::syntax::known(id), *id != "prisma", "{id}");
            }
        }
    }

    #[test]
    fn the_label_is_the_fence_in_lower_case_or_text() {
        assert_eq!(code_label(Some("TypeScript")), "typescript");
        assert_eq!(code_label(Some("")), "text");
        assert_eq!(code_label(None), "text");
    }
}
