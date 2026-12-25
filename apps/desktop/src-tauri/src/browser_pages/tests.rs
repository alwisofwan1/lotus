use super::*;

const WINDOW: &str = "main";

fn label(slot: &str) -> String {
    embedded_browser_preview_slot_label(WINDOW, Some(slot))
}
fn page(place: Place, id: &str, agent: bool) -> Option<PageId> {
    Some(PageId { place, id: id.into(), agent, by: None })
}
fn never(_: &str) -> bool {
    false
}
/// Opens a page in `slot`, as its place does. Returns the slots' labels that close for it.
fn open(pages: &BrowserPages, slot: &str, url: &str) -> Vec<String> {
    pages.know(WINDOW, slot, page(Place::Chat, slot, false));
    pages.sent(&label(slot), url);
    pages.touch(&label(slot), never)
}
fn view(pages: &BrowserPages, slot: &str) -> PageView {
    pages.snapshot(WINDOW).into_iter().find(|view| view.slot == slot).unwrap()
}

fn app() -> tauri::App<tauri::test::MockRuntime> {
    let app = tauri::test::mock_app();
    app.manage(BrowserPages::default());
    app
}

#[test]
fn whose_a_page_is_comes_from_its_record_not_its_name() {
    let app = app();
    let app = app.handle();
    let pages = pages(app).unwrap();
    // Names that read as something else.
    pages.know(WINDOW, "code-my-agent", page(Place::Code, "my-agent", false));
    pages.know(WINDOW, "c1", page(Place::Chat, "c1", false));
    pages.know(WINDOW, "c1-t2", page(Place::Chat, "c1", false));
    agent_begins(app, WINDOW, "c1");

    assert!(!is_agents(app, &label("code-my-agent")));
    assert_eq!(chat_of(app, &label("code-my-agent")), format!("{}-in-code", label("code-my-agent")));
    for tab in ["c1", "c1-t2", "c1-agent"] {
        assert_eq!(chat_of(app, &label(tab)), label("c1"));
    }
    assert!(is_agents(app, &agent_label(WINDOW, "c1")));
    assert!(!is_agents(app, &label("c1-t2")));
    assert!(!is_agents(app, &label("unknown-agent")), "nobody said so");
}

#[test]
fn the_page_seen_longest_ago_closes_past_the_budget() {
    let pages = BrowserPages::default();
    for slot in ["a", "b", "c", "d", "e"] {
        assert!(open(&pages, slot, "http://localhost:3000/").is_empty());
    }
    // Seen again: no longer the oldest.
    assert!(pages.touch(&label("a"), never).is_empty());
    assert_eq!(open(&pages, "f", "http://localhost:3000/"), [label("b")]);
}

#[test]
fn a_page_on_screen_or_in_an_agents_hands_never_closes() {
    let pages = BrowserPages::default();
    for slot in ["a", "b", "c", "d", "e"] {
        open(&pages, slot, "http://localhost:3000/");
    }
    pages.hold(&label("a"), true);
    pages.sent(&label("b"), "http://localhost:3000/");
    pages.know(WINDOW, "f", None);
    pages.sent(&label("f"), "http://localhost:3000/");
    assert_eq!(pages.touch(&label("f"), |it| it == label("b")), [label("c")]);
    assert!(pages.touch(&label("f"), |it| it != label("a")).is_empty(), "more than the budget, with nothing to spare");
    pages.hold(&label("a"), false);
    assert_eq!(pages.touch(&label("f"), never), [label("a")]);
}

