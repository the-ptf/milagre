use super::*;

fn kinds(parts: &[PromptPart]) -> Vec<&'static str> {
    parts
        .iter()
        .map(|part| match part {
            PromptPart::Text { .. } => "text",
            PromptPart::Skill { .. } => "skill",
            PromptPart::File { .. } => "file",
            PromptPart::Chat { .. } => "chat",
            PromptPart::Computer { .. } => "computer",
            PromptPart::Project { .. } => "project",
            PromptPart::Image { .. } => "image",
        })
        .collect()
}

fn chips(parts: &[PromptPart]) -> Vec<(&'static str, &str)> {
    parts.iter().zip(kinds(parts)).filter(|(_, kind)| *kind != "text").map(|(part, kind)| (kind, part.text())).collect()
}

fn joined(parts: &[PromptPart]) -> String {
    parts.iter().map(PromptPart::text).collect()
}

fn plain(skills: &'static [&'static str], files: &'static dyn Fn(&str) -> bool) -> PromptPartsOptions<'static> {
    PromptPartsOptions::new(skills, files)
}

#[test]
fn splits_skills_files_and_images_out_of_prose_and_keeps_the_text_verbatim() {
    let prompt = "Use /frontend-design to fix @src/surface.test.ts like [Image #1] and [Image #2] now";
    let files = |path: &str| path == "src/surface.test.ts";
    let options = PromptPartsOptions { images: Images::Count(2), ..PromptPartsOptions::new(&["frontend-design"], &files) };
    let parts = prompt_parts(prompt, &options);
    assert_eq!(kinds(&parts), vec!["text", "skill", "text", "file", "text", "image", "text", "image", "text"]);
    assert_eq!(parts[1], PromptPart::Skill { text: "/frontend-design".into(), name: "frontend-design".into() });
    assert_eq!(parts[3], PromptPart::File { text: "@src/surface.test.ts".into(), path: "src/surface.test.ts".into() });
    assert_eq!(parts[5], PromptPart::Image { text: "[Image #1]".into(), index: 1 });
    assert_eq!(parts[7], PromptPart::Image { text: "[Image #2]".into(), index: 2 });
    assert_eq!(joined(&parts), prompt);
}

#[test]
fn out_of_range_or_code_fenced_image_tokens_stay_plain_text() {
    let prompt = "See `[Image #1]` and [Image #3] while [Image #2] is attached";
    let options = PromptPartsOptions { images: Images::Count(2), ..plain(&[], &|_| false) };
    let parts = prompt_parts(prompt, &options);
    let shape: Vec<String> = parts
        .iter()
        .map(|part| match part {
            PromptPart::Image { index, .. } => format!("image:{index}"),
            other => other.text().to_string(),
        })
        .collect();
    assert_eq!(shape, vec!["See `[Image #1]` and [Image #3] while ", "image:2", " is attached"]);
}

#[test]
fn prompt_image_blocks_interleave_text_and_images_in_reading_order_and_append_unreferenced_images() {
    let images = ["img-1", "img-2", "img-3"];
    let blocks = prompt_image_blocks("[Image #1] first, then [Image #3] after", &images);
    assert_eq!(
        blocks,
        vec![
            ImageBlock::Image { index: 1, image: "img-1" },
            ImageBlock::Text(" first, then ".into()),
            ImageBlock::Image { index: 3, image: "img-3" },
            ImageBlock::Text(" after".into()),
            ImageBlock::Image { index: 2, image: "img-2" },
        ]
    );
}

#[test]
fn prompt_image_blocks_fall_back_to_text_followed_by_all_images_when_none_are_referenced() {
    let blocks = prompt_image_blocks("Compare these two screenshots", &["a", "b"]);
    assert_eq!(
        blocks,
        vec![
            ImageBlock::Text("Compare these two screenshots".into()),
            ImageBlock::Image { index: 1, image: "a" },
            ImageBlock::Image { index: 2, image: "b" }
        ]
    );
    assert_eq!(prompt_image_blocks::<&str>("x", &[]), vec![ImageBlock::Text("x".into())]);
}

#[test]
fn quoted_paths_keep_spaces_and_trailing_punctuation_stays_text() {
    let prompt = "see @\"my app/a b.ts\".";
    let parts = prompt_parts(prompt, &plain(&[], &|_| true));
    let file = parts.iter().find_map(|part| if let PromptPart::File { path, .. } = part { Some(path.as_str()) } else { None });
    assert_eq!(file, Some("my app/a b.ts"));
    assert_eq!(parts.last().map(PromptPart::text), Some("."));
    assert_eq!(joined(&parts), prompt);
}

