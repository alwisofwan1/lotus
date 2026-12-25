//! The address a browser is asked to open: how it is read, and whether anything answers there.

use tauri::Url;

use super::AppError;

pub fn normalize_browser_preview_url(value: &str) -> Result<Url, AppError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::Other(
            "Browser preview URL is required.".to_string(),
        ));
    }

    if let Some((scheme, _)) = trimmed.split_once(':') {
        if is_url_scheme(scheme)
            && !scheme.contains('.')
            && !is_loopback_without_scheme(trimmed)
            && scheme != "http"
            && scheme != "https"
        {
            return Err(AppError::Other(format!(
                "Unsupported browser preview URL scheme: {scheme}"
            )));
        }
    }

    let candidate = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if is_loopback_without_scheme(trimmed) {
        format!("http://{trimmed}")
    } else {
        format!("https://{trimmed}")
    };

    let url = Url::parse(&candidate)
        .map_err(|err| AppError::Other(format!("Invalid browser preview URL: {err}")))?;

    match url.scheme() {
        "http" | "https" => Ok(url),
        scheme => Err(AppError::Other(format!(
            "Unsupported browser preview URL scheme: {scheme}"
        ))),
    }
}

/// Whether a Preview may load `value` now. A dev server still starting fails a load for good
/// (2026-11-11, -1004 in the unified log, then a blank page Reload could not bring back), so the
/// Preview waits for it instead. Async: the probe blocks up to 250 ms per address, and a sync
/// command would hold the main thread, freezing the whole window, once a second while it waits.
/// Whether a Preview can load `value` now: `"ok"`, `"refused"` (a local port nothing listens on
/// yet) or `"unknown-host"` (a name DNS does not know). WebKit reports neither of the last two to
/// wry, so without this the panel only says "Not loading" after `STALL_MS`.
pub async fn browser_preview_reachable(value: String) -> &'static str {
    if crate::canvas_browser_local_files::is_file_url(&value) {
        return "ok";
    }
    // A bad address is left for `open` to report.
    let Ok(url) = normalize_browser_preview_url(&value) else { return "ok" };
    let check = tauri::async_runtime::spawn_blocking(move || reachability(&url));
    // A slow resolver (offline, captive portal) is left to WebKit rather than holding the page.
    match tokio::time::timeout(std::time::Duration::from_millis(1500), check).await {
        Ok(Ok(answer)) => answer,
        _ => "ok",
    }
}

pub(super) fn reachability(url: &Url) -> &'static str {
    if loopback_refuses(url) {
        return "refused";
    }
    let Some(host) = url.host_str() else { return "ok" };
    // An IP needs no lookup; a name is looked up once here, which also warms the cache WebKit uses.
    if host.trim_start_matches('[').trim_end_matches(']').parse::<std::net::IpAddr>().is_ok() {
        return "ok";
    }
    if url.socket_addrs(|| None).is_err() { "unknown-host" } else { "ok" }
}

/// Whether `url` is a local address nothing listens on yet. Anything not local is left to load.
pub(crate) fn loopback_refuses(url: &Url) -> bool {
    let Some(host) = url.host_str() else { return false };
    let local = host.eq_ignore_ascii_case("localhost")
        || host
            .trim_start_matches('[')
            .trim_end_matches(']')
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback() || ip.is_unspecified());
    if !local {
        return false;
    }
    // WebKit tries every address `localhost` has (::1 and 127.0.0.1); so does this.
    let Ok(addrs) = url.socket_addrs(|| None) else { return false };
    let timeout = std::time::Duration::from_millis(250);
    !addrs.is_empty() && !addrs.iter().any(|addr| std::net::TcpStream::connect_timeout(addr, timeout).is_ok())
}

fn is_loopback_without_scheme(value: &str) -> bool {
    let host = value
        .split_once('/')
        .map(|(host, _)| host)
        .unwrap_or(value)
        .split_once(':')
        .map(|(host, _)| host)
        .unwrap_or(value);

    matches!(host, "localhost" | "127.0.0.1" | "0.0.0.0")
}

fn is_url_scheme(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };

    first.is_ascii_alphabetic()
        && chars.all(|char| char.is_ascii_alphanumeric() || matches!(char, '+' | '-' | '.'))
}
