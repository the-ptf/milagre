//! The text side of dictation, after `packages/shared/src/dictation.mjs`: what Whisper heard without the caption
//! lines it invents for silence ([`whisper_text`]), the prompt that tells it the Project's words
//! ([`whisper_prompt`]), the names in the draft worth hinting ([`composer_terms`]), and a take's words with saved
//! spellings, spoken symbols and the Project's terms spelled its way ([`format_dictation`], [`snap_terms`]).

use std::sync::LazyLock;

use regex::Regex;

pub use super::terms::snap_terms;

/// `DICTATION_LANGUAGES`' codes, `auto` first.
pub const LANGUAGE_CODES: [&str; 30] = [
    "auto", "en", "pt", "es", "fr", "de", "it", "nl", "sv", "da", "no", "fi", "pl", "cs", "ro", "hu", "el", "tr", "ru", "uk", "ar", "he",
    "hi", "id", "ms", "th", "vi", "ja", "ko", "zh",
];

/// `dictationLanguage`: a known code, `auto` otherwise (and for the retired `pt-en`).
pub fn dictation_language(value: &str) -> &'static str {
    LANGUAGE_CODES.iter().find(|code| **code == value).copied().unwrap_or("auto")
}

/// `whisperLanguage`: English for an English-only model, the saved language otherwise.
pub fn whisper_language(language: &str, english: bool) -> &'static str {
    if english { "en" } else { dictation_language(language) }
}

const PROMPT_CHARACTERS: usize = 600;
const MULTILINGUAL_HINT: &str = "Olá, vamos conversar and switch languages when needed.";

/// `whisperPrompt`: the terms as a comma list under about 600 characters, the multilingual hint first when the
/// language is detected.
pub fn whisper_prompt(terms: &[String], language: &str) -> String {
    let hint = if dictation_language(language) == "auto" { format!("{MULTILINGUAL_HINT} ") } else { String::new() };
    let mut prompt = String::new();
    for term in terms {
        let next = if prompt.is_empty() { term.clone() } else { format!("{prompt}, {term}") };
        if hint.chars().count() + next.chars().count() > PROMPT_CHARACTERS {
            break;
        }
        prompt = next;
    }
    let body = if prompt.is_empty() { String::new() } else { format!("{prompt}.") };
    format!("{hint}{body}").trim_end().to_string()
}

/// The letter `c` without its accent, for the Latin letters dictation meets.
pub fn fold(c: char) -> char {
    const FROM: &str = "ÀÁÂÃÄÅàáâãäåÇçÈÉÊËèéêëÌÍÎÏìíîïÑñÒÓÔÕÖØòóôõöøÙÚÛÜùúûüÝýÿŠšŽžČčĆćĘęŁłŃńŚśŹźŻżĞğİıŞşŐőŰűĂăȘșȚț";
    const TO: &str = "AAAAAAaaaaaaCcEEEEeeeeIIIIiiiiNnOOOOOOooooooUUUUuuuuYyySsZzCcCcEeLlNnSsZzZzGgIiSsOoUuAaSsTt";
    FROM.chars().position(|from| from == c).and_then(|at| TO.chars().nth(at)).unwrap_or(c)
}

