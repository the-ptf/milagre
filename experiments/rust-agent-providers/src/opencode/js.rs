//! The few JavaScript semantics the OpenCode port leans on: `String(x)`, truthiness, numbers as `JSON.parse` gives
//! them, `JSON.stringify(x, replacer, 2)`, `path.resolve` and ISO times.
use milagre_owner_store::jsjson;
use serde_json::{Map, Number, Value};

/// `typeof value === "string" ? value : ""`.
pub fn str_of(value: Option<&Value>) -> &str {
    value.and_then(Value::as_str).unwrap_or("")
}

/// `String(value)` for what JSON carries; `undefined` for a missing value.
pub fn string(value: Option<&Value>) -> String {
    match value {
        None => "undefined".into(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Null) => "null".into(),
        Some(Value::Bool(flag)) => flag.to_string(),
        Some(Value::Number(number)) => jsjson::f64_to_js(jsjson::as_f64(number)),
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| match item {
                Value::Null => String::new(),
                other => string(Some(other)),
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// `value ?? undefined`: a present, non-null value.
pub fn given(value: Option<&Value>) -> Option<&Value> {
    value.filter(|value| !value.is_null())
}

pub fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => {
            let value = jsjson::as_f64(number);
            value != 0.0 && !value.is_nan()
        }
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}

/// `Number(value)`.
pub fn number(value: Option<&Value>) -> f64 {
    match value {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(flag)) => f64::from(u8::from(*flag)),
        Some(Value::Number(number)) => jsjson::as_f64(number),
        Some(Value::String(text)) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                0.0
            } else {
                trimmed.parse().unwrap_or(f64::NAN)
            }
        }
        Some(_) => f64::NAN,
    }
}

/// A double as `JSON.parse` would read it back: whole values as integers.
pub fn num(value: f64) -> Value {
    if value.fract() == 0.0 && value.abs() <= 9_007_199_254_740_991.0 {
        Value::Number(Number::from(value as i64))
    } else {
        Number::from_f64(value).map_or(Value::Null, Value::Number)
    }
}

/// `JSON.stringify(value, (key, v) => (secret(key) ? "[redacted]" : v), 2)`.
pub fn pretty(value: &Value, secret: &dyn Fn(&str) -> bool) -> String {
    let mut out = String::new();
    write(&mut out, value, 0, secret);
    out
}

fn write(out: &mut String, value: &Value, depth: usize, secret: &dyn Fn(&str) -> bool) {
    let pad = |depth: usize| "  ".repeat(depth);
    match value {
        Value::Array(items) if !items.is_empty() => {
            out.push_str("[\n");
            for (index, item) in items.iter().enumerate() {
                out.push_str(&pad(depth + 1));
                let shown = if secret(&index.to_string()) {
                    &Value::String("[redacted]".into())
                } else {
                    item
                };
                write(out, shown, depth + 1, secret);
                out.push_str(if index + 1 < items.len() { ",\n" } else { "\n" });
            }
            out.push_str(&pad(depth));
            out.push(']');
        }
        Value::Object(map) if !map.is_empty() => {
            let entries = jsjson::js_entries(map);
            out.push_str("{\n");
            for (index, (key, item)) in entries.iter().enumerate() {
                out.push_str(&pad(depth + 1));
                out.push_str(&jsjson::to_string(&Value::String((*key).clone())));
                out.push_str(": ");
                let shown = if secret(key) {
                    &Value::String("[redacted]".into())
                } else {
                    item
                };
                write(out, shown, depth + 1, secret);
                out.push_str(if index + 1 < entries.len() {
                    ",\n"
                } else {
                    "\n"
                });
            }
            out.push_str(&pad(depth));
            out.push('}');
        }
        other => out.push_str(&jsjson::to_string(other)),
    }
}

/// `JSON.stringify(value, null, 2)`.
pub fn pretty_plain(value: &Value) -> String {
    pretty(value, &|_| false)
}