#[test]
fn mid_word_at_and_unknown_files_never_parse() {
    let parts = prompt_parts("email me@host.com and @team", &plain(&[], &|_| true));
    assert!(parts.iter().all(|part| matches!(part, PromptPart::Text { .. }) || part.text() == "@team"));
    let parts = prompt_parts("email me@host.com and @team", &plain(&[], &|path| path != "team"));
    assert!(parts.iter().all(|part| matches!(part, PromptPart::Text { .. })));
    // Trailing punctuation is tried off when the full token is not a file.
    let parts = prompt_parts("see @a.ts, ok", &plain(&[], &|path| path == "a.ts"));
    assert_eq!(parts[1], PromptPart::File { text: "@a.ts".into(), path: "a.ts".into() });
    assert_eq!(parts[2].text(), ", ok");
}

#[test]
fn code_spans_are_text() {
    let parts = prompt_parts("`@src/a.ts`", &plain(&[], &|_| true));
    assert!(parts.iter().all(|part| matches!(part, PromptPart::Text { .. })));
}

#[test]
fn format_file_mention_quotes_paths_with_spaces() {
    assert_eq!(format_file_mention("a b.ts"), "@\"a b.ts\"");
    assert_eq!(format_file_mention("a.ts"), "@a.ts");
    assert_eq!(format_file_mention("chat:12"), "@\"chat:12\"");
    assert_eq!(format_file_mention("computer:notes"), "@\"computer:notes\"");
    assert_eq!(format_file_mention("project:notes"), "@\"project:notes\"");
    assert_eq!(format_file_mention("say\"hi"), "@\"say\"hi\"");
}

#[test]
fn skill_label_title_cases_the_slug() {
    assert_eq!(skill_label("frontend-design"), "Frontend Design");
    assert_eq!(skill_label("plugin:review-code"), "Review Code");
    assert_eq!(skill_label("a_b.c d"), "A B C D");
    assert_eq!(skill_label("élan-vital"), "Élan Vital");
    assert_eq!(skill_label(""), "");
}

#[test]
fn only_image_mentions_is_true_only_when_the_prompt_is_just_its_attached_images() {
    let count = |n: usize| Images::Count(n);
    assert!(only_image_mentions("[Image #1]", Some(&count(1))));
    assert!(only_image_mentions(" [Image #1]\n[Image #2] ", Some(&count(2))));
    assert!(!only_image_mentions("[Image #1] look at this", Some(&count(1))));
    assert!(!only_image_mentions("[Image #2]", Some(&count(1))));
    assert!(!only_image_mentions("[Image #1]", Some(&count(0))));
    assert!(!only_image_mentions("", Some(&count(1))));
    assert!(!only_image_mentions("[Image #1]", None));
}

#[test]
fn prompt_title_drops_attached_image_tokens_and_names_an_image_only_line() {
    let count = |n: usize| Images::Count(n);
    assert_eq!(prompt_title("[Image #1]", Some(&count(1))), "Image");
    assert_eq!(prompt_title("[Image #1] [Image #2]", Some(&count(2))), "2 images");
    assert_eq!(prompt_title("[Image #1] [Image #1]", Some(&count(2))), "Image");
    assert_eq!(prompt_title("look at [Image #1]  please", Some(&count(1))), "look at please");
    assert_eq!(prompt_title("[Image #2] only", Some(&count(1))), "[Image #2] only");
    assert_eq!(prompt_title("[Image #2]", Some(&count(1))), "[Image #2]");
    assert_eq!(prompt_title("[Image #4]", None), "Image");
    assert_eq!(prompt_title("Fix the login", Some(&count(0))), "Fix the login");
    assert_eq!(prompt_title("", Some(&count(1))), "");
    let valid = |index: u64| index == 3;
    assert_eq!(prompt_title("[Image #3] and [Image #4]", Some(&Images::Valid(&valid))), "and [Image #4]");
}

