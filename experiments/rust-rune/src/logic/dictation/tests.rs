//! `voice-dictation.test.ts`, `voice-take.test.ts` and `dictation.test.mjs`'s cases for the rules ported here.

use super::text::{
    Correction, chat_terms, composer_terms, dictation_language, fix_up_model_name, format_dictation, silent_pcm, snap_terms,
    take_vocabulary, whisper_language, whisper_prompt, whisper_text,
};
use super::*;

fn edit(value: &str, caret: usize) -> Option<Edit> {
    Some(Edit { value: value.into(), caret })
}

#[test]
fn a_transcript_lands_at_the_caret_with_the_spaces_it_needs() {
    assert_eq!(insert_dictation("fix the bug", Selection::caret(7), "quick", false), edit("fix the quick bug", 13));
    assert_eq!(insert_dictation("fix the", Selection::caret(7), "bug", false), edit("fix the bug", 11));
    assert_eq!(insert_dictation("fix the ", Selection::caret(8), "bug", false), edit("fix the bug", 11));
    assert_eq!(insert_dictation("", Selection::caret(0), "hello", false), edit("hello", 5));
    assert_eq!(insert_dictation("one\n", Selection::caret(4), "two", false), edit("one\ntwo", 7));
    assert_eq!(insert_dictation("see ()", Selection::caret(5), "this", false), edit("see (this)", 9));
    assert_eq!(insert_dictation("hello.", Selection::caret(5), "world", false), edit("hello world.", 11));
    assert_eq!(insert_dictation("a  b", Selection::caret(2), "x", false), edit("a x b", 3));
    assert_eq!(insert_dictation("fix the bug now", Selection { start: 8, end: 11 }, "typo", false), edit("fix the typo now", 12));
    assert_eq!(insert_dictation("hi", Selection::caret(40), "there", false), edit("hi there", 8));
    assert_eq!(insert_dictation("hi", Selection { start: 5, end: 3 }, "there", false), edit("hi there", 8));
    assert_eq!(insert_dictation("hi", Selection::caret(2), "   ", false), None);
    assert_eq!(insert_dictation("hi", Selection::caret(2), "  there \n", false), edit("hi there", 8));
    assert_eq!(
        insert_dictation("olá", Selection::caret(3), "mundo", false),
        edit("ol mundo á", 8),
        "a caret inside a letter goes back to its start"
    );
}

#[test]
fn the_meter_is_silent_at_the_floor_and_full_at_zero() {
    assert_eq!(meter_level(None), 0.0);
    assert_eq!(meter_level(Some(f64::NAN)), 0.0);
    assert_eq!(meter_level(Some(-160.0)), 0.0);
    assert_eq!(meter_level(Some(-60.0)), 0.0);
    assert_eq!(meter_level(Some(0.0)), 1.0);
    assert_eq!(meter_level(Some(12.0)), 1.0);
    let (quiet, loud) = (meter_level(Some(-40.0)), meter_level(Some(-10.0)));
    assert!(quiet > 0.0 && quiet < loud && loud < 1.0);
}

#[test]
fn a_take_walks_its_phases_and_ignores_actions_out_of_order() {
    let mut state = Dictation::default();
    for (action, phase) in [
        (Action::Start, Phase::Preparing),
        (Action::Recording, Phase::Recording),
        (Action::Stop, Phase::Transcribing),
        (Action::Done, Phase::Idle),
    ] {
        state = reduce(&state, action);
        assert_eq!(state.phase, phase);
    }
    assert_eq!(reduce(&Dictation::default(), Action::Stop), Dictation::default());
    let recording = Dictation { phase: Phase::Recording, error: None };
    assert_eq!(reduce(&recording, Action::Start), recording);
    let downloading = reduce(&reduce(&Dictation::default(), Action::Start), Action::Download);
    assert_eq!(downloading.phase, Phase::Downloading);
    assert_eq!(reduce(&downloading, Action::Recording), downloading, "nothing records while the model downloads");
    assert_eq!(reduce(&downloading, Action::Downloaded).phase, Phase::Preparing);
    let failed = reduce(&Dictation { phase: Phase::Preparing, error: None }, Action::Fail(Error::of(ErrorKind::Permission)));
    assert_eq!(failed.error.as_ref().map(|e| e.message.as_str()), Some("Allow the microphone to dictate."));
    assert_eq!(reduce(&failed, Action::Dismiss), Dictation::default());
    assert_eq!(reduce(&failed, Action::Start), Dictation { phase: Phase::Preparing, error: None });
}

#[test]
fn a_take_rewrites_its_own_run_and_tracks_what_is_provisional() {
    let take = start_take("Check the notes", Selection::caret(15));
    let first = write_take(&take, "Check the notes", "and tell me", 0).expect("written");
    assert_eq!(first.value, "Check the notes and tell me");
    assert_eq!(first.caret, first.value.len());
    assert_eq!(provisional_range(Some(&first.take)), Some(Selection { start: 16, end: 27 }));
    let second = write_take(&first.take, &first.value, "and tell me whether it jumps", "and tell me".len()).expect("written");
    assert_eq!(second.value, "Check the notes and tell me whether it jumps");
    assert_eq!(provisional_range(Some(&second.take)), Some(Selection { start: 16 + 11, end: second.value.len() }));
}

