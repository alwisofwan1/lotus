use std::collections::BTreeSet;
use std::time::Duration;

use super::*;

/// What the sidecar adds on top of a Rust wait: the loopback hop, JSON, and a slow machine.
const SLACK: Duration = Duration::from_secs(2);

/// Called by agent hooks and health checks, not by the sidecar.
const NOT_FROM_THE_SIDECAR: [&str; 3] = ["/v1/ping", "/v1/hook/stop", "/v1/hook/permission"];

fn manifest() -> serde_json::Value {
    serde_json::from_str(SIDECAR_TIMEOUTS).expect("lotus-mcp-routes.json parses")
}

fn sidecar_timeout(path: &str) -> Duration {
    let manifest = manifest();
    let ms = manifest["routes"][path].as_u64().or_else(|| manifest["default"].as_u64()).expect("a timeout");
    Duration::from_millis(ms)
}

/// The routes this router serves, read from its source.
fn rust_routes() -> BTreeSet<String> {
    let source = include_str!("../../mcp_ipc.rs");
    let start = source.find("fn router(state: SharedState)").expect("the router");
    let end = start + source[start..].find(".with_state(").expect("the router's end");
    paths_in(&source[start..end])
}

/// The IPC paths the sidecar calls, read from its source.
fn sidecar_routes() -> BTreeSet<String> {
    let mut paths = paths_in(include_str!("../../../../scripts/lotus-mcp-server.mjs"));
    paths.extend(paths_in(include_str!("../../../../scripts/lotus-mcp-browser-tools.mjs")));
    paths.extend(paths_in(include_str!("../../../../scripts/lotus-mcp-remind-tools.mjs")));
    paths.extend(paths_in(include_str!("../../../../scripts/lotus-mcp-recipe-tools.mjs")));
    paths
}

fn paths_in(text: &str) -> BTreeSet<String> {
    text.split('"')
        .skip(1)
        .step_by(2)
        .filter(|s| s.starts_with("/v1/") && s[4..].chars().all(|c| c.is_ascii_lowercase() || c == '-' || c == '/'))
        .map(str::to_string)
        .collect()
}

#[test]
fn the_sidecar_and_the_router_name_the_same_routes() {
    let rust = rust_routes();
    let sidecar = sidecar_routes();
    assert!(rust.len() > 40, "read too few routes: {rust:?}");
    let missing: Vec<_> = sidecar.difference(&rust).collect();
    assert!(missing.is_empty(), "the sidecar calls routes Rust does not serve: {missing:?}");
    let unused: Vec<_> = rust
        .difference(&sidecar)
        .filter(|path| !NOT_FROM_THE_SIDECAR.contains(&path.as_str()))
        .collect();
    assert!(unused.is_empty(), "Rust serves routes nothing calls: {unused:?}");
}

#[test]
fn every_timeout_in_the_manifest_is_for_a_real_route() {
    let rust = rust_routes();
    let manifest = manifest();
    let stale: Vec<&String> =
        manifest["routes"].as_object().unwrap().keys().filter(|path| !rust.contains(*path)).collect();
    assert!(stale.is_empty(), "lotus-mcp-routes.json names routes that do not exist: {stale:?}");
}

#[test]
fn the_sidecar_waits_longer_than_every_route_can_take() {
    let rust = rust_routes();
    for (path, budget) in budgets() {
        assert!(rust.contains(path), "{path} is not a route");
        let timeout = sidecar_timeout(path);
        assert!(
            timeout >= budget + SLACK,
            "{path}: the sidecar gives up after {timeout:?}, but Rust may take {budget:?} (+{SLACK:?} slack)"
        );
    }
}

/// Every route is accounted for: it has a budget, does only local work, or is named as untraced.
#[test]
fn every_route_is_bounded_or_named_as_untraced() {
    let budgeted: BTreeSet<&str> = budgets().into_iter().map(|(path, _)| path).collect();
    for path in rust_routes() {
        let path = path.as_str();
        let kinds = [
            budgeted.contains(path),
            LOCAL.contains(&path),
            UNTRACED.iter().any(|(p, _)| *p == path),
            NOT_FROM_THE_SIDECAR.contains(&path),
        ];
        assert_eq!(
            kinds.iter().filter(|k| **k).count(),
            1,
            "{path}: give it a budget in routes.rs, or list it in LOCAL or UNTRACED (exactly one)"
        );
    }
}

#[tokio::test]
async fn a_read_past_its_budget_is_answered_by_rust_first() {
    let started = std::time::Instant::now();
    let slow = tokio::time::sleep(Duration::from_secs(30));
    let refused = within(Duration::from_millis(50), "reading the page", slow).await.unwrap_err();
    assert_eq!(refused.status(), axum::http::StatusCode::GATEWAY_TIMEOUT);
    assert!(started.elapsed() < Duration::from_secs(2));
    let bytes = axum::body::to_bytes(refused.into_body(), usize::MAX).await.unwrap();
    assert!(String::from_utf8_lossy(&bytes).contains("reading the page took longer than"));
}
