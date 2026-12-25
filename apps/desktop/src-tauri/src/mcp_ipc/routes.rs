//! What the MCP IPC routes promise their one client, the sidecar (`scripts/lotus-mcp-server.mjs`):
//! who may call them, and how long each may take.
//!
//! The sidecar gives up on a route after the time in `scripts/lotus-mcp-routes.json`. Before
//! this, that number and the Rust wait it must outlast were kept in step by comments only, and
//! they drifted: the sidecar dropped `/v1/dispatch-to-cell` after 5 s while a canvas agent's
//! message may take 9 s in Rust, so the agent heard "timeout" for a message that was delivered,
//! and a retry sent it twice. [`budgets`] names each route's longest Rust wait from the constants
//! the handlers use, and the tests hold the manifest to it.

use std::time::Duration;

use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::Response;

use super::SharedState;

/// The sidecar's timeouts, as it reads them.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) const SIDECAR_TIMEOUTS: &str = include_str!("../../../scripts/lotus-mcp-routes.json");

/// Every route takes the bearer secret. One layer instead of a check in each handler: a new
/// route cannot forget it, and the comparison is constant-time, so the secret cannot be learned
/// byte by byte from how fast a wrong guess is refused.
pub(crate) async fn require_bearer(State(state): State<SharedState>, request: Request, next: Next) -> Response {
    match super::check_auth(request.headers(), state.secret()) {
        Ok(()) => next.run(request).await,
        Err(refused) => refused,
    }
}

/// The longest each route can take in Rust before it answers, for the routes whose waits are
/// bounded by a named constant. The sidecar must wait longer (see the tests).
/// Runs a read-only route's work within `budget`. Past it the route answers 504 itself, before
/// the sidecar gives up: the agent hears what took too long instead of a bare timeout, and the
/// work is dropped (a `gh` child is killed with it). Only for reads — a write cut halfway would
/// leave half a change behind.
pub(crate) async fn within<T>(
    budget: Duration,
    what: &str,
    work: impl std::future::Future<Output = T>,
) -> Result<T, Response> {
    use axum::response::IntoResponse;
    tokio::time::timeout(budget, work).await.map_err(|_| {
        let message = format!("{what} took longer than {}s; try again, or ask for less", budget.as_secs());
        (axum::http::StatusCode::GATEWAY_TIMEOUT, message).into_response()
    })
}

/// Routes that only touch local state (the task store, a file, a registry) and wait on nothing.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) const LOCAL: &[&str] = &[
    "/v1/tasks/create",
    "/v1/tasks/update",
    "/v1/tasks/append-feedback-event",
    "/v1/tasks/list",
    "/v1/tasks/get",
    "/v1/canvas-themes/save",
    "/v1/browser/targets",
    "/v1/canvas-memory",
    "/v1/factory/save-spec",
    "/v1/gate/after",
    "/v1/chat-read",
    "/v1/chat-list",
    "/v1/automation-submit",
    "/v1/recipes",
];