/// `Object.fromEntries(entries.filter(([, v]) => v !== undefined))` with `None` as undefined.
pub fn object(entries: Vec<(&str, Option<Value>)>) -> Value {
    let mut map = Map::new();
    for (key, value) in entries {
        if let Some(value) = value {
            map.insert(key.to_owned(), value);
        }
    }
    Value::Object(map)
}

/// The UTF-16 length JavaScript reports.
pub fn length(text: &str) -> usize {
    text.encode_utf16().count()
}

/// `text.slice(0, units)` in UTF-16 units, never splitting a character.
pub fn head(text: &str, units: usize) -> &str {
    crate::messages::utf16_prefix(text, units)
}

/// `text.slice(-units)` in UTF-16 units.
pub fn tail(text: &str, units: usize) -> &str {
    let total = length(text);
    if total <= units {
        return text;
    }
    let mut skipped = 0;
    for (index, character) in text.char_indices() {
        if skipped >= total - units {
            return &text[index..];
        }
        skipped += character.len_utf16();
    }
    ""
}

/// `path.resolve(cwd, file)` on POSIX paths.
pub fn resolve(cwd: &str, file: &str) -> String {
    let joined = if file.starts_with('/') {
        file.to_owned()
    } else {
        format!("{cwd}/{file}")
    };
    let mut parts: Vec<&str> = Vec::new();
    for part in joined.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    format!("/{}", parts.join("/"))
}

/// `path.basename(file)`.
pub fn basename(file: &str) -> &str {
    file.trim_end_matches('/').rsplit('/').next().unwrap_or("")
}

/// `path.relative(from, to)` for two absolute, resolved POSIX paths.
pub fn relative(from: &str, to: &str) -> String {
    let from: Vec<&str> = from.split('/').filter(|part| !part.is_empty()).collect();
    let to: Vec<&str> = to.split('/').filter(|part| !part.is_empty()).collect();
    let common = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
    let mut parts: Vec<&str> = vec![".."; from.len() - common];
    parts.extend(&to[common..]);
    parts.join("/")
}

/// `new Date(ms).toISOString()`.
pub fn iso(ms: i64) -> Option<String> {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|time| time.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
}

/// `Date.parse(text)` for the ISO and RFC 2822 forms providers send; `None` where JavaScript gives NaN.
pub fn parse_date(text: &str) -> Option<i64> {
    let trimmed = text.trim();
    if let Ok(time) = chrono::DateTime::parse_from_rfc3339(trimmed) {
        return Some(time.timestamp_millis());
    }
    if let Ok(time) = chrono::DateTime::parse_from_rfc2822(trimmed) {
        return Some(time.timestamp_millis());
    }
    if let Ok(time) = chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S%.f") {
        return Some(time.and_utc().timestamp_millis());
    }
    chrono::NaiveDate::parse_from_str(trimmed, "%Y-%m-%d")
        .ok()
        .and_then(|date| date.and_hms_opt(0, 0, 0))
        .map(|time| time.and_utc().timestamp_millis())
}

/// Bytes from the operating system's random source.
pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).expect("the operating system gives random bytes");
    bytes
}

/// `crypto.randomUUID()`.
pub fn uuid() -> String {
    let mut bytes = random_bytes::<16>();
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn follows_javascript() {
        assert_eq!(resolve("/a/b", "../c/./d"), "/a/c/d");
        assert_eq!(resolve("/a", "/x/y/"), "/x/y");
        assert_eq!(relative("/a/b", "/a/c/d"), "../c/d");
        assert_eq!(relative("/a", "/a"), "");
        assert_eq!(basename("/a/b.ts"), "b.ts");
        assert_eq!(
            pretty(&json!({ "a": [1, { "token": "x" }], "b": {} }), &|key| key == "token"),
            "{\n  \"a\": [\n    1,\n    {\n      \"token\": \"[redacted]\"\n    }\n  ],\n  \"b\": {}\n}"
        );
        assert_eq!(iso(1_800_000_000_000).unwrap(), "2027-01-15T08:00:00.000Z");
        assert_eq!(num(1000.0), json!(1000));
        assert_eq!(tail("abcdef", 2), "ef");
        assert_eq!(uuid().len(), 36);
    }
}