/// `keyOf`: lower case, accents off, only letters and digits.
pub fn key_of(text: &str) -> String {
    text.chars().map(fold).filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

fn line_key(text: &str) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in text.chars().map(fold).flat_map(char::to_lowercase) {
        if c.is_alphanumeric() {
            if gap && !out.is_empty() {
                out.push(' ');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    out
}

const CAPTION_LINES: &[&str] = &[
    "E aí",
    "Eaí",
    "E aí galera",
    "E aí pessoal",
    "Obrigado por assistir",
    "Obrigada por assistir",
    "Até a próxima",
    "Até o próximo vídeo",
    "Inscreva-se no canal",
    "Legendas pela comunidade Amara.org",
    "Thanks for watching",
    "Thank you for watching",
    "Thank you so much for watching",
    "Please subscribe",
    "Don't forget to subscribe",
    "Like and subscribe",
    "See you next time",
    "See you in the next video",
    "Bye bye",
    "Subtitles by the Amara.org community",
    "Gracias por ver",
    "Gracias por ver el video",
    "Suscríbete",
    "Suscríbete al canal",
    "Hasta la próxima",
    "Subtítulos realizados por la comunidad de Amara.org",
    "Merci d'avoir regardé",
    "Merci d'avoir regardé cette vidéo",
    "Abonnez-vous",
    "À bientôt",
    "Sous-titres réalisés par la communauté d'Amara.org",
    "Danke fürs Zuschauen",
    "Vielen Dank fürs Zuschauen",
    "Bis zum nächsten Mal",
    "Untertitel im Auftrag des ZDF",
    "Untertitelung des ZDF",
    "Untertitel von Stephanie Geiges",
    "Grazie per aver guardato",
    "Alla prossima",
    "Iscriviti al canale",
    "Sottotitoli creati dalla comunità Amara.org",
    "Bedankt voor het kijken",
    "Tot de volgende keer",
    "Ondertitels ingediend door de Amara.org gemeenschap",
    "Ondertiteld door de Amara.org gemeenschap",
    "Tack för att du tittade",
    "Tak for at se med",
    "Takk for at du så på",
    "Kiitos katsomisesta",
    "Dziękuję za oglądanie",
    "Děkuji za zhlédnutí",
    "Mulțumesc pentru vizionare",
    "Köszönöm a figyelmet",
    "Ευχαριστώ για την παρακολούθηση",
    "İzlediğiniz için teşekkürler",
    "İzlediğiniz için teşekkür ederim",
    "Спасибо за просмотр",
    "Продолжение следует",
    "Субтитры сделал DimaTorzok",
    "Субтитры добавил DimaTorzok",
    "Дякую за перегляд",
    "شكرا على المشاهدة",
    "شكرا للمشاهدة",
    "תודה שצפיתם",
    "देखने के लिए धन्यवाद",
    "Terima kasih telah menonton",
    "Terima kasih kerana menonton",
    "ขอบคุณที่รับชม",
    "Cảm ơn các bạn đã theo dõi",
    "ご視聴ありがとうございました",
    "시청해주셔서 감사합니다",
    "谢谢观看",
    "請訂閱",
    "字幕由Amara.org社区提供",
];

const FAREWELL_LINES: &[&str] = &[
    "Obrigado",
    "Obrigada",
    "Tchau",
    "Tchau tchau",
    "Thank you",
    "Thanks",
    "Thank you very much",
    "Bye",
    "Goodbye",
    "Gracias",
    "Muchas gracias",
    "Adiós",
    "Merci",
    "Merci beaucoup",
    "Au revoir",
    "Danke",
    "Vielen Dank",
    "Tschüss",
    "Grazie",
    "Grazie mille",
    "Ciao",
    "Bedankt",
    "ありがとうございました",
    "감사합니다",
    "谢谢",
    "谢谢大家",
    "Спасибо",
];

static NON_SPEECH: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\[(?:BLANK_AUDIO|MUSIC|NOISE|SILENCE|INAUDIBLE)[^\]]*\]|\((?:music|silence|noise|inaudible)[^)]*\)")
        .expect("non-speech")
});
static LAST_SENTENCE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)^(.*[.!?…])\s+([^.!?…]+?)[.!?…]*$").expect("last sentence"));

fn is_caption(line: &str) -> bool {
    let key = line_key(line);
    CAPTION_LINES.iter().any(|caption| line_key(caption) == key) || format!(" {key} ").contains(" amara org ")
}

fn speech_of(text: &str) -> String {
    let line = NON_SPEECH.replace_all(text, " ");
    let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.is_empty() || is_caption(&line) {
        return String::new();
    }
    match LAST_SENTENCE.captures(&line) {
        Some(split) if is_caption(&split[2]) => split[1].trim().to_string(),
        _ => line,
    }
}