/// Routes whose longest Rust wait is not traced to a named constant yet, so the sidecar's
/// timeout is their only bound — and a slow answer reaches the agent as "timeout" even when Rust
/// went on and finished. Each needs a decision (a Rust bound, or a traced budget); listed so a new
/// route cannot join them unnoticed.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) const UNTRACED: &[(&str, &str)] = &[
    // Its reads stop at GITHUB_READ_BUDGET; a write, after the approval card, is never cut.
    ("/v1/github", "a write after the approval card has no bound"),
    ("/v1/chat-delegate", "lists models, may reach another machine, makes a worktree and starts the agent"),
    ("/v1/chat-child", "sends to the child (which may start its bridge), or merges its git branch"),
    ("/v1/chat-manage", "archiving or deleting a chat stops its bridge"),
    ("/v1/automation", "creating one prepares its Google form over the network"),
];

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn budgets() -> Vec<(&'static str, Duration)> {
    use super::fleet_ops::dispatch;
    let ms = Duration::from_millis;
    let idle_ceiling = ms(super::WAIT_IDLE_CEILING_MS);
    vec![
        ("/v1/spawn-cell", super::fleet_ops::SPAWN_TIMEOUT),
        ("/v1/close-cell", super::fleet_ops::CLOSE_TIMEOUT),
        // An agent's target may need the whole poll, then a canvas agent's bus answer.
        ("/v1/dispatch-to-cell", dispatch::POLL_MAX + dispatch::CANVAS_TIMEOUT),
        ("/v1/read-cell-output", super::CELL_POLL_MAX),
        ("/v1/canvas-control", super::CANVAS_ANSWER_TIMEOUT),
        ("/v1/canvas-draw", super::CANVAS_ANSWER_TIMEOUT),
        ("/v1/canvas-read-shapes", super::CANVAS_ANSWER_TIMEOUT),
        ("/v1/canvas-collaboration", super::CANVAS_ANSWER_TIMEOUT),
        ("/v1/notes", crate::mcp_notes::CANVAS_WRITE_TIMEOUT),
        ("/v1/wait-cell-idle", super::CELL_POLL_MAX + idle_ceiling),
        ("/v1/gather-results", idle_ceiling),
        ("/v1/ensure-fleet", ms(super::ENSURE_FLEET_SPAWN_TIMEOUT_MS) + idle_ceiling),
        ("/v1/chat-wait", Duration::from_secs(super::CHAT_WAIT_MAX_SECS)),
        ("/v1/chat-machines", crate::chat_runtime::machines::LIST_TIMEOUT),
        // Stopping a turn asks the chat bridge, which may take its whole request time.
        ("/v1/chat-stop", crate::chat_runtime::bridge::REQUEST_TIMEOUT),
        ("/v1/notion-read", crate::mcp_automation::NOTION_READ_BUDGET),
        ("/v1/github-read", crate::mcp_automation::GITHUB_READ_BUDGET),
        // "Tell me when it is merged" first looks the pull request up.
        ("/v1/errands", crate::automation_host::errand::LOOK_UP_BUDGET),
        // A missing pane makes it ask the window to push the fleet again, once.
        ("/v1/list-fleet", ms(super::FLEET_PULL_ON_MISS_WAIT_MS)),
        ("/v1/gate", crate::chat_runtime::gate::TIMEOUT),
        // The proposal card waits as long as the gate's.
        ("/v1/lotusbot-propose", crate::chat_runtime::gate::TIMEOUT),
        ("/v1/browser/view", crate::browser_agent_view::VIEW_WAIT),
        ("/v1/browser/wait", crate::browser_agent_nav::WAIT_MAX + crate::browser_agent::steps::PICTURE_BUDGET),
        // The site question, then the picture and one page call (a snapshot is the longest read).
        (
            "/v1/browser/read",
            crate::browser_agent::ASK_TIMEOUT
                + ms(crate::canvas_browser_screenshot::SCREENSHOT_TIMEOUT_MAX_MS)
                + ms(crate::api_server::handlers::browser::CAPTURE_TIMEOUT_MAX_MS),
        ),
        // The site question, the page's preparing call, the question for a sensitive field (a
        // password, a payment, a file), then the action itself: two questions at most.
        (
            "/v1/browser/act",
            // `lotus_browser_run` starts its last step before RUN_STARTS ends.
            crate::browser_agent::run::RUN_STARTS
                + crate::browser_agent::run::LAST_LOOK
                + crate::browser_agent::ASK_TIMEOUT * 2
                + ms(crate::api_server::handlers::browser::CAPTURE_TIMEOUT_MAX_MS) * 2
                + crate::browser_agent::GLIDE
                + crate::browser_agent::steps::PICTURE_BUDGET * 2,
        ),
        // The browser gives a tab, then the site question, then opening the page and checking it.
        (
            "/v1/browser/navigate",
            crate::browser_agent_nav::OPEN_WAIT
                + crate::browser_agent_nav::BAR_WAIT
                + crate::browser_agent::ASK_TIMEOUT
                + crate::browser_agent_nav::START_WAIT
                + crate::browser_agent_nav::CHECK_BUDGET
                + crate::browser_agent::steps::PICTURE_BUDGET,
        ),
        // As above, and a tab that came to nothing is taken away again.
        (
            "/v1/browser/tabs",
            crate::browser_agent_nav::OPEN_WAIT * 2
                + crate::browser_agent_nav::BAR_WAIT * 2
                + crate::browser_agent::ASK_TIMEOUT
                + crate::browser_agent_nav::START_WAIT
                + crate::browser_agent_nav::CHECK_BUDGET
                + crate::browser_agent::steps::PICTURE_BUDGET,
        ),
        // The site question, the element's place, then the native picture.
        (
            "/v1/browser/screenshot",
            crate::browser_agent::ASK_TIMEOUT
                + crate::browser_agent_shot::RECT_BUDGET
                + ms(crate::canvas_browser_screenshot::SCREENSHOT_TIMEOUT_MAX_MS),
        ),
    ]
}

/// Calls `handler` the way the router does, auth layer included, for a module's own tests.
#[cfg(test)]
pub(crate) async fn call_guarded<H, T>(
    handler: H,
    state: SharedState,
    headers: axum::http::HeaderMap,
    body: serde_json::Value,
) -> (axum::http::StatusCode, String)
where
    H: axum::handler::Handler<T, SharedState>,
    T: 'static,
{
    use tower::ServiceExt;
    let app = axum::Router::new()
        .route("/", axum::routing::post(handler))
        .route_layer(axum::middleware::from_fn_with_state(state.clone(), require_bearer))
        .with_state(state);
    let mut request = axum::http::Request::post("/")
        .header("content-type", "application/json")
        .body(axum::body::Body::from(body.to_string()))
        .unwrap();
    request.headers_mut().extend(headers);
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(test)]
mod tests;
