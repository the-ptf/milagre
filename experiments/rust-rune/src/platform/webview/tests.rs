use super::*;

fn spec(id: &str) -> WebSpec {
    WebSpec {
        id: id.into(),
        source: WebSource::Url("http://localhost:3000".into()),
        session: Session::this_computer(),
        rect: [10.0, 20.0, 300.0, 200.0],
        visible: true,
        radius: 14.0,
        chat: Some("/fixture/app:chat-1".into()),
    }
}

#[test]
fn a_failed_load_says_why_as_main_does() {
    assert_eq!(
        errors::load_error(-102, "net::ERR_CONNECTION_REFUSED", "http://127.0.0.1:5173/app", false),
        "Nothing is answering at 127.0.0.1:5173. Is the server running?"
    );
    assert_eq!(
        errors::load_error(-105, "net::ERR_NAME_NOT_RESOLVED", "http://no-such-host.invalid/", false),
        "no-such-host.invalid could not be found."
    );
    assert_eq!(
        errors::load_error(-120, "net::ERR_SOCKS_CONNECTION_FAILED", "http://localhost:1/", true),
        "Its computer couldn't reach localhost:1. Is the server running there?"
    );
    assert_eq!(
        errors::load_error(-120, "net::ERR_SOCKS_CONNECTION_FAILED", "http://localhost:1/", false),
        "The page didn't load (ERR_SOCKS_CONNECTION_FAILED)."
    );
    assert_eq!(errors::load_error(-7, "", "https://example.com/", false), "The page didn't load (-7).");
}

#[test]
fn a_run_without_a_window_records_and_loads_nothing() {
    set_host(Box::<Recorder>::default());
    assert!(!live());
    sync(&[spec("a"), spec("b")]);
    command("a", PageCommand::Reload);
    clear_session(&Session::this_computer());
    let (ids, commands, cleared) =
        recorded(|r| (r.specs.iter().map(|s| s.id.clone()).collect::<Vec<_>>(), r.commands.clone(), r.cleared.len())).unwrap();
    assert_eq!(ids, ["a", "b"]);
    assert_eq!(commands, [("a".to_owned(), PageCommand::Reload)]);
    assert_eq!(cleared, 1);
    recorded(|r| r.events.push(PageEvent::Gone { id: "a".into() }));
    assert_eq!(drain(), [PageEvent::Gone { id: "a".into() }]);
    assert!(drain().is_empty());
}

#[test]
fn installing_in_a_headless_run_keeps_the_recorder() {
    set_host(Box::<Recorder>::default());
    if rune::is_headless() {
        install(|| {}, None);
        assert!(!live());
    }
}
