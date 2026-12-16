use serde_json::json;

use super::fake::Fake;
use crate::data::{Polled, poll_once};
use crate::live::browser;

fn publication() -> serde_json::Value {
    json!({
        "port": 41000,
        "prefix": "/abc",
        "pages": [
            { "id": "A", "chatId": "/work/app#1", "title": "Docs", "url": "https://docs.rs" },
            { "id": "B", "chatId": "box|/srv/api#4", "title": "Admin", "url": "http://localhost:3000" },
        ],
    })
}

#[test]
fn panel_pages_split_into_this_computers_and_other_computers_as_main_sends_them() {
    let [(panel, local), (others, remote)] = browser::requests(&publication());
    assert_eq!(panel, "browser:panel-pages");
    assert_eq!(
        local,
        json!([{ "port": 41000, "prefix": "/abc", "pages": [{ "id": "A", "chatId": "/work/app#1", "title": "Docs", "url": "https://docs.rs" }] }])
    );
    assert_eq!(others, "computers:browser-pages");
    assert_eq!(
        remote,
        json!([{
            "port": 41000,
            "prefix": "/abc",
            "pages": [{ "id": "B", "chatKey": "box|/srv/api#4", "title": "Admin", "url": "http://localhost:3000" }],
        }])
    );
}

#[test]
fn no_local_pages_publish_none_and_still_tell_other_computers() {
    let [(_, local), (_, remote)] = browser::requests(&json!({ "pages": [] }));
    assert_eq!(local, json!([{ "pages": [] }]));
    assert_eq!(remote, json!([{ "pages": [] }]));
}

#[test]
fn a_publication_reaches_the_host_and_is_kept_for_the_next_reconnect() {
    let fake = Fake::new();
    browser::publish(fake.as_ref(), &publication());
    assert_eq!(fake.methods(), ["browser:panel-pages", "computers:browser-pages"]);
    assert_eq!(fake.args("browser:panel-pages")[0]["pages"][0]["id"], "A");
    let again = browser::last().unwrap();
    assert_eq!(again[0].1, fake.args("browser:panel-pages"));
    assert_eq!(again[1].1, fake.args("computers:browser-pages"));
}

#[test]
fn a_paired_computers_route_is_the_port_the_host_opened() {
    let fake = Fake::new();
    fake.answer("computers:browser-proxy", json!({ "port": 51234 }));
    let Polled::Ready(port) = poll_once(browser::proxy(fake.as_ref(), "box")) else { panic!("pending") };
    assert_eq!(port.unwrap(), 51234);
    assert_eq!(fake.args("computers:browser-proxy"), json!(["box"]));
    let none = Fake::new();
    let Polled::Ready(missing) = poll_once(browser::proxy(none.as_ref(), "box")) else { panic!("pending") };
    assert!(missing.unwrap_err().to_string().contains("box"));
}