fn echoes_prompt(transcript: &str, prompt: &str) -> bool {
    if prompt.is_empty() || transcript.is_empty() {
        return false;
    }
    let heard = line_key(transcript);
    let mut prompt = prompt;
    if let Some(rest) = prompt.strip_prefix(MULTILINGUAL_HINT) {
        if heard == line_key(MULTILINGUAL_HINT) || heard == line_key(prompt) {
            return true;
        }
        prompt = rest;
    }
    let terms: Vec<String> = prompt.split(',').map(line_key).filter(|term| !term.is_empty()).collect();
    for start in 0..terms.len().saturating_sub(2) {
        let mut phrase = terms[start].clone();
        let mut end = start + 1;
        while heard.starts_with(&format!("{phrase} ")) && end < terms.len() {
            phrase = format!("{phrase} {}", terms[end]);
            if end >= start + 2 && phrase == heard {
                return true;
            }
            end += 1;
        }
    }
    false
}

/// `whisperText`: what Whisper heard without its non-speech markers and the caption lines it invents for sound
/// with no words; each of `segments` is judged on its own. Empty when nothing else was said, every line is a
/// farewell, or the words only repeat the prompt.
pub fn whisper_text(text: &str, segments: &[String], prompt: &str) -> String {
    let lines: Vec<String> = if segments.is_empty() { vec![speech_of(text)] } else { segments.iter().map(|s| speech_of(s)).collect() };
    let lines: Vec<String> = lines.into_iter().filter(|line| !line.is_empty()).collect();
    if lines.iter().all(|line| FAREWELL_LINES.iter().any(|farewell| line_key(farewell) == line_key(line))) {
        return String::new();
    }
    let transcript = lines.join(" ");
    if echoes_prompt(&transcript, prompt) { String::new() } else { transcript }
}

const SPEECH_DB: f64 = -50.0;

/// `silentPcm`: whether 16-bit samples never get louder than a quiet room over 100 ms windows. Silence never
/// reaches Whisper, which would caption it.
pub fn silent_pcm(samples: &[i16]) -> bool {
    samples.chunks(1600).all(|window| super::stream::level_db(window) <= SPEECH_DB)
}

/// A saved spelling for words the recognizer keeps mishearing in a Project (`dictation:corrections`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Correction {
    pub heard: String,
    pub spelling: String,
}

static CODE_NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[a-z][A-Z]|^[A-Z][a-z]+[A-Z]|[a-z]_[a-z]").expect("code name"));
const NOISE: [&str; 15] =
    ["src", "lib", "dist", "build", "test", "tests", "app", "apps", "packages", "index", "main", "utils", "scripts", "docs", "assets"];
const EXTENSIONS: &str = "cjs mjs js cts mts ts jsx tsx d.ts json md mdx swift kt kts py go rs rb java cs css scss html yml yaml toml sh sql vue svelte dart php gradle plist xml";
pub const MAX_TERMS: usize = 150;

/// Whether `name` reads as a code name (`camelCase`, `PascalCase`, `snake_case`).
pub fn is_code_name(name: &str) -> bool {
    CODE_NAME.is_match(name)
}

fn stem(file: &str) -> &str {
    let name = file.rsplit('/').next().unwrap_or_default();
    let base = name.split('.').next().unwrap_or_default();
    let usable =
        base.chars().count() >= 3 && base.chars().any(|c| c.is_ascii_alphabetic()) && !NOISE.contains(&base.to_lowercase().as_str());
    if usable { base } else { "" }
}