#[test]
fn discarding_a_take_restores_what_it_replaced() {
    let draft = "Send the old words now";
    let take = start_take(draft, Selection { start: 9, end: 18 });
    let written = write_take(&take, draft, "brand new", 0).expect("written");
    assert_eq!(written.value, "Send the brand new now");
    assert_eq!(revert_take(&written.take, &written.value), (draft.to_string(), Selection { start: 9, end: 18 }));
    let take = start_take("", Selection::caret(0));
    let written = write_take(&take, "", "hello there", 0).expect("written");
    assert_eq!(revert_take(&written.take, &format!("{}!", written.value)).0, "!", "their own characters survive");
}

#[test]
fn empty_partials_and_settled_counts_are_clamped() {
    let take = start_take("draft", Selection::caret(5));
    assert_eq!(write_take(&take, "draft", "   ", 0), None);
    let written = write_take(&take, "draft", "words", 0).expect("written");
    let cleared = write_take(&written.take, &written.value, "", 0).expect("cleared");
    assert_eq!(cleared.value, "draft");
    assert_eq!(provisional_range(Some(&cleared.take)), None);
    let all = write_take(&start_take("", Selection::caret(0)), "", "two words", 999).expect("written");
    assert_eq!(provisional_range(Some(&all.take)), None);
}

#[test]
fn a_fix_up_applies_only_while_the_draft_is_what_the_take_left() {
    let written = write_take(&start_take("Hi ", Selection::caret(3)), "Hi ", "ask code X", 10).expect("written");
    assert_eq!(take_range(&written.take), Selection { start: 3, end: 13 });
    let fixed = correct_take(&written.take, &written.value, "ask Codex").expect("fixed");
    assert_eq!((fixed.value.as_str(), fixed.caret), ("Hi ask Codex", 12));
    assert_eq!(correct_take(&written.take, &format!("{}!", written.value), "ask Codex"), None, "an edit since wins");
    assert_eq!(correct_take(&written.take, &written.value, " ask code X "), None);
    assert_eq!(correct_take(&written.take, &written.value, ""), None);
}

#[test]
fn whisper_output_loses_markers_captions_and_lone_farewells() {
    let segments = |lines: &[&str]| lines.iter().map(|line| line.to_string()).collect::<Vec<_>>();
    assert_eq!(whisper_text(" [BLANK_AUDIO] ", &[], ""), "");
    assert_eq!(whisper_text("open Milagre (music) now", &[], ""), "open Milagre now");
    assert_eq!(
        whisper_text(" Corrija o bug no composer. E aí", &segments(&[" Corrija o bug no composer.", " E aí"]), ""),
        "Corrija o bug no composer."
    );
    for line in ["E aí!", "e ai", "E aí...", "E aí, galera.", "Legendas pela comunidade Amara.org", "Thanks for watching!"] {
        assert_eq!(whisper_text(line, &segments(&[line]), ""), "", "{line}");
        assert_eq!(whisper_text(line, &[], ""), "", "{line} as the whole text");
    }
    assert_eq!(whisper_text("Roda os testes. E aí", &[], ""), "Roda os testes.");
    assert_eq!(whisper_text("E aí, terminou os testes?", &[], ""), "E aí, terminou os testes?");
    assert_eq!(whisper_text(" Obrigado. Tchau.", &segments(&[" Obrigado.", " Tchau."]), ""), "");
    assert_eq!(whisper_text("Thank you.", &[], ""), "");
    assert_eq!(whisper_text("Faz isso aí. Obrigado.", &[], ""), "Faz isso aí. Obrigado.");
}

#[test]
fn whisper_drops_its_prompt_echoed_back_but_keeps_short_names() {
    let terms: Vec<String> = ["Milagre", "Claude Code", "Codex", "Kiro"].map(String::from).to_vec();
    let prompt = whisper_prompt(&terms, "auto");
    assert_eq!(whisper_text(&prompt, &[], &prompt), "");
    assert_eq!(whisper_text("", &["Claude Code.".into(), "Codex, Kiro!".into()], &prompt), "");
    for text in ["Codex", "Codex, Kiro", "Use Claude Code, Codex, Kiro.", "Claude Code, Kiro, Codex"] {
        assert_eq!(whisper_text(text, &[], &prompt), text);
    }
}

#[test]
fn silence_is_never_sent_to_whisper() {
    let mut clip = vec![0i16; 16000];
    assert!(silent_pcm(&clip));
    clip[..1600].fill(30);
    assert!(silent_pcm(&clip));
    for (i, sample) in clip.iter_mut().enumerate().take(9600).skip(8000) {
        *sample = if i % 2 == 1 { 3000 } else { -3000 };
    }
    assert!(!silent_pcm(&clip));
}