#[test]
fn chat_mentions_preserve_text_take_precedence_over_files_and_use_complete_safe_tokens_in_prose() {
    let prompt = "Read @chat:12, then @chat:12 and @chat:7. `@chat:8` \n```\n@chat:9\n```\n@chat:0 @chat:01 @chat:9007199254740992 @chat:12/foo @chat:12-other @chat:12.5";
    let ids: Vec<u64> = chat_mention_tokens(prompt).iter().map(|token| token.id).collect();
    assert_eq!(ids, vec![12, 12, 7]);
    let chats = |id: u64| id == 12;
    let parts = prompt_parts(prompt, &PromptPartsOptions { chats: &chats, ..plain(&[], &|_| false) });
    let found: Vec<u64> = parts.iter().filter_map(|part| if let PromptPart::Chat { id, .. } = part { Some(*id) } else { None }).collect();
    assert_eq!(found, vec![12, 12]);
    assert_eq!(joined(&parts), prompt);
    assert_eq!(format_chat_mention(12), "@chat:12");
    assert_eq!(prompt_parts("@chat:12", &plain(&[], &|_| true)), vec![PromptPart::Text { text: "@chat:12".into() }]);
    let all = |_: u64| true;
    assert_eq!(
        prompt_parts("@\"chat:12\"", &PromptPartsOptions { chats: &all, ..plain(&[], &|_| true) }),
        vec![PromptPart::File { text: "@\"chat:12\"".into(), path: "chat:12".into() }]
    );
}

#[test]
fn chat_scanner_shields_complete_filenames_and_quoted_paths_even_when_a_chat_id_exists() {
    let all = |_: u64| true;
    for token in ["@chat:12.txt", "@chat:12.5", "@chat:12-other", "@\"notes @chat:12 plan.txt\""] {
        assert_eq!(chat_mention_tokens(token), vec![], "{token}");
        let parts = prompt_parts(token, &PromptPartsOptions { chats: &all, ..plain(&[], &|_| true) });
        assert!(matches!(parts[0], PromptPart::File { .. }), "{token}");
        assert_eq!(joined(&parts), token);
    }
    for path in ["chat:12", "chat:12!", "chat:12."] {
        assert_eq!(format_file_mention(path), format!("@\"{path}\""));
        assert_eq!(chat_mention_tokens(&format_file_mention(path)), vec![]);
    }
    let ids: Vec<u64> = chat_mention_tokens("See @chat:12). Then @chat:5!").iter().map(|token| token.id).collect();
    assert_eq!(ids, vec![12, 5]);
}

#[test]
fn computer_mentions_plain_and_quoted_names_trailing_punctuation_never_code_or_a_file() {
    let prompt = "Run it on @computer:Lisbon, and @computer:\"MacBook Air\". `@computer:Code` @computer:";
    let tokens: Vec<(String, String)> =
        computer_mention_tokens(prompt).iter().map(|t| (t.name.clone(), prompt[t.start..t.end].to_string())).collect();
    assert_eq!(
        tokens,
        vec![("Lisbon".to_string(), "@computer:Lisbon".to_string()), ("MacBook Air".to_string(), "@computer:\"MacBook Air\"".to_string())]
    );
    let computers = |name: &str, _: usize| name == "Lisbon";
    let parts = prompt_parts(prompt, &PromptPartsOptions { computers: &computers, ..plain(&[], &|_| true) });
    let others: Vec<&PromptPart> = parts.iter().filter(|part| !matches!(part, PromptPart::Text { .. })).collect();
    assert_eq!(others, vec![&PromptPart::Computer { text: "@computer:Lisbon".into(), name: "Lisbon".into() }]);
    assert_eq!(joined(&parts), prompt);
    assert_eq!(format_computer_mention("Lisbon"), "@computer:Lisbon");
    assert_eq!(format_computer_mention("Alex \"Big\" MacBook"), "@computer:\"Alex Big MacBook\"");
    assert_eq!(format_computer_mention(" Lisbon\n"), "@computer:Lisbon");
    assert_eq!(format_file_mention("computer:notes"), "@\"computer:notes\"");
}

#[test]
fn project_mentions_read_like_computer_mentions_and_stay_apart_from_them_and_from_files() {
    let prompt = "Fix it in @project:ferry-app on @computer:Harbor, then @project:\"Quill Notes\". @project:nope";
    let tokens: Vec<(String, &str)> = project_mention_tokens(prompt).into_iter().map(|t| (t.name, &prompt[t.start..t.end])).collect();
    assert_eq!(
        tokens,
        vec![
            ("ferry-app".to_string(), "@project:ferry-app"),
            ("Quill Notes".to_string(), "@project:\"Quill Notes\""),
            ("nope".to_string(), "@project:nope")
        ]
    );
    let computers = |name: &str, _: usize| name == "Harbor";
    let projects = |name: &str| name == "ferry-app" || name == "Quill Notes";
    let parts = prompt_parts(prompt, &PromptPartsOptions { computers: &computers, projects: &projects, ..plain(&[], &|_| true) });
    assert_eq!(
        chips(&parts),
        vec![("project", "@project:ferry-app"), ("computer", "@computer:Harbor"), ("project", "@project:\"Quill Notes\"")]
    );
    assert_eq!(joined(&parts), prompt);
    assert_eq!(format_project_mention("Quill Notes"), "@project:\"Quill Notes\"");
    assert_eq!(project_mention_label("/srv/ferry-app"), "ferry-app");
    assert_eq!(project_mention_label("Quill Notes"), "Quill Notes");
}