fn file_term(file: &str) -> String {
    let name = file.rsplit('/').next().unwrap_or_default();
    let base = stem(file);
    if base.is_empty() {
        return String::new();
    }
    if is_code_name(base) {
        return base.into();
    }
    let ext = name.rsplit_once('.').map(|(_, ext)| ext).unwrap_or_default();
    let dotted = name.contains('.') && (1..=5).contains(&ext.len()) && ext.chars().all(|c| c.is_ascii_alphanumeric());
    if dotted { name.into() } else { String::new() }
}

fn word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn file_names(text: &str) -> Vec<String> {
    let mut found = Vec::new();
    for run in text.split(|c: char| !(word_char(c) || c == '.' || c == '-')) {
        let run = run.trim_end_matches(['.', '-']);
        let known = EXTENSIONS
            .split(' ')
            .any(|ext| run.len() > ext.len() + 1 && run.ends_with(ext) && run.as_bytes()[run.len() - ext.len() - 1] == b'.');
        if known && run.chars().any(|c| c.is_ascii_alphabetic()) {
            found.push(run.to_string());
        }
    }
    found
}

fn code_words(text: &str) -> Vec<String> {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let ident = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '$';
    let mut found = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let (start, c) = chars[i];
        if !(c.is_ascii_alphabetic() || c == '_' || c == '$') || (i > 0 && (word_char(chars[i - 1].1) || "./-$".contains(chars[i - 1].1))) {
            i += 1;
            continue;
        }
        let mut j = i;
        while j < chars.len() && ident(chars[j].1) {
            j += 1;
        }
        let end = chars.get(j).map_or(text.len(), |(at, _)| *at);
        let mut k = j;
        while k < chars.len() && (word_char(chars[k].1) || ".(/-".contains(chars[k].1)) {
            k += 1;
        }
        let run: Vec<char> = chars[j..k].iter().map(|(_, c)| *c).collect();
        let extension = run.windows(2).any(|pair| pair[0] == '.' && pair[1].is_ascii_lowercase());
        let word = &text[start..end];
        if word.len() >= 6 && !extension && is_code_name(word) {
            found.push(word.to_string());
        }
        i = j.max(i + 1);
    }
    found
}

fn acronyms(text: &str) -> Vec<String> {
    static TICKED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"`([A-Z][A-Z0-9]{1,5})`").expect("acronym"));
    TICKED.captures_iter(text).map(|c| c[1].to_string()).collect()
}

/// `chatTerms`: the file names, code names and backticked acronyms `messages` use, newest first, at most `limit`.
pub fn chat_terms(messages: &[&str], limit: usize) -> Vec<String> {
    static URL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"https?://\S+").expect("url"));
    let mut found: Vec<String> = Vec::new();
    let add = |term: String, found: &mut Vec<String>| {
        if !term.is_empty() && !found.contains(&term) {
            found.push(term);
        }
    };
    for body in messages.iter().rev() {
        if found.len() >= limit {
            break;
        }
        let cut: String = body.chars().take(20_000).collect();
        let text = URL.replace_all(&cut, " ");
        for file in file_names(&text) {
            add(file_term(&file), &mut found);
        }
        for word in code_words(&text) {
            add(word, &mut found);
        }
        for acronym in acronyms(&text) {
            add(acronym, &mut found);
        }
    }
    found.truncate(limit);
    found
}

/// `composerTerms`: the attachments' names and the names the draft, the selection and the quotes use.
pub fn composer_terms(draft: &str, selected: &str, attachments: &[String], quotes: &[String]) -> Vec<String> {
    let mut sources: Vec<&str> = vec![draft];
    sources.extend(quotes.iter().rev().take(8).rev().map(String::as_str));
    sources.push(selected);
    let names = attachments.iter().take(32).map(|path| path.rsplit(['/', '\\']).next().unwrap_or_default().to_string());
    let mut terms: Vec<String> = Vec::new();
    for term in names.chain(chat_terms(&sources, 40)) {
        if !term.is_empty() && term.chars().count() <= 128 && !terms.contains(&term) {
            terms.push(term);
        }
    }
    terms
}