#[test]
fn the_prompt_and_language_follow_the_setting_and_the_model() {
    let many: Vec<String> = (0..200).map(|i| format!("Term{i}")).collect();
    let prompt = whisper_prompt(&many, "auto");
    assert!(prompt.starts_with("Olá, vamos conversar and switch languages when needed."));
    assert!(prompt.chars().count() <= 601 && prompt.ends_with('.'));
    assert_eq!(whisper_prompt(&["Milagre".into()], "pt"), "Milagre.");
    assert_eq!(whisper_prompt(&[], "en"), "");
    assert_eq!((dictation_language("pt-en"), dictation_language("ja"), dictation_language("xx")), ("auto", "ja", "auto"));
    assert_eq!((whisper_language("pt", true), whisper_language("pt", false)), ("en", "pt"));
    assert_eq!(fix_up_model_name("auto", "codex"), "GPT-6 Luna");
    assert_eq!(fix_up_model_name("auto", "grok"), "Claude Haiku");
}

#[test]
fn snapping_spells_the_projects_terms() {
    let terms: Vec<String> = [
        "Milagre",
        "Codex",
        "Claude Code",
        "GitHub",
        "OpenAI",
        "npm",
        "MCP",
        "voice-dictation.ts",
        "dictation.test.mjs",
        "useDictation",
        "createStreamingDictation",
        "PromptEditor",
        "Chat",
        "pull request",
    ]
    .map(String::from)
    .to_vec();
    for (heard, expected) in [
        ("Ask code X to open voice dictation dot ts.", "Ask Codex to open voice-dictation.ts."),
        ("The bug is in the use. Dictation hook.", "The bug is in the useDictation hook."),
        ("The create streaming dictation function seals it.", "The createStreamingDictation function seals it."),
        ("Run N P M test and list the M C P servers.", "Run npm test and list the MCP servers."),
        ("claude code reads git hub, open AI too.", "Claude Code reads GitHub, OpenAI too."),
        ("Fix dictation dot test dot mjs, then milagre.", "Fix dictation.test.mjs, then Milagre."),
        ("O arquivo voice dictation ponto ts quebrou.", "O arquivo voice-dictation.ts quebrou."),
        ("We use dictation a lot.", "We use dictation a lot."),
        ("The prompt editor feels slow.", "The prompt editor feels slow."),
        ("Open a chat and the pull request.", "Open a chat and the pull request."),
        ("Use code, x marks it.", "Use code, x marks it."),
        ("open the prompt editor component", "open the PromptEditor component"),
    ] {
        assert_eq!(snap_terms(heard, &terms), expected, "{heard}");
    }
    assert_eq!(snap_terms("请用 git hub 修复它", &["GitHub".into()]), "请用 GitHub 修复它");
    assert_eq!(snap_terms("открой code x сейчас", &["Codex".into()]), "открой Codex сейчас");
    assert_eq!(snap_terms("code x", &[]), "code x");
}

#[test]
fn the_drafts_names_lead_the_vocabulary() {
    let terms = chat_terms(
        &[
            "See `packages/shared/src/voice-dictation.ts` and insertDictation(), then https://github.com/a/notes.md",
            "Now `useDictation.ts`, the `OTA` and mobile-bridge.cjs. I think PromptComposer.tsx too.",
        ],
        40,
    );
    assert_eq!(terms[..4], ["useDictation", "mobile-bridge.cjs", "PromptComposer", "OTA"]);
    assert!(terms.iter().any(|t| t == "voice-dictation.ts") && terms.iter().any(|t| t == "insertDictation"));
    assert!(!terms.iter().any(|t| t == "notes.md" || t == "think"));
    let draft = "check makeBuffer and parseFile";
    let focused = composer_terms(draft, &draft[21..], &["C:\\src\\file-name.ts".into()], &["run buildDraft".into()]);
    assert_eq!(focused, ["file-name.ts", "parseFile", "buildDraft", "makeBuffer"]);
    let corrections = [Correction { heard: "use queue".into(), spelling: "useQueue".into() }];
    let all = take_vocabulary(&focused, &corrections, &["Milagre".into(), "file-name.ts".into()]);
    assert_eq!(all, ["file-name.ts", "parseFile", "buildDraft", "makeBuffer", "useQueue", "Milagre"]);
}

#[test]
fn saved_spellings_and_spoken_symbols_shape_the_take() {
    let fix = |heard: &str, spelling: &str| Correction { heard: heard.into(), spelling: spelling.into() };
    assert_eq!(
        format_dictation("Open code X in git hub.", &[fix("code X", "CodeXTools")], false, &["Codex".into(), "GitHub".into()]),
        "Open CodeXTools in GitHub."
    );
    let rules = [fix("insert dictation", "insertDictation"), fix("insert", "other"), fix("c++", "Cpp")];
    assert_eq!(format_dictation("INSERT DICTATION, insert. Reinsert c++.", &rules, false, &[]), "insertDictation, other. Reinsert Cpp.");
    let words = "Run backtick npm test backtick. Insert newline then commit.";
    assert_eq!(format_dictation(words, &[], true, &[]), "Run `npm test`.\nthen commit.");
    assert_eq!(format_dictation(words, &[], false, &[]), words);
    let plain = "Add a newline after the import and explain backtick.";
    assert_eq!(format_dictation(plain, &[], true, &[]), plain);
}
