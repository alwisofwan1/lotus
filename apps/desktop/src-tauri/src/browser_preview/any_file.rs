//! A file the human opens in the Preview from anywhere on this Mac, as they open a website.
//!
//! An agent and a Canvas browser stay inside one folder (`map_local_file_url`). A human's address
//! may also be outside it: the file is then served from a small folder around it, under a token
//! of its own that marks it as outside. That mark keeps three rules:
//! - an agent asks before it reads or uses the page (`browser_agent_policy::is_trusted`);
//! - the page cannot load hidden files (`.env`, `.ssh`) that lie near it;
//! - a page that lies directly in the home folder, or above it, reaches only the files beside it.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, Runtime, Url};

use crate::canvas_browser_local_files::{map_local_file_url, LocalFileServe, LocalFileServeStore, LOCAL_FILE_SERVE_PREFIX};
use crate::AppError;

const OUTSIDE: &str = "out-";

/// Which files an address may open.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Files<'a> {
    /// Only this folder: an agent asked.
    Inside(Option<&'a str>),
    /// Any file: the human asked. The folder is the chat's or pane's own.
    Anywhere(Option<&'a str>),
}

pub(crate) fn new_outside_token() -> String {
    format!("{OUTSIDE}{}", uuid::Uuid::new_v4().simple())
}

pub(crate) fn is_outside_token(token: &str) -> bool {
    token.starts_with(OUTSIDE)
}

fn served_parts(url: &Url) -> Option<(String, String)> {
    if url.host_str() != Some("127.0.0.1") {
        return None;
    }
    let (token, tail) = url.path().strip_prefix(&format!("/{LOCAL_FILE_SERVE_PREFIX}/"))?.split_once('/')?;
    Some((token.to_string(), tail.to_string()))
}

/// Whether `url` is a file the human opened from outside the agent's folder.
pub(crate) fn is_outside_page(url: &Url) -> bool {
    served_parts(url).is_some_and(|(token, _)| is_outside_token(&token))
}

/// The `file://` address of a page Lotus serves, for the address bar; `None` for any other page.
pub(crate) fn file_address<R: Runtime>(app: &AppHandle<R>, url: &Url) -> Option<String> {
    let (token, tail) = served_parts(url)?;
    let root = app.try_state::<LocalFileServeStore>()?.root_for(&token)?.canonicalize().ok()?;
    let mut shown = Url::from_directory_path(root).ok()?.join(&format!("./{tail}")).ok()?;
    shown.set_query(url.query());
    shown.set_fragment(url.fragment());
    Some(shown.to_string())
}

/// `~/page.html`, which the address bar sends as `file:///~/page.html`.
fn with_home(value: &str, home: Option<&Path>) -> String {
    let rest = value.trim().strip_prefix("file:///~/");
    let folder = home.and_then(|home| Url::from_directory_path(home).ok());
    match (rest, folder) {
        (Some(rest), Some(folder)) => format!("{folder}{rest}"),
        _ => value.trim().to_string(),
    }
}

fn has_hidden_part(relative: &Path) -> bool {
    relative.components().any(|part| part.as_os_str().to_string_lossy().starts_with('.'))
}

/// The home folder and those above it hold everything, so a page there gets no folders below it.
fn is_wide(folder: &Path, home: Option<&Path>) -> bool {
    folder.parent().is_none() || home.is_some_and(|home| home.starts_with(folder))
}

/// The folder to serve `file` from: its Git project, so `../style.css` loads, else its own folder.
fn folder_around(file: &Path, home: Option<&Path>) -> Option<PathBuf> {
    let own = file.parent()?;
    let project = own.ancestors().find(|folder| folder.join(".git").exists());
    let fits = |folder: &&Path| {
        !is_wide(folder, home) && file.strip_prefix(folder).is_ok_and(|relative| !has_hidden_part(relative))
    };
    Some(project.filter(fits).unwrap_or(own).to_path_buf())
}

/// Whether a page served from `root` may load `file` (both canonical).
fn may_load(root: &Path, file: &Path, home: Option<&Path>) -> bool {
    file.strip_prefix(root).is_ok_and(|relative| {
        !has_hidden_part(relative) && (!is_wide(root, home) || relative.components().count() == 1)
    })
}

fn home() -> Option<PathBuf> {
    dirs::home_dir()?.canonicalize().ok()
}

/// The route's check for a token that marks an outside page.
pub(crate) fn may_serve(root: &Path, file: &Path) -> bool {
    root.canonicalize().is_ok_and(|root| may_load(&root, file, home().as_deref()))
}

/// The file at `value` and the folder to serve it from.
fn find(value: &str, home: Option<&Path>) -> Result<(String, PathBuf), AppError> {
    let failed = |why: &str| AppError::Other(why.to_string());
    let file = Url::parse(value)
        .ok()
        .and_then(|url| url.to_file_path().ok())
        .ok_or_else(|| failed("This is not a file address on this computer."))?;
    let file = file.canonicalize().map_err(|err| match err.kind() {
        std::io::ErrorKind::PermissionDenied => failed("Lotus may not read this file. Allow it in System Settings › Privacy & Security."),
        _ => failed("There is no file at this address. Check the path."),
    })?;
    if file.is_dir() {
        return Err(failed("This is a folder. Open a file in it, for example index.html."));
    }
    let root = folder_around(&file, home).ok_or_else(|| failed("This file has no folder."))?;
    if !may_load(&root, &file, home) {
        return Err(failed("Lotus does not open hidden files in the browser."));
    }
    let address = Url::from_file_path(&file).map_err(|_| failed("This is not a file address on this computer."))?;
    Ok((address.to_string(), root))
}

/// Maps a `file://` address to the localhost page that shows it, and starts to serve its folder.
/// WKWebView cannot load a `file://` page with the files it needs, so the page goes through the
/// API server. `owner` is the browser's label; its tokens end when it closes.
pub(crate) fn serve_local_file<R: Runtime>(
    app: &AppHandle<R>,
    owner: &str,
    value: &str,
    files: Files<'_>,
) -> Result<(Url, String), AppError> {
    let store = app
        .try_state::<LocalFileServeStore>()
        .ok_or_else(|| AppError::Other("Local file serving is unavailable.".into()))?;
    let inside = |value: &str, root: Option<&str>| -> Result<LocalFileServe, AppError> {
        let root = root.ok_or_else(|| AppError::Other("Local files need a folder to open from.".into()))?;
        let served = map_local_file_url(value, Path::new(root), &store.token_for(owner), store.port())?;
        store.register(owner, PathBuf::from(root));
        Ok(served)
    };
    let served = match files {
        Files::Inside(root) => inside(value, root)?,
        Files::Anywhere(root) => {
            let home = home();
            let value = with_home(value, home.as_deref());
            match inside(&value, root) {
                Ok(served) => served,
                Err(_) => {
                    let (address, folder) = find(&value, home.as_deref())?;
                    let token = store.register_outside(owner, folder.clone());
                    map_local_file_url(&address, &folder, &token, store.port())?
                }
            }
        }
    };
    Ok((served.serve, served.display))
}

#[cfg(test)]
#[path = "any_file_tests.rs"]
mod tests;