#[test]
fn a_page_closed_to_save_memory_keeps_where_it_was() {
    let pages = BrowserPages::default();
    open(&pages, "a", "http://localhost:3000/");
    pages.loaded(&label("a"), &"http://localhost:3000/deep".parse().unwrap(), None);
    pages.titled(&label("a"), "Deep");
    pages.loaded(&label("a"), &"about:blank".parse().unwrap(), None);
    assert_eq!(pages.asleep(&label("a")).as_deref(), Some("http://localhost:3000/deep"));
    let kept = view(&pages, "a");
    assert!(!kept.open);
    assert_eq!((kept.asked.as_deref(), kept.title.as_deref()), (Some("http://localhost:3000/deep"), Some("Deep")));

    // A file goes back to its own address, not to where Lotus served it.
    open(&pages, "f", "file:///w/a.html");
    pages.loaded(&label("f"), &"http://127.0.0.1:9/x/a.html".parse().unwrap(), Some("file:///w/a.html".into()));
    assert_eq!(pages.asleep(&label("f")).as_deref(), Some("file:///w/a.html"));
}

#[test]
fn the_ui_finds_its_pages_again_after_a_reload() {
    let pages = BrowserPages::default();
    open(&pages, "a", "http://localhost:3000/");
    open(&pages, "b", "http://localhost:4000/");
    pages.know("other", "x", page(Place::Chat, "x", false));
    pages.loaded(&label("a"), &"http://localhost:3000/deep".parse().unwrap(), None);
    pages.shown(&label("a"));
    pages.hold(&label("a"), true);

    assert_eq!(pages.restarted(WINDOW).len(), 2);
    let all = pages.snapshot(WINDOW);
    assert_eq!(all.iter().map(|page| page.slot.as_str()).collect::<Vec<_>>(), ["a", "b"]);
    assert_eq!(all[0].asked.as_deref(), Some("http://localhost:3000/"));
    assert_eq!(all[0].here.as_deref(), Some("http://localhost:3000/deep"));
    assert!(all[0].open && all[0].shown > all[1].shown);
    for slot in ["c", "d", "e"] {
        open(&pages, slot, "http://localhost:3000/");
    }
    assert_eq!(open(&pages, "f", "http://localhost:3000/"), [label("a")], "the last UI no longer holds it");
}

#[test]
fn a_page_closed_for_good_is_gone_but_not_whose_it_was() {
    let app = app();
    let app = app.handle();
    let pages = pages(app).unwrap();
    agent_begins(app, WINDOW, "c1");
    let own = agent_label(WINDOW, "c1");
    pages.sent(&own, "http://localhost:3000/");
    pages.closed(&own);
    let left = view(&pages, "c1-agent");
    assert!(!left.open && left.asked.is_none());
    assert!(is_agents(app, &own));
    pages.window_closed(WINDOW);
    assert!(pages.snapshot(WINDOW).is_empty());
}

#[test]
fn a_moved_page_is_no_longer_its_old_agents() {
    use crate::browser_agent::BrowserAgents;
    use crate::browser_targets::{BrowserTargetRegistry, Grantee};
    let app = app();
    let app = app.handle();
    app.manage(BrowserAgents::default());
    app.manage(BrowserTargetRegistry::default());
    let (tab, chat) = (label("c1"), Grantee::Chat("c1".into()));
    let site = Url::parse("http://localhost:3000/").unwrap();
    know(app, WINDOW, "c1", page(Place::Chat, "c1", false));
    let bounds = crate::browser_preview::BrowserPreviewBounds { x: 0.0, y: 0.0, width: 800.0, height: 600.0 };
    targets(app).opened(&tab, bounds, site.clone());
    targets(app).grant_read(&tab, chat.clone(), &site).unwrap();
    agents(app).bind(&tab, Some((chat, "Mio".into())));

    // Said again, or not said: nothing changes.
    know(app, WINDOW, "c1", page(Place::Chat, "c1", false));
    know(app, WINDOW, "c1", None);
    assert!(agents(app).bound(&tab).is_some() && targets(app).read_grant(&tab).is_some());

    know(app, WINDOW, "c1", page(Place::Code, "p1", false));
    assert!(agents(app).bound(&tab).is_none());
    assert!(targets(app).read_grant(&tab).is_none());
    // What agents do there is not the chat's, though the page has the chat's name.
    assert_ne!(chat_of(app, &tab), chat_of(app, &label("c1-agent")));
}