#[test]
fn a_sent_prompt_or_typed_answer_shows_every_computer_and_project_mention_as_a_chip_even_one_not_paired_here() {
    let answer = "Send to my @computer:Lantern computer, in @project:\"Quill Notes\"";
    let parts = sent_prompt_parts(answer, &plain(&[], &|_| false));
    assert_eq!(chips(&parts), vec![("computer", "@computer:Lantern"), ("project", "@project:\"Quill Notes\"")]);
    assert_eq!(joined(&parts), answer);
}

#[test]
fn a_quote_is_a_blockquote_on_every_line_with_bare_marks_on_blank_lines() {
    assert_eq!(quote_markdown("Name: Nora\r\nURL  \n"), "> Name: Nora\n> URL");
    assert_eq!(quote_markdown("\na\n\n  b"), "> a\n>\n>   b");
    assert_eq!(quote_markdown("  \n"), "");
}

#[test]
fn quotes_go_before_the_typed_text_a_blank_line_apart_and_a_quote_only_message_has_no_trailing_text() {
    assert_eq!(quoted_message::<&str>(&[], "as typed  "), "as typed  ");
    assert_eq!(quoted_message(&["one", "two\n\nlines"], "Why?"), "> one\n\n> two\n>\n> lines\n\nWhy?");
    assert_eq!(quoted_message(&["only"], "  "), "> only");
    assert_eq!(quoted_message(&["  "], "text"), "text");
}

#[test]
fn leading_quotes_split_back_out_of_a_sent_message() {
    let split =
        |quotes: &[&str], text: &str| SplitQuotes { quotes: quotes.iter().map(|q| q.to_string()).collect(), text: text.to_string() };
    let body = quoted_message(&["one", "two\n\nlines"], "Why?\n> not a quote");
    assert_eq!(split_quotes(&body), split(&["one", "two\n\nlines"], "Why?\n> not a quote"));
    assert_eq!(split_quotes("> only\n>more"), split(&["only\nmore"], ""));
    assert_eq!(split_quotes("> a\n\n\n> b\nquestion"), split(&["a", "b"], "question"));
    assert_eq!(split_quotes("no quote\n> later"), split(&[], "no quote\n> later"));
    assert_eq!(split_quotes("\n> after a blank line"), split(&[], "\n> after a blank line"));
    assert_eq!(split_quotes(">\n\nempty quote"), split(&[], ">\n\nempty quote"));
    assert_eq!(split_quotes("    > code"), split(&[], "    > code"));
    assert_eq!(split_quotes("> a\r\nrest"), split(&["a"], "rest"));
}

#[test]
fn a_quote_chip_keeps_its_passage_and_source_and_an_empty_passage_makes_none() {
    let first = composer_quote("\n  indented\nline  \n", Some("Claude reply")).unwrap();
    let second = composer_quote("again", None).unwrap();
    assert_eq!(first.text, "  indented\nline");
    assert_eq!(first.source.as_deref(), Some("Claude reply"));
    assert_eq!(second.source, None);
    assert_ne!(first.id, second.id);
    assert_eq!(composer_quote(" \n", None), None);
    assert_eq!(quote_source(QuoteFrom::User, Some(Provider::Codex)), "Your message");
    assert_eq!(quote_source(QuoteFrom::Assistant, Some(Provider::Codex)), "Codex reply");
    assert_eq!(quote_source(QuoteFrom::Assistant, None), "Claude reply");
    let keys: Vec<String> = quote_keys(&["a", "b", "a"]).into_iter().map(|(key, _)| key).collect();
    assert_eq!(keys, vec!["1:a", "1:b", "2:a"]);
    assert_eq!(format_image_mention(1), "[Image #1]");
    assert_eq!(image_label(1), "Image #1");
}

#[test]
fn image_tokens_reject_leading_zeros_and_unclosed_brackets() {
    let found = |text: &str| image_token_matches(text).into_iter().collect::<Vec<_>>();
    assert_eq!(found("[Image #01] [Image #1"), vec![]);
    assert_eq!(found("a [Image #12]b"), vec![(2, 13, 12)]);
    assert_eq!(found("[Image #[Image #2]"), vec![(8, 18, 2)]);
}
