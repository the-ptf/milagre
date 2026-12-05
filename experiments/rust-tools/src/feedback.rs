use crate::*;
pub(crate) fn families(document: &Value) -> Vec<String> {
    let catalog = contract()["families"].as_array().unwrap();
    let mut result = Vec::new();
    for node in document["nodes"].as_array().unwrap() {
        if node["type"] != "text" || jsjson::truthy(node.get("hidden")) {
            continue;
        }
        let Some(font) = node["fontFamily"].as_str().filter(|font| !font.is_empty()) else {
            continue;
        };
        let drawn = design::substituted(font);
        let drawn = drawn.split(',').next().unwrap().trim();
        if drawn.eq_ignore_ascii_case("inter")
            || catalog
                .iter()
                .any(|f| f.as_str().unwrap().eq_ignore_ascii_case(drawn))
        {
            continue;
        }
        let family = first_family(font);
        if !family.is_empty() && !result.iter().any(|f| f == family) {
            result.push(family.into());
        }
    }
    result
}
fn first_family(font: &str) -> &str {
    let first = font.split(',').next().unwrap().trim();
    let first = first.strip_prefix(['"', '\'']).unwrap_or(first);
    first.strip_suffix(['"', '\'']).unwrap_or(first)
}
fn unique(items: &mut Vec<String>, item: String) {
    if !items.contains(&item) {
        items.push(item);
    }
}
/// `symbolNotes` on a computer without SF Symbols: each symbol draws as its closest Lucide icon.
fn symbol_notes(document: &Value) -> Option<String> {
    let mut names = Vec::new();
    for node in document["nodes"].as_array().unwrap() {
        if node["type"] != "icon" || jsjson::truthy(node.get("hidden")) {
            continue;
        }
        if let Some(name) = node["icon"].as_str().and_then(design::symbols::name) {
            unique(&mut names, name.to_owned());
        }
    }
    (!names.is_empty()).then(|| {
        let lucide = names
            .iter()
            .map(|name| format!("{name} \u{2192} {}", design::symbols::symbol_lucide(name).0))
            .collect::<Vec<_>>()
            .join(", ");
        format!("SF Symbols can't render on this computer, so they draw as their closest Lucide icon here and for the user: {lucide}.")
    })
}
/// `appleFamilies` on a computer without Apple's fonts: every Apple family is missing and drawn as its substitute.
fn apple_notes(document: &Value) -> Option<String> {
    let mut missing = Vec::new();
    for node in document["nodes"].as_array().unwrap() {
        if node["type"] != "text" || jsjson::truthy(node.get("hidden")) {
            continue;
        }
        let Some(font) = node["fontFamily"].as_str().filter(|font| !font.is_empty()) else {
            continue;
        };
        if design::font_substitute(font).is_some() {
            unique(
                &mut missing,
                font.split(',').next().unwrap().trim().to_owned(),
            );
        }
    }
    (!missing.is_empty()).then(|| {
        let mut substitutes = Vec::new();
        for family in &missing {
            unique(
                &mut substitutes,
                design::font_substitute(family).unwrap_or("null").to_owned(),
            );
        }
        format!(
            "{} aren't installed on this computer, so they are measured and drawn in {} here and for the user.",
            missing.join(", "),
            substitutes.join(", ")
        )
    })
}
pub(crate) fn undrawable(document: &Value) -> Vec<String> {
    let nodes = document["nodes"].as_array().unwrap();
    let glyphs = contract()["glyphs"].as_str().unwrap();
    let mut result = Vec::new();
    for node in nodes {
        if node["type"] != "text"
            || !node["text"]
                .as_str()
                .is_some_and(|s| s.chars().any(|c| !c.is_whitespace() && !glyphs.contains(c)))
        {
            continue;
        }
        let mut current = Some(node);
        let mut hidden = false;
        let mut instance = None;
        for _ in 0..64 {
            let Some(n) = current else { break };
            if jsjson::truthy(n.get("hidden")) {
                hidden = true;
                break;
            }
            if instance.is_none() && n.get("componentId").is_some() {
                instance = Some(n);
            }
            current = n["parentId"]
                .as_str()
                .and_then(|id| nodes.iter().find(|n| n["id"] == id));
        }
        if !hidden {
            let id = instance.unwrap_or(node)["id"].as_str().unwrap().to_owned();
            if !result.contains(&id) {
                result.push(id);
            }
        }
    }
    result
}
/// What `designFeedback` adds after a save: `system` holds the repeated local components for the design system notes, or
/// None when the call (an inspection) gives none.
pub(crate) struct Options<'a> {
    pub crop: Option<&'a Value>,
    pub intent: Option<&'a Value>,
    pub mode: Option<&'a str>,
    pub system: Option<&'a [String]>,
}
pub(crate) async fn feedback(
    mut saved: Value,
    source: &Value,
    raster: Option<&RasterRenderer>,
    options: Options<'_>,
) -> Result<Value> {
    let Options {
        crop,
        intent,
        mode,
        system,
    } = options;
    let document = &match mode {
        Some(mode) => design::tokens::document_for_mode(source, mode),
        None => source.clone(),
    };
    let modes = design::tokens::modes_of(source);
    let mut problems = Vec::new();
    let warnings = match design::diagnostics(document) {
        Ok(d) => d["warnings"].as_array().cloned().unwrap_or_default(),
        Err(e) => {
            problems.push(format!(
                "Layout warnings could not be computed: {}.",
                e.message
            ));
            Vec::new()
        }
    };
    saved["warnings"] = json!(warnings.iter().take(20).collect::<Vec<_>>());
    if warnings.len() > 20 {
        saved["warningCount"] = json!(warnings.len());
    }
    let mut notes = vec![jsjson::to_string(&saved)];
    let mut images = Vec::new();
    let render = match raster {
        Some(raster) => raster.render(document, crop).await,
        None => Err(Error::new("Native Design renderer helper is unavailable")),
    };
    match render {
        Ok(image) => {
            images.push(json!({"type":"image","data":image["base64"],"mimeType":image["mime"]}));
            notes.push(match intent.and_then(|i|i["mode"].as_str()){
 Some("text-only")=>"Look at the image. This was a text-only edit: report clipping, overflow or other warnings without changing geometry or style. Keep the same intent for further text edits; expanding the scope needs the user's permission.",
 Some("fit-text")=>"Look at the image and verify the text fits. Keep this fit-text intent and its declared scope for any correction; preserve styles and other copy. Report problems that need a wider scope.",
 _=>"Look at the image: check icons, spacing, alignment and density against the brief, fix what looks wrong and every item under Warnings within the user's requested scope with design_apply, then reply."}.into());
            if modes.len() > 1 {
                notes.push(format!(
                    "This design switches between {} modes; your image and the warnings show {}. Check the others with design_inspect mode.",
                    modes.join(", "),
                    mode.unwrap_or("light")
                ));
            }
            let fonts = families(document);
            if !fonts.is_empty() {
                notes.push(format!(
                    "Your image shows {} in Inter; the user sees the real font.",
                    fonts.join(", ")
                ));
            }
            notes.extend(symbol_notes(document));
            notes.extend(apple_notes(document));
            let blank = undrawable(document);
            if !blank.is_empty() {
                let named = blank
                    .iter()
                    .take(5)
                    .map(|id| format!("\"{id}\""))
                    .collect::<Vec<_>>()
                    .join(", ");
                notes.push(format!("Your image can't draw some characters in {}{}; they are blank and the line may look cut there, but the user sees them.",named,if blank.len()>5{format!(" and {} more",blank.len()-5)}else{String::new()}));
            }
        }
        Err(e) => notes.push(format!(
            "The preview could not be rendered: {}. Check the warnings below.",
            e.message
        )),
    }
    notes.extend(problems);
    if let Some(repeated) = system {
        let drift = warnings.iter().filter(|w| w["kind"] == "kit-drift").count();
        if drift > 0 {
            notes.push(format!("{drift} value(s) here are outside the design system. Use its tokens, unless the user asked for these values: if they should hold on every screen, propose them as a design system change and save it with design_kit_save only after the user agrees; if only for this screen, keep them and say so."));
        }
        if !repeated.is_empty() {
            notes.push(format!("Local component {}: the same piece on two screens belongs in the design system. Propose adding it to the kit's components; after the user agrees, save it with design_kit_save, then migrate each screen's copy with design_apply: replace its main frame with the kit component's layers under the kit's id and point its instances there. Only copies under the kit's id follow later kit versions.", repeated.join(", ")));
        }
    }
    for (remote, head) in [(false, "Warnings"), (true, "Notes")] {
        let warnings = warnings
            .iter()
            .filter(|w| (w["kind"] == "remote-image") == remote)
            .cloned()
            .collect::<Vec<_>>();
        let words = design::warning_text(&warnings);
        if !words.is_empty() {
            notes.push(format!("{head}:\n{words}"));
        }
    }
    let mut content = vec![json!({"type":"text","text":notes.join("\n")})];
    content.extend(images);
    Ok(json!({"content":content,"isError":false}))
}
/// `interactiveFeedback` without a browser: the saved summary and the preview that couldn't be drawn.
pub(crate) fn interactive(saved: &Value) -> Value {
    let notes = [
        jsjson::to_string(saved),
        "The preview could not be drawn: Native interactive preview is unavailable. The design is saved and the user sees it.".into(),
    ];
    json!({"content":[{"type":"text","text":notes.join("\n")}],"isError":false})
}
