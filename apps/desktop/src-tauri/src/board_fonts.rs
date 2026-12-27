//! The fonts of a project, for a page on the Board (`board-page-dom.ts`). The page's frame loads nothing itself, so each
//! font goes in as data. Without its font a page has other line breaks than the finished code, and comparing the two
//! would show differences that are not there.
//!
//! A family is looked for where a project keeps one, nearest first: its own `@font-face` rules, an `@fontsource`
//! package, what Next.js built, a loose font file with the family's name, and last the font service the project links.

use base64::Engine;
use regex::Regex;
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::Duration;

#[derive(Serialize, Debug)]
pub struct BoardFont {
    /// As the page writes it.
    pub family: String,
    /// `@font-face` rules with the font inside.
    pub css: String,
}

const MAX_FILES: usize = 20_000;
const MAX_TEXT_BYTES: u64 = 1_500_000;
const MAX_FONT_BYTES: usize = 12_000_000;
const MAX_TOTAL_BYTES: usize = 24_000_000;
const MAX_FAMILIES: usize = 8;
/// Only services that exist to serve fonts, and only when the project links them itself.
const STYLE_HOSTS: [&str; 4] = ["fonts.googleapis.com", "api.fontshare.com", "fonts.bunny.net", "rsms.me"];
const FILE_HOSTS: [&str; 4] = ["fonts.gstatic.com", "cdn.fontshare.com", "fonts.bunny.net", "rsms.me"];
/// A font service sends woff2 only to a browser it knows.
const BROWSER: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

static FACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)@font-face\s*\{([^}]*)\}").unwrap());
static URL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"url\(\s*["']?([^"')]+)["']?\s*\)"#).unwrap());
static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"https://[^\s"'`)<>]+"#).unwrap());
static NEXT_NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^__(.+)_[0-9a-f]{6}$").unwrap());
static NEXT_IMPORT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?s)import\s*\{([^}]*)\}\s*from\s*["']next/font/google["']"#).unwrap());

/// "Plus Jakarta Sans", "Plus_Jakarta_Sans", "__Plus_Jakarta_Sans_1a2b3c" and "Plus Jakarta Sans Variable" are one family.
fn key(family: &str) -> String {
    let name = family.trim().trim_matches(['"', '\'']);
    let name = NEXT_NAME.captures(name).map_or(name, |c| c.get(1).unwrap().as_str());
    let plain: String = name.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect();
    plain.strip_suffix("variable").filter(|s| !s.is_empty()).map(str::to_owned).unwrap_or(plain)
}

fn field<'a>(rule: &'a str, name: &str) -> Option<&'a str> {
    rule.split(';').find_map(|line| {
        let (key, value) = line.split_once(':')?;
        key.trim().eq_ignore_ascii_case(name).then(|| value.trim())
    })
}

#[derive(Clone)]
enum Origin {
    File { css: PathBuf, root: PathBuf },
    Web(String),
}

#[derive(Clone)]
struct Face {
    weight: String,
    style: String,
    range: Option<String>,
    urls: Vec<String>,
    origin: Origin,
}

fn faces(css: &str, wanted: &str, origin: &Origin) -> Vec<Face> {
    FACE.captures_iter(css)
        .filter_map(|c| {
            let rule = c.get(1)?.as_str();
            if key(field(rule, "font-family")?) != wanted {
                return None;
            }
            let urls: Vec<String> = URL.captures_iter(rule).map(|u| u[1].to_owned()).filter(|u| !u.starts_with("data:")).collect();
            (!urls.is_empty()).then(|| Face {
                weight: field(rule, "font-weight").unwrap_or("400").to_owned(),
                style: field(rule, "font-style").unwrap_or("normal").to_owned(),
                range: field(rule, "unicode-range").map(str::to_owned),
                urls,
                origin: origin.clone(),
            })
        })
        .collect()
}

/// Whether a `unicode-range` holds one of the page's characters. Fonts for Japanese or Chinese come in a hundred parts.
fn covers(range: Option<&str>, chars: &[u32]) -> bool {
    let Some(range) = range else { return true };
    range.split(',').any(|part| {
        let part = part.trim().trim_start_matches(['U', 'u']).trim_start_matches('+');
        let (low, high) = part.split_once('-').map_or_else(|| (part.replace('?', "0"), part.replace('?', "F")), |(a, b)| (a.to_owned(), b.to_owned()));
        match (u32::from_str_radix(&low, 16), u32::from_str_radix(&high, 16)) {
            (Ok(low), Ok(high)) => chars.iter().any(|c| (low..=high).contains(c)),
            _ => false,
        }
    })
}

