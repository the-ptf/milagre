use std::path::PathBuf;

use rune::{ClipboardContent, ClipboardImage, Env, Runtime};

use super::TempDir;
use crate::app::{State, WINDOW_SIZE};
use crate::platform::clipboard::{ImageCopyError, copy_image_file, copy_rich_text, file_url_path, image_content, pasted_files};

fn png() -> Vec<u8> {
    ClipboardImage::from_rgba(2, 1, &[255, 0, 0, 255, 0, 0, 255, 255]).expect("image").png().to_vec()
}

fn runtime(clipboard: &rune::clipboard::MemoryClipboard) -> Runtime<State> {
    let mut rt = Runtime::new(State::fixture(), crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.use_clipboard(clipboard);
    rt.frame(0.0);
    rt
}

#[test]
fn rich_text_carries_its_html() {
    let clipboard = rune::clipboard::memory();
    let mut rt = runtime(&clipboard);
    rt.update(|_, tx| copy_rich_text(tx, "**hi**", Some("<b>hi</b>")));
    rt.frame(1.0 / 60.0);
    let content = clipboard.content().expect("copied");
    assert_eq!(content.text(), "**hi**");
    assert_eq!(content.html(), Some("<b>hi</b>"));

    rt.update(|_, tx| copy_rich_text(tx, "plain", None));
    rt.frame(2.0 / 60.0);
    let content = clipboard.content().expect("copied");
    assert_eq!((content.text(), content.html()), ("plain", None));
}

#[test]
fn an_image_file_copies_as_the_image_and_the_file() {
    let dir = TempDir::new("clipboard-image");
    let file = dir.file("shot.png", &png());
    let content = image_content(&file).expect("content");
    assert_eq!(content.image().map(ClipboardImage::size), Some((2, 1)));
    assert_eq!(content.files(), std::slice::from_ref(&file));

    let clipboard = rune::clipboard::memory();
    let mut rt = runtime(&clipboard);
    let mut copied = None;
    rt.update(|_, tx| copied = Some(copy_image_file(tx, &file)));
    rt.frame(1.0 / 60.0);
    assert_eq!(copied, Some(Ok(())));
    assert_eq!(clipboard.content().and_then(|c| c.image().map(ClipboardImage::size)), Some((2, 1)));
}

#[test]
fn an_image_that_cant_be_copied_says_why() {
    let dir = TempDir::new("clipboard-bad");
    let text = dir.file("notes.png", b"not a png");
    assert_eq!(image_content(&text).err(), Some(ImageCopyError::NotPng));
    assert_eq!(image_content(&dir.path().join("gone.png")).err(), Some(ImageCopyError::Unreadable));
    assert_eq!(ImageCopyError::Unreadable.to_string(), "That image is no longer there.");
}

#[test]
fn file_urls_become_paths() {
    assert_eq!(file_url_path("file:///Users/me/My%20Shot.png"), Some(PathBuf::from("/Users/me/My Shot.png")));
    assert_eq!(file_url_path("file://localhost/tmp/a"), Some(PathBuf::from("/tmp/a")));
    assert_eq!(file_url_path("file://server/share"), None);
    assert_eq!(file_url_path("https://x/y"), None);
    assert_eq!(file_url_path("file:///bad%2"), Some(PathBuf::from("/bad%2")));
}

#[test]
fn a_paste_brings_its_files() {
    let listed = ClipboardContent::new("ignored").with_files([PathBuf::from("/a.png")]);
    assert_eq!(pasted_files(&listed), [PathBuf::from("/a.png")]);
    let cleanshot = ClipboardContent::new("file:///tmp/one.png\n  file:///tmp/two%20b.png \nnot a url");
    assert_eq!(pasted_files(&cleanshot), [PathBuf::from("/tmp/one.png"), PathBuf::from("/tmp/two b.png")]);
    assert!(pasted_files(&ClipboardContent::new("hello")).is_empty());
}
