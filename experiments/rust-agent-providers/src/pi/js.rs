//! The JavaScript conversions the Node Pi session leans on (`String(x)`, `Number(x)`, truthiness, `toFixed`, number
//! printing, `path.resolve`), so the Rust port words and orders things as Node does.
use serde_json::{Number, Value};
use std::cmp::Ordering;

/// `String(value)`, with a missing value as `""` (the `String(x ?? "")` the Node code writes).
pub fn js_string(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) => {
            if value.is_none() {
                String::new()
            } else {
                "null".into()
            }
        }
        Some(Value::String(text)) => text.clone(),
        Some(Value::Bool(flag)) => flag.to_string(),
        Some(Value::Number(number)) => number_text(number),
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| match item {
                Value::Null => String::new(),
                item => js_string(Some(item)),
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

fn number_text(number: &Number) -> String {
    match number.as_f64() {
        Some(value) if !number.is_i64() && !number.is_u64() => js_number_text(value),
        _ => number.to_string(),
    }
}

/// How JavaScript prints a number (`Number.prototype.toString`).
pub fn js_number_text(value: f64) -> String {
    if value.is_nan() {
        return "NaN".into();
    }
    if value.is_infinite() {
        return if value > 0.0 { "Infinity" } else { "-Infinity" }.into();
    }
    if value == 0.0 {
        return "0".into();
    }
    let sign = if value < 0.0 { "-" } else { "" };
    let shortest = format!("{:e}", value.abs());
    let (mantissa, exponent) = shortest.split_once('e').unwrap_or((&shortest, "0"));
    let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    let k = digits.len() as i32;
    let n = exponent.parse::<i32>().unwrap_or(0) + 1;
    let text = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let power = n - 1;
        let power = if power < 0 {
            power.to_string()
        } else {
            format!("+{power}")
        };
        match digits.split_at(1) {
            (first, "") => format!("{first}e{power}"),
            (first, rest) => format!("{first}.{rest}e{power}"),
        }
    };
    format!("{sign}{text}")
}

/// A computed number as JSON, integral values as integers (JavaScript has one number type).
pub fn js_number(value: f64) -> Value {
    if value.is_finite() && value == value.trunc() && value.abs() < 9.007_199_254_740_992e15 {
        Value::from(value as i64)
    } else {
        Number::from_f64(value).map_or(Value::Null, Value::Number)
    }
}

/// A number Pi sent, as Node forwards it: an integral float prints as an integer.
pub fn js_value(value: &Value) -> Value {
    match value.as_f64() {
        Some(number) if value.is_f64() => js_number(number),
        _ => value.clone(),
    }
}

/// `Number(value)`.
pub fn number_of(value: Option<&Value>) -> f64 {
    match value {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(flag)) => f64::from(u8::from(*flag)),
        Some(Value::Number(number)) => number.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(text)) => {
            let text = js_trim(text);
            if text.is_empty() {
                0.0
            } else if let Some(hex) = text.strip_prefix("0x").or_else(|| text.strip_prefix("0X")) {
                u64::from_str_radix(hex, 16).map_or(f64::NAN, |value| value as f64)
            } else if matches!(text, "Infinity" | "+Infinity") {
                f64::INFINITY
            } else if text == "-Infinity" {
                f64::NEG_INFINITY
            } else if text
                .chars()
                .all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-'))
            {
                text.parse().unwrap_or(f64::NAN)
            } else {
                f64::NAN
            }
        }
        Some(Value::Array(items)) => match items.as_slice() {
            [] => 0.0,
            [one] => number_of(Some(&Value::String(js_string(Some(one))))),
            _ => f64::NAN,
        },
        Some(Value::Object(_)) => f64::NAN,
    }
}

/// `Number.isFinite(value)`: only numbers count.
pub fn finite(value: Option<&Value>) -> Option<f64> {
    value
        .filter(|value| value.is_number())
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite())
}

/// JavaScript truthiness.
pub fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}

fn js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// `String.prototype.trim`.
pub fn js_trim(text: &str) -> &str {
    text.trim_matches(js_space)
}

