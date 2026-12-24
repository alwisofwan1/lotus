use super::*;
use std::fs;

const OWNER: &str = "lotus-browser-embed-main--chat";

/// A canonical temp folder with `files` in it.
fn disk(files: &[&str]) -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    for file in files {
        let path = base.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, b"x").unwrap();
    }
    (dir, base)
}

fn address(path: &Path) -> String {
    Url::from_file_path(path).unwrap().to_string()
}

fn app() -> tauri::App<tauri::test::MockRuntime> {
    let app = tauri::test::mock_app();
    app.manage(LocalFileServeStore::with_port(9877));
    app
}

#[test]
fn the_human_opens_a_file_outside_the_folder_and_an_agent_does_not() {
    let (_dir, base) = disk(&["chat/a.html", "other/my page.html"]);
    let (app, chat) = (app(), base.join("chat"));
    let (root, page) = (chat.to_str(), address(&base.join("other/my page.html")));

    assert!(serve_local_file(app.handle(), OWNER, &page, Files::Inside(root)).is_err());

    let (served, shown) = serve_local_file(app.handle(), OWNER, &page, Files::Anywhere(root)).unwrap();
    assert!(is_outside_page(&served), "{served}");
    assert_eq!(shown, page);
    assert_eq!(file_address(app.handle(), &served), Some(page));

    let (served, _) = serve_local_file(app.handle(), OWNER, &address(&chat.join("a.html")), Files::Anywhere(root)).unwrap();
    assert!(!is_outside_page(&served), "a file of the chat's own folder stays as it was");
}

#[test]
fn a_chat_without_a_folder_opens_files_too() {
    let (_dir, base) = disk(&["a.html"]);
    assert!(serve_local_file(app().handle(), OWNER, &address(&base.join("a.html")), Files::Anywhere(None)).is_ok());
}

#[test]
fn back_to_an_earlier_outside_file_still_works_until_the_browser_closes() {
    let (_dir, base) = disk(&["one/a.html", "two/b.html"]);
    let app = app();
    let open = |file: &str| serve_local_file(app.handle(), OWNER, &address(&base.join(file)), Files::Anywhere(None)).unwrap().0;
    let (first, second) = (open("one/a.html"), open("two/b.html"));
    assert_eq!(open("one/a.html"), first, "the same file keeps its address");
    let store = app.state::<LocalFileServeStore>();
    let root = |url: &Url| store.root_for(&served_parts(url).unwrap().0);
    assert_eq!(root(&first), Some(base.join("one")));
    assert_eq!(root(&second), Some(base.join("two")));
    store.remove(OWNER);
    assert_eq!((root(&first), root(&second)), (None, None));
}

#[test]
fn a_file_in_a_project_is_served_from_the_project() {
    let (_dir, base) = disk(&["site/.git/HEAD", "site/pages/a.html", "site/.drafts/b.html", "plain/c.html"]);
    assert_eq!(folder_around(&base.join("site/pages/a.html"), None), Some(base.join("site")));
    assert_eq!(folder_around(&base.join("site/.drafts/b.html"), None), Some(base.join("site/.drafts")));
    assert_eq!(folder_around(&base.join("plain/c.html"), None), Some(base.join("plain")));
}

#[test]
fn a_page_cannot_load_hidden_files_or_the_home_folder() {
    let home = Path::new("/Users/dev");
    let may = |root: &str, file: &str| may_load(Path::new(root), Path::new(file), Some(home));
    assert!(may("/Users/dev/site", "/Users/dev/site/css/a.css"));
    assert!(!may("/Users/dev/site", "/Users/dev/site/.env"));
    assert!(!may("/Users/dev/site", "/Users/dev/other/a.css"));
    assert!(may("/Users/dev", "/Users/dev/a.css"));
    assert!(!may("/Users/dev", "/Users/dev/Documents/a.txt"));
    assert!(!may("/", "/etc/hosts"));
}

#[test]
fn a_bad_address_says_what_is_wrong() {
    let (_dir, base) = disk(&["folder/a.html", "folder/.env"]);
    let why = |path: &str| find(&address(&base.join(path)), None).unwrap_err().to_string();
    assert!(why("folder/none.html").contains("no file at this address"));
    assert!(why("folder").contains("This is a folder"));
    assert!(why("folder/.env").contains("hidden"));
}

#[test]
fn a_tilde_is_the_home_folder() {
    let home = Some(Path::new("/Users/dev"));
    assert_eq!(with_home("file:///~/my%20site/a.html", home), "file:///Users/dev/my%20site/a.html");
    assert_eq!(with_home("file:///tmp/~/a.html", home), "file:///tmp/~/a.html");
}