/// The kind of a font by its first bytes, so nothing but a font can leave the project this way.
fn font_type(bytes: &[u8]) -> Option<&'static str> {
    match bytes.get(..4)? {
        b"wOF2" => Some("woff2"),
        b"wOFF" => Some("woff"),
        b"OTTO" => Some("otf"),
        [0, 1, 0, 0] | b"true" => Some("ttf"),
        _ => None,
    }
}

fn read_font(path: &Path) -> Option<Vec<u8>> {
    let meta = path.metadata().ok().filter(|m| m.is_file() && m.len() as usize <= MAX_FONT_BYTES)?;
    let bytes = std::fs::read(path).ok().filter(|b| b.len() as u64 == meta.len())?;
    font_type(&bytes).map(|_| bytes)
}

/// The file a rule points at: beside its CSS, or from the root that the site is served from.
fn local_file(url: &str, css: &Path, root: &Path) -> Option<Vec<u8>> {
    let url = url.split(['?', '#']).next()?;
    if url.contains("://") || url.starts_with("//") {
        return None;
    }
    if let Some(built) = url.strip_prefix("/_next/") {
        let next = css.ancestors().find(|p| p.file_name().is_some_and(|n| n == ".next" || n == "dev"))?;
        return read_font(&next.join(built));
    }
    if let Some(rest) = url.strip_prefix('/') {
        let served = css.ancestors().take_while(|p| p.starts_with(root)).flat_map(|p| [p.join("public").join(rest), p.join("static").join(rest), p.join(rest)]);
        return served.into_iter().find_map(|p| read_font(&p));
    }
    read_font(&css.parent()?.join(url))
}

fn host_in(url: &str, hosts: &[&str]) -> bool {
    reqwest::Url::parse(url).is_ok_and(|u| u.scheme() == "https" && u.host_str().is_some_and(|h| hosts.contains(&h)))
}

/// Downloads once; after that the page has its font without a network.
async fn fetch(client: &reqwest::Client, url: &str, cache: &Path) -> Option<Vec<u8>> {
    use std::hash::{Hash, Hasher};
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    url.hash(&mut hash);
    let kept = cache.join(format!("{:016x}", hash.finish()));
    if let Ok(bytes) = std::fs::read(&kept) {
        return Some(bytes);
    }
    let response = client.get(url).send().await.ok()?.error_for_status().ok()?;
    if response.content_length().is_some_and(|n| n as usize > MAX_FONT_BYTES) {
        return None;
    }
    let bytes = response.bytes().await.ok().filter(|b| b.len() <= MAX_FONT_BYTES)?.to_vec();
    let _ = std::fs::create_dir_all(cache).and_then(|()| std::fs::write(&kept, &bytes));
    Some(bytes)
}

/// The project's own text that can name a font, and its loose font files.
struct Project {
    root: PathBuf,
    styles: Vec<(PathBuf, String)>,
    links: Vec<String>,
    next_google: HashSet<String>,
    files: Vec<PathBuf>,
}

fn has_ext(path: &Path, list: &[&str]) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| list.contains(&e.to_ascii_lowercase().as_str()))
}

