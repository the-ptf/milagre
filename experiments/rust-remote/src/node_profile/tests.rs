use super::json::{number, stringify};
use super::*;
use serde_json::json;

#[test]
fn numbers_print_as_javascript_does() {
    for (value, text) in [
        (0.0, "0"),
        (-0.0, "0"),
        (1.0, "1"),
        (1_733_000_000_123.0, "1733000000123"),
        (1.5, "1.5"),
        (-2.25, "-2.25"),
        (0.1, "0.1"),
        (1e21, "1e+21"),
        (1.5e21, "1.5e+21"),
        (1e20, "100000000000000000000"),
        (123_456_789_012_345_680_000.0, "123456789012345680000"),
        (1e-6, "0.000001"),
        (1e-7, "1e-7"),
        (1.25e-7, "1.25e-7"),
        (f64::MAX, "1.7976931348623157e+308"),
        (5e-324, "5e-324"),
    ] {
        assert_eq!(number(value), text, "{value:e}");
    }
}

#[test]
fn stringify_matches_json_stringify_with_two_spaces() {
    let value = json!({"a": [], "b": {}, "c": [1, {"d": "x\u{1}\"\\\n\u{2028}é"}], "e": null});
    assert_eq!(
        stringify(&value),
        "{\n  \"a\": [],\n  \"b\": {},\n  \"c\": [\n    1,\n    {\n      \"d\": \"x\\u0001\\\"\\\\\\n\u{2028}é\"\n    }\n  ],\n  \"e\": null\n}"
    );
}

#[test]
fn base64url_decoding_is_as_lenient_as_node() {
    assert_eq!(from_b64url("AQID").unwrap(), vec![1, 2, 3]);
    assert_eq!(from_b64url("AQI").unwrap(), vec![1, 2]);
    assert_eq!(
        from_b64url("AQJ").unwrap(),
        vec![1, 2],
        "trailing bits dropped"
    );
    assert_eq!(from_b64url("A").unwrap(), Vec::<u8>::new());
    assert!(from_b64url("AQ==").is_none());
    assert!(from_b64url("A+").is_none());
}

#[test]
fn identity_from_value_refuses_mismatched_keys() {
    let identity = Identity::generate(&mut rand_core::OsRng);
    let good = identity.to_value();
    assert_eq!(
        Identity::from_value(&good).unwrap().host_id(),
        identity.host_id()
    );
    let mut swapped = good.clone();
    swapped["box"]["publicKey"] = good["sign"]["publicKey"].clone();
    assert!(Identity::from_value(&swapped).is_err());
    let mut short = good;
    short["sign"]["secretKey"] = json!("AQID");
    assert!(Identity::from_value(&short).is_err());
}