/// `takeVocabulary`: the draft's terms, the saved spellings and the Project's terms, unique, at most 150.
pub fn take_vocabulary(focused: &[String], corrections: &[Correction], context: &[String]) -> Vec<String> {
    let mut terms: Vec<String> = Vec::new();
    for term in focused.iter().chain(corrections.iter().map(|c| &c.spelling)).chain(context) {
        if !terms.contains(term) {
            terms.push(term.clone());
        }
    }
    terms.truncate(MAX_TERMS);
    terms
}

fn boundary(c: Option<char>) -> bool {
    !c.is_some_and(|c| c.is_alphanumeric() || c == '_')
}

/// `formatDictation`: the take's words with the saved spellings put in, the Project's terms snapped to their
/// spelling, and with `symbols` "backtick … backtick" as inline code and "insert newline" as a line break.
pub fn format_dictation(text: &str, corrections: &[Correction], symbols: bool, terms: &[String]) -> String {
    let mut phrases: Vec<(String, &str)> =
        corrections.iter().filter(|c| !c.heard.is_empty()).map(|c| (c.heard.to_lowercase(), c.spelling.as_str())).collect();
    phrases.sort_by_key(|phrase| std::cmp::Reverse(phrase.0.chars().count()));
    let mut text = if phrases.is_empty() {
        snap_terms(text, terms)
    } else {
        let lower = text.to_lowercase();
        let same_length = lower.len() == text.len();
        let mut result = String::new();
        let mut start = 0;
        let mut at = 0;
        while at < text.len() {
            let before = text[..at].chars().next_back();
            let hit = (same_length && boundary(before))
                .then(|| {
                    phrases.iter().find(|(heard, _)| {
                        lower.get(at..).is_some_and(|rest| rest.starts_with(heard.as_str()))
                            && text.get(at + heard.len()..).is_some_and(|rest| boundary(rest.chars().next()))
                    })
                })
                .flatten();
            if let Some((heard, spelling)) = hit {
                result.push_str(&snap_terms(&text[start..at], terms));
                result.push_str(spelling);
                at += heard.len();
                start = at;
                continue;
            }
            at += text[at..].chars().next().map_or(1, char::len_utf8);
        }
        result.push_str(&snap_terms(&text[start..], terms));
        result
    };
    if symbols {
        static BACKTICKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bbacktick\s+(.+?)\s+backtick\b").expect("backtick"));
        static NEWLINE: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"(?i)[ \t]*\binsert (?:a )?new ?line\b[.,]?[ \t]*").expect("newline"));
        text = BACKTICKS.replace_all(&text, "`$1`").into_owned();
        text = NEWLINE.replace_all(&text, "\n").into_owned();
    }
    text
}

/// `DICTATION_FIX_MODELS`: the setting's value and the model name the microphone's tooltip says while it fixes.
pub const FIX_MODELS: [(&str, &str); 5] =
    [("auto", ""), ("claude", "Claude Haiku"), ("codex", "GPT-6 Luna"), ("antigravity", "Gemini Flash"), ("kiro", "Kiro Haiku")];

/// `fixUpProvider`: the picked agent, or for Automatic the Chat's own (Claude when it has none Milagre can ask).
pub fn fix_up_provider(model: &str, chat_provider: &str) -> &'static str {
    let picked = FIX_MODELS.iter().find(|(value, _)| *value == model).map_or("auto", |(value, _)| *value);
    if picked != "auto" {
        return picked;
    }
    if chat_provider == "pi" {
        return "pi";
    }
    FIX_MODELS.iter().skip(1).find(|(value, _)| *value == chat_provider).map_or("claude", |(value, _)| *value)
}

/// `fixUpModelName`.
pub fn fix_up_model_name(model: &str, chat_provider: &str) -> &'static str {
    let provider = fix_up_provider(model, chat_provider);
    FIX_MODELS.iter().find(|(value, _)| *value == provider).map_or("", |(_, name)| *name)
}