/// `text.replace(/\s+/g, " ")`.
pub fn collapse_space(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_space = false;
    for c in text.chars() {
        if js_space(c) {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    out
}

/// UTF-16 length, as `String.prototype.length`.
pub fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The last `units` UTF-16 code units of `text`, never splitting a character.
pub fn utf16_suffix(text: &str, units: usize) -> &str {
    let mut used = 0;
    for (index, character) in text.char_indices().rev() {
        used += character.len_utf16();
        if used > units {
            return &text[index + character.len_utf8()..];
        }
    }
    text
}

/// String comparison by UTF-16 code units, as `<` on strings.
pub fn utf16_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// `value.toFixed(digits)` for a non-negative number below 1e21: halves round up on the exact binary value.
pub fn to_fixed(value: f64, digits: usize) -> String {
    let exact = format!("{:.60}", value.abs());
    let (whole, fraction) = exact.split_once('.').unwrap_or((&exact, ""));
    let mut digits_text: Vec<u8> = whole.bytes().chain(fraction.bytes().take(digits)).collect();
    let rest = &fraction.as_bytes()[digits.min(fraction.len())..];
    if rest.first().is_some_and(|digit| *digit >= b'5') {
        let mut index = digits_text.len();
        loop {
            if index == 0 {
                digits_text.insert(0, b'1');
                break;
            }
            index -= 1;
            if digits_text[index] == b'9' {
                digits_text[index] = b'0';
            } else {
                digits_text[index] += 1;
                break;
            }
        }
    }
    let text = String::from_utf8(digits_text).unwrap_or_default();
    let split = text.len() - digits;
    let sign = if value < 0.0 { "-" } else { "" };
    if digits == 0 {
        format!("{sign}{text}")
    } else {
        format!("{sign}{}.{}", &text[..split], &text[split..])
    }
}

/// `path.isAbsolute` on POSIX.
pub fn is_absolute(path: &str) -> bool {
    path.starts_with('/')
}

/// `path.resolve(base, file)` on POSIX: lexical, without trailing slashes.
pub fn resolve(base: &str, file: &str) -> String {
    let joined = if is_absolute(file) {
        file.to_owned()
    } else {
        format!("{base}/{file}")
    };
    let mut parts: Vec<&str> = Vec::new();
    for part in joined.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            part => parts.push(part),
        }
    }
    format!("/{}", parts.join("/"))
}

/// `path.basename` on POSIX.
pub fn basename(path: &str) -> &str {
    let trimmed = path.trim_end_matches('/');
    trimmed.rsplit('/').next().unwrap_or(trimmed)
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn conversions_follow_javascript() {
        for (value, text) in [
            (1e21, "1e+21"),
            (1e20, "100000000000000000000"),
            (1.5e-7, "1.5e-7"),
            (0.000001, "0.000001"),
            (-2.5, "-2.5"),
            (123.456, "123.456"),
        ] {
            assert_eq!(js_number_text(value), text);
        }
        assert_eq!(js_string(Some(&json!(5))), "5");
        assert_eq!(js_string(Some(&json!(1.5))), "1.5");
        assert_eq!(js_string(Some(&json!(["a", null, 2]))), "a,,2");
        assert_eq!(number_of(Some(&json!(" 900 "))), 900.0);
        assert!(number_of(Some(&json!("x"))).is_nan());
        assert_eq!(to_fixed(0.125, 2), "0.13");
        assert_eq!(to_fixed(1.005, 2), "1.00");
        assert_eq!(to_fixed(9.999, 2), "10.00");
        assert_eq!(js_number(12.0), json!(12));
        assert_eq!(resolve("/a/b", "../c/./d/"), "/a/c/d");
        assert_eq!(basename("/a/b.txt"), "b.txt");
        assert_eq!(basename("/a/b/"), "b");
        assert_eq!(relative("/a/b", "/a/b/c"), "c");
        assert_eq!(relative("/a/b", "/a/x"), "../x");
        assert_eq!(utf16_suffix("ab😀", 2), "😀");
    }
}