#[test]
fn a_canvas_page_has_its_own_logins_and_its_own_budget() {
    assert_eq!((Place::Chat.jar(), Place::Code.jar(), Place::Canvas.jar()), (Jar::User, Jar::User, Jar::Agent));
    assert!(Place::Canvas.agents_are_free() && !Place::Chat.agents_are_free() && !Place::Code.agents_are_free());

    let pages = BrowserPages::default();
    let board = |id: &str| {
        let slot = format!("canvas-{id}");
        pages.know(WINDOW, &slot, page(Place::Canvas, id, false));
        pages.sent(&label(&slot), "http://localhost:3000/");
        pages.touch(&label(&slot), never)
    };
    for id in ["1", "2", "3", "4", "5", "6", "7", "8"] {
        assert!(board(id).is_empty());
    }
    // A full board closes nothing in Chat, and Chat nothing on the board.
    for slot in ["a", "b", "c", "d", "e"] {
        assert!(open(&pages, slot, "http://localhost:3000/").is_empty());
    }
    assert_eq!(board("9"), [label("canvas-1")]);
    assert_eq!(open(&pages, "f", "http://localhost:3000/"), [label("a")]);
}

#[test]
fn a_page_never_moves_to_a_place_with_other_logins() {
    let pages = BrowserPages::default();
    pages.know(WINDOW, "c1", page(Place::Chat, "c1", false));
    assert_eq!(pages.know(WINDOW, "c1", page(Place::Canvas, "t1", false)), News::None);
    assert_eq!(view(&pages, "c1").page, page(Place::Chat, "c1", false));
    pages.know(WINDOW, "canvas-t1", page(Place::Canvas, "t1", false));
    assert_eq!(pages.know(WINDOW, "canvas-t1", page(Place::Code, "p1", false)), News::None);
    assert_eq!(view(&pages, "canvas-t1").page, page(Place::Canvas, "t1", false));
    assert_eq!(pages.know(WINDOW, "c1", page(Place::Code, "p1", false)), News::Moved);
}

#[test]
fn each_terminals_browser_is_listed_once_its_agents_page_first() {
    let pages = BrowserPages::default();
    let show = |slot: &str, id: &str, agent: bool, url: &str| {
        pages.know(WINDOW, slot, page(Place::Canvas, id, agent));
        pages.sent(&label(slot), url);
        pages.shown(&label(slot));
    };
    show("canvas-t1", "t1", false, "http://localhost:1/");
    show("canvas-t1-agent", "t1", true, "http://localhost:2/");
    show("canvas-t2", "t2", false, "http://localhost:3/");
    show("canvas-t2-t2", "t2", false, "http://localhost:4/");
    open(&pages, "c1", "http://localhost:5/");
    let at = |url: &str| Some(url.to_string());
    assert_eq!(pages.canvas_browsers(), [("t1".to_string(), at("http://localhost:2/")), ("t2".to_string(), at("http://localhost:4/"))]);
    pages.closed(&label("canvas-t1-agent"));
    assert_eq!(pages.canvas_browsers()[0].1, at("http://localhost:1/"));
}

#[test]
fn an_agent_is_free_on_a_canvas_page_only() {
    use crate::browser_agent::rules::Rules;
    let app = app();
    let app = app.handle();
    let pages = pages(app).unwrap();
    pages.know(WINDOW, "c1", page(Place::Chat, "c1", false));
    pages.know(WINDOW, "canvas-t1", page(Place::Canvas, "t1", false));
    // The name alone frees nobody.
    pages.know(WINDOW, "canvas-t2", None);
    assert!(Rules::at(app, &label("canvas-t1")).free);
    for slot in ["c1", "canvas-t2", "nobody"] {
        assert!(!Rules::at(app, &label(slot)).free, "{slot}");
    }
    assert_eq!(canvas_agent_label(WINDOW, "t1"), label("canvas-t1-agent"));
}
