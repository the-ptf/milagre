//! checkpoint-files.cjs `ARTIFACT`, `SECRET_NAME` and `secretContent`: what a checkpoint never copies.

const ARTIFACTS: &[&str] = &[
    ".git",
    ".milagre",
    "node_modules",
    "dist",
    "build",
    "coverage",
    ".next",
    ".expo",
    ".cache",
    ".ssh",
    ".aws",
    ".gnupg",
    ".kube",
    ".private_keys",
    "secrets",
    "credentials",
];

/// `ARTIFACT`: a build, dependency, credential or Milagre folder anywhere on the path.
pub fn artifact(name: &str) -> bool {
    name.split('/').any(|part| {
        ARTIFACTS.contains(&part)
            || part
                .strip_prefix(".milagre-restore-")
                .is_some_and(|rest| !rest.is_empty())
    })
}

fn dotted_rest(rest: &str) -> bool {
    rest.is_empty() || rest.starts_with('.')
}

/// `SECRET_NAME` (case-insensitive): a credential file's name, from the start or after any `/`.
pub fn secret_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let starts = std::iter::once(0).chain(lower.match_indices('/').map(|(index, _)| index + 1));
    for start in starts {
        let rest = &lower[start..];
        if [".npmrc", ".pypirc", ".netrc", ".pgpass", ".git-credentials"].contains(&rest) {
            return true;
        }
        for prefix in [".env", "credentials", "secrets", "secret"] {
            if rest.strip_prefix(prefix).is_some_and(dotted_rest) {
                return true;
            }
        }
        if let Some(key) = rest.strip_prefix("id_") {
            for kind in ["rsa", "dsa", "ecdsa", "ed25519"] {
                if key.strip_prefix(kind).is_some_and(dotted_rest) {
                    return true;
                }
            }
        }
        if !rest.contains('/') {
            for extension in ["pem", "key", "p12", "pfx", "keystore"] {
                if let Some(stem) = rest
                    .strip_suffix(extension)
                    .and_then(|stem| stem.strip_suffix('.'))
                {
                    if !stem.is_empty() {
                        return true;
                    }
                }
            }
        }
    }
    false
}

fn word(byte: Option<&u8>) -> bool {
    byte.is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_')
}

/// `secretContent`: a private key block or a GitHub, AWS, OpenAI or Anthropic token in the file.
pub fn secret_content(bytes: &[u8]) -> bool {
    let text = String::from_utf8_lossy(bytes);
    let text = text.as_bytes();
    let begin = b"-----BEGIN ";
    let tail = b"PRIVATE KEY-----";
    for start in memchr_all(text, begin) {
        let from = start + begin.len();
        let run = text[from..]
            .iter()
            .take_while(|b| b.is_ascii_uppercase() || **b == b' ')
            .count();
        if (0..=run).any(|skip| text[from + skip..].starts_with(tail)) {
            return true;
        }
    }
    for start in 0..text.len() {
        if start > 0 && word(text.get(start - 1)) {
            continue;
        }
        let rest = &text[start..];
        let word_run = |from: usize| {
            text[start + from..]
                .iter()
                .take_while(|b| word(Some(b)))
                .count()
        };
        if rest.len() >= 4
            && rest.starts_with(b"gh")
            && matches!(rest[2], b'p' | b'o' | b'u' | b's' | b'r')
            && rest[3] == b'_'
            && word_run(4) >= 20
        {
            return true;
        }
        if rest.starts_with(b"github_pat_") && word_run(11) >= 20 {
            return true;
        }
        if rest.starts_with(b"AKIA")
            && rest.len() >= 20
            && rest[4..20]
                .iter()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
            && !word(rest.get(20))
        {
            return true;
        }
        if rest.starts_with(b"sk-") {
            let from = start + 3;
            let run = text[from..]
                .iter()
                .take_while(|b| b.is_ascii_alphanumeric() || **b == b'_' || **b == b'-')
                .count();
            if (from + 20..=from + run).any(|end| word(text.get(end - 1)) != word(text.get(end))) {
                return true;
            }
        }
    }
    false
}

fn memchr_all<'a>(haystack: &'a [u8], needle: &'a [u8]) -> impl Iterator<Item = usize> + 'a {
    (0..haystack.len().saturating_sub(needle.len() - 1))
        .filter(move |index| haystack[*index..].starts_with(needle))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_contents_match_the_node_patterns() {
        for name in [
            ".env",
            "a/.env.local",
            "a/.env.local/config.json",
            "Credentials",
            "x/secret",
            "x/SECRETS.yaml",
            "id_rsa",
            "keys/id_ed25519.pub",
            "a/b.pem",
            "x.KEY",
            ".git-credentials",
        ] {
            assert!(secret_name(name), "{name}");
        }
        for name in [".pem", "a/.envy", "secretly", "id_rsax", "a.pem/b", "env"] {
            assert!(!secret_name(name), "{name}");
        }
        assert!(artifact("a/node_modules/x"));
        assert!(artifact(".milagre-restore-1/x"));
        assert!(!artifact(".milagre-restore-/x"));
        assert!(!artifact("builder/x"));
        let token = format!("token=ghp_{}", "a".repeat(20));
        assert!(secret_content(token.as_bytes()));
        assert!(!secret_content(
            format!("ghp_{}", "a".repeat(19)).as_bytes()
        ));
        assert!(!secret_content(
            format!("xghp_{}", "a".repeat(30)).as_bytes()
        ));
        assert!(secret_content(b"AKIAABCDEFGHIJKLMNOP done"));
        assert!(!secret_content(b"AKIAABCDEFGHIJKLMNOPQ"));
        assert!(secret_content(format!("sk-{}-", "a".repeat(20)).as_bytes()));
        assert!(!secret_content(format!("sk-{}", "-".repeat(30)).as_bytes()));
        assert!(secret_content(b"-----BEGIN RSA PRIVATE KEY-----"));
        assert!(secret_content(b"-----BEGIN OPENSSH PRIVATE KEY-----"));
        assert!(!secret_content(b"-----BEGIN PUBLIC KEY-----"));
    }
}