fn read_project(root: &Path) -> Project {
    let mut project = Project { root: root.to_owned(), styles: vec![], links: vec![], next_google: HashSet::new(), files: vec![] };
    let walk = ignore::WalkBuilder::new(root).require_git(false).filter_entry(|e| e.file_name() != "node_modules").build();
    for entry in walk.flatten().take(MAX_FILES) {
        let path = entry.path();
        if has_ext(path, &["woff2", "woff", "ttf", "otf"]) {
            project.files.push(path.to_owned());
            continue;
        }
        let style = has_ext(path, &["css", "scss", "sass", "less"]);
        if !(style || has_ext(path, &["html", "tsx", "jsx", "ts", "js", "mjs", "vue", "svelte", "astro"])) || entry.metadata().map_or(true, |m| m.len() > MAX_TEXT_BYTES) {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(path) else { continue };
        project.links.extend(LINK.find_iter(&text).map(|m| m.as_str().replace("&amp;", "&")).filter(|u| host_in(u, &STYLE_HOSTS)));
        for c in NEXT_IMPORT.captures_iter(&text) {
            project.next_google.extend(c[1].split(',').map(|n| key(n.split(" as ").next().unwrap_or(n))));
        }
        if text.contains("@font-face") {
            project.styles.push((path.to_owned(), text));
        }
    }
    project.links.sort();
    project.links.dedup();
    project
}

fn css_in(dir: &Path, depth: usize) -> Vec<(PathBuf, String)> {
    let walk = ignore::WalkBuilder::new(dir).standard_filters(false).max_depth(Some(depth)).build();
    walk.flatten()
        .filter(|e| has_ext(e.path(), &["css"]) && e.metadata().is_ok_and(|m| m.len() <= MAX_TEXT_BYTES))
        .filter_map(|e| std::fs::read_to_string(e.path()).ok().filter(|t| t.contains("@font-face")).map(|t| (e.path().to_owned(), t)))
        .collect()
}

/// `@fontsource/inter` or `@fontsource-variable/inter`, also hoisted to a parent folder of a monorepo.
fn fontsource(root: &Path, family: &str) -> Vec<(PathBuf, String)> {
    let slug = family.trim().to_lowercase().split_whitespace().filter(|w| *w != "variable").collect::<Vec<_>>().join("-");
    if slug.is_empty() || slug.contains(['/', '\\', '.']) {
        return vec![];
    }
    root.ancestors()
        .take(4)
        .flat_map(|p| ["@fontsource-variable", "@fontsource"].map(|scope| p.join("node_modules").join(scope).join(&slug)))
        .find(|d| d.is_dir())
        .map(|d| css_in(&d, 1).into_iter().filter(|(p, _)| p.file_stem().is_some_and(|s| s == "index" || s == "wght" || s == "wght-italic" || s.to_string_lossy().starts_with(|c: char| c.is_ascii_digit()))).collect())
        .unwrap_or_default()
}

/// "Satoshi-BoldItalic.woff2" says what it is.
fn named_files(project: &Project, wanted: &str) -> Vec<Face> {
    const WEIGHTS: [(&str, &str); 14] = [
        ("variable", "100 900"), ("thin", "100"), ("extralight", "200"), ("ultralight", "200"), ("semibold", "600"), ("demibold", "600"), ("extrabold", "800"),
        ("ultrabold", "800"), ("light", "300"), ("medium", "500"), ("bold", "700"), ("black", "900"), ("heavy", "900"), ("regular", "400"),
    ];
    let mut found: Vec<Face> = vec![];
    for file in &project.files {
        let stem: String = file.file_stem().unwrap_or_default().to_string_lossy().chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect();
        let Some(rest) = stem.strip_prefix(wanted) else { continue };
        let italic = rest.contains("italic") || rest.contains("oblique");
        let rest = rest.replace("italic", "").replace("oblique", "").replace("wght", "variable");
        let weight = if rest.is_empty() { "400" } else if let Some((_, w)) = WEIGHTS.iter().find(|(n, _)| rest == *n) { *w } else if rest.len() == 3 && rest.ends_with("00") { rest.as_str() } else { continue };
        let style = if italic { "italic" } else { "normal" };
        // The same weight as woff2 and as ttf is one face.
        if found.iter().any(|f| f.weight == weight && f.style == style) {
            continue;
        }
        let name = file.file_name().unwrap_or_default().to_string_lossy().into_owned();
        found.push(Face { weight: weight.to_owned(), style: style.to_owned(), range: None, urls: vec![name], origin: Origin::File { css: file.clone(), root: project.root.clone() } });
    }
    found
}

fn local_faces(project: &Project, family: &str) -> Vec<Face> {
    let wanted = key(family);
    let read = |styles: &[(PathBuf, String)]| -> Vec<Face> {
        styles.iter().flat_map(|(css, text)| faces(text, &wanted, &Origin::File { css: css.clone(), root: project.root.clone() })).collect()
    };
    let own = read(&project.styles);
    if !own.is_empty() {
        return own;
    }
    let package = read(&fontsource(&project.root, family));
    if !package.is_empty() {
        return package;
    }
    let built = [".next/static", ".next/dev/static"].iter().map(|d| read(&css_in(&project.root.join(d), 4))).find(|f| !f.is_empty());
    built.unwrap_or_else(|| named_files(project, &wanted))
}

/// Where the project gets this family from the web: its own link, or Google for `next/font/google`.
fn web_styles(project: &Project, family: &str) -> Vec<String> {
    let wanted = key(family);
    let mut urls: Vec<String> = project.links.iter().filter(|u| key(&u.replace("%20", "")).contains(&wanted)).cloned().collect();
    if urls.is_empty() && project.next_google.contains(&wanted) {
        let name = family.trim().replace(' ', "+");
        urls = [":wght@100..900", ":wght@400;500;600;700", ""].iter().map(|w| format!("https://fonts.googleapis.com/css2?family={name}{w}&display=swap")).collect();
    }
    urls
}

async fn face_rule(face: &Face, family: &str, client: &reqwest::Client, cache: &Path) -> Option<String> {
    for url in &face.urls {
        let bytes = match &face.origin {
            Origin::File { css, root } => local_file(url, css, root),
            Origin::Web(sheet) => {
                let full = reqwest::Url::parse(sheet).ok()?.join(url).ok()?;
                if host_in(full.as_str(), &FILE_HOSTS) { fetch(client, full.as_str(), cache).await } else { None }
            }
        };
        let Some((bytes, kind)) = bytes.and_then(|b| font_type(&b).map(|k| (b, k))) else { continue };
        let range = face.range.as_ref().map(|r| format!("unicode-range:{r};")).unwrap_or_default();
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        return Some(format!("@font-face{{font-family:\"{family}\";font-weight:{};font-style:{};{range}src:url(data:font/{kind};base64,{data})}}", face.weight, face.style));
    }
    None
}

/// The rules for the families the project has. One it does not have is left out: the page falls back, and says so.
pub async fn for_page(root: PathBuf, families: Vec<String>, chars: String, cache: PathBuf) -> Vec<BoardFont> {
    let at = root.clone();
    let Ok(project) = tauri::async_runtime::spawn_blocking(move || read_project(&at)).await else { return vec![] };
    // Plain letters always: the next change to the page may bring new ones.
    let mut wanted: Vec<u32> = (0x20..0x7f).collect();
    wanted.extend(chars.chars().map(u32::from));
    let Ok(client) = reqwest::Client::builder().timeout(Duration::from_secs(12)).user_agent(BROWSER).build() else { return vec![] };
    let mut fonts = vec![];
    let mut total = 0;
    // The name goes back into CSS as text.
    for family in families.into_iter().filter(|f| !f.is_empty() && f.len() < 80 && !f.contains(['"', '\\', '<', '{', '}', '\n'])).take(MAX_FAMILIES) {
        let mut found = local_faces(&project, &family);
        if found.is_empty() {
            for sheet in web_styles(&project, &family) {
                let Some(css) = fetch(&client, &sheet, &cache).await.and_then(|b| String::from_utf8(b).ok()) else { continue };
                found = faces(&css, &key(&family), &Origin::Web(sheet));
                if !found.is_empty() {
                    break;
                }
            }
        }
        let mut seen = HashSet::new();
        let mut css = String::new();
        for face in found.iter().filter(|f| covers(f.range.as_deref(), &wanted)) {
            if total > MAX_TOTAL_BYTES || !seen.insert((face.weight.clone(), face.style.clone(), face.range.clone())) {
                continue;
            }
            if let Some(rule) = face_rule(face, &family, &client, &cache).await {
                total += rule.len();
                css.push_str(&rule);
            }
        }
        if !css.is_empty() {
            fonts.push(BoardFont { family, css });
        }
    }
    fonts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(files: &[(&str, &[u8])]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (name, bytes) in files {
            let path = dir.path().join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, bytes).unwrap();
        }
        dir
    }

    async fn css(dir: &tempfile::TempDir, family: &str) -> Option<String> {
        let fonts = for_page(dir.path().to_owned(), vec![family.into()], String::new(), dir.path().join("cache")).await;
        fonts.into_iter().next().map(|f| f.css)
    }

    #[test]
    fn one_family_has_many_spellings() {
        for name in ["Plus Jakarta Sans", "\"Plus Jakarta Sans\"", "Plus_Jakarta_Sans", "__Plus_Jakarta_Sans_1a2b3c", "Plus Jakarta Sans Variable"] {
            assert_eq!(key(name), "plusjakartasans");
        }
        assert_ne!(key("Inter"), key("Inter Tight"));
        assert_ne!(key("Inter"), key("Inter Fallback"));
    }

    #[test]
    fn a_range_is_kept_only_when_the_page_uses_it() {
        assert!(covers(Some("U+??, U+131"), &[0x41]));
        assert!(!covers(Some("U+0100-02BA"), &[0x41]));
        assert!(covers(Some("U+3040-309F"), &[0x3042]));
        assert!(covers(None, &[]));
    }

    #[tokio::test]
    async fn reads_own_rules_with_paths_from_the_site_root_and_beside_the_css() {
        let dir = project(&[
            ("src/app.css", b"@font-face{font-family:'Acme Sans';font-weight:700;src:url('/fonts/a.woff2') format('woff2')}@font-face{font-family:Acme Mono;src:url(../type/m.ttf)}"),
            ("public/fonts/a.woff2", b"wOF2data"),
            ("type/m.ttf", &[0, 1, 0, 0, 9]),
        ]);
        let sans = css(&dir, "Acme Sans").await.unwrap();
        assert!(sans.contains("font-family:\"Acme Sans\";font-weight:700") && sans.contains("data:font/woff2;base64,"));
        assert!(css(&dir, "Acme Mono").await.unwrap().contains("data:font/ttf"));
        assert!(css(&dir, "Other").await.is_none());
    }

    #[tokio::test]
    async fn reads_fontsource_next_and_named_files() {
        let dir = project(&[
            ("node_modules/@fontsource/ibm-plex-sans/500.css", b"@font-face{font-family:'IBM Plex Sans';font-weight:500;src:url(./files/p.woff2)}"),
            ("node_modules/@fontsource/ibm-plex-sans/files/p.woff2", b"wOF2p"),
            (".next/static/css/app/layout.css", b"@font-face{font-family:'__Montserrat_25bb35';font-weight:700;src:url(/_next/static/media/m.woff2)}"),
            (".next/static/media/m.woff2", b"wOF2m"),
            ("assets/Satoshi-BoldItalic.woff2", b"wOF2s"),
            ("assets/SatoshiDisplay-Bold.woff2", b"wOF2x"),
        ]);
        assert!(css(&dir, "IBM Plex Sans").await.unwrap().contains("font-weight:500"));
        assert!(css(&dir, "Montserrat").await.unwrap().contains("font-family:\"Montserrat\";font-weight:700"));
        let satoshi = css(&dir, "Satoshi").await.unwrap();
        assert!(satoshi.contains("font-weight:700;font-style:italic") && satoshi.matches("@font-face").count() == 1);
    }

    #[tokio::test]
    async fn gives_out_nothing_that_is_not_a_font() {
        let dir = project(&[("a.css", b"@font-face{font-family:Acme;src:url(.env)}@font-face{font-family:Acme;src:url(https://example.com/a.woff2)}"), (".env", b"SECRET=1")]);
        assert!(css(&dir, "Acme").await.is_none());
    }

    #[test]
    fn asks_only_a_service_the_project_links() {
        let dir = project(&[
            ("index.html", br#"<link href="https://fonts.googleapis.com/css2?family=Press+Start+2P&amp;display=swap"><link href="https://example.com/css?family=Evil">"#),
            ("layout.tsx", b"import { Inter, Roboto_Mono as Mono } from \"next/font/google\";"),
        ]);
        let read = read_project(dir.path());
        assert_eq!(web_styles(&read, "Press Start 2P"), ["https://fonts.googleapis.com/css2?family=Press+Start+2P&display=swap"]);
        assert!(web_styles(&read, "Roboto Mono")[0].contains("family=Roboto+Mono:wght@100..900"));
        assert!(web_styles(&read, "Evil").is_empty());
        assert!(!host_in("https://fonts.googleapis.com.example.com/x", &STYLE_HOSTS));
    }

    /// Real services. Run by hand: `cargo test board_fonts -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn loads_from_the_real_services() {
        let dir = project(&[
            ("index.html", br#"<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap"><link href="https://api.fontshare.com/v2/css?f[]=satoshi@700&display=swap">"#),
            ("layout.tsx", b"import { Lora } from \"next/font/google\";"),
        ]);
        for family in ["Inter", "Satoshi", "Lora"] {
            let css = css(&dir, family).await.unwrap_or_default();
            println!("{family}: {} faces, {} KB", css.matches("@font-face").count(), css.len() / 1024);
            assert!(css.contains("data:font/woff2"));
        }
    }
}
