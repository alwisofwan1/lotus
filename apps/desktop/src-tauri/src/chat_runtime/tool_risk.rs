//! Every Lotus MCP tool's risk class and outside-content flag (ADR-0070 §4, §13). One table, so a
//! new tool cannot be added without deciding both: `every_lotus_tool_is_classified` reads the
//! sidecar's tool list and fails on a name that is missing here.
//!
//! Risky tools ask the user on an approval card when LotusBot or a chat it started calls them
//! (`gate.rs`). An outside tool's result carries text from outside Lotus (GitHub, Notion, a web page):
//! it reaches the model wrapped as untrusted, and in the same turn a prompt sent on to another agent
//! needs the card too, because the text may hide instructions.

use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rule {
    Safe,
    Risky,
    /// Risky for some arguments only: `lotus_chat_manage` delete.
    DeleteAction,
    /// Risky when one call may close more than one agent (`lotus_ensure_fleet` lowering a count).
    BulkClose,
    /// Sends a prompt on to another agent: risky once the turn has read outside content.
    SendsPrompt,
}

#[derive(Debug)]
pub struct ToolClass {
    pub name: &'static str,
    pub rule: Rule,
    /// Its result carries text from outside Lotus.
    pub outside: bool,
}

const fn t(name: &'static str, rule: Rule, outside: bool) -> ToolClass {
    ToolClass { name, rule, outside }
}

use Rule::*;

pub const TOOLS: &[ToolClass] = &[
    // Chat
    t("lotus_chat_list", Safe, false),
    t("lotus_chat_read", Safe, false),
    t("lotus_chat_manage", DeleteAction, false),
    t("lotus_chat_delegate", SendsPrompt, false),
    t("lotus_chat_machines", Safe, false),
    t("lotus_chat_tell", SendsPrompt, false),
    t("lotus_chat_wait", Safe, false),
    t("lotus_chat_stop", Safe, false),
    t("lotus_chat_answer", Safe, false),
    t("lotus_chat_merge", Risky, false),
    t("lotus_chat_discard", Risky, false),
    // LotusBot's Soul / About you change: its own card is the click (proposal.rs).
    t("lotus_propose_change", Safe, false),
    // Fleet and terminal cells
    t("lotus_list_fleet", Safe, false),
    t("lotus_spawn_cell", SendsPrompt, false),
    t("lotus_dispatch_to_cell", SendsPrompt, false),
    t("lotus_read_cell_output", Safe, false),
    t("lotus_wait_cell_idle", Safe, false),
    // Ends an agent and removes its pane: "delete a cell" in the spec (#381).
    t("lotus_close_cell", Risky, false),
    t("lotus_ensure_fleet", BulkClose, false),
    t("lotus_focus_cell", Safe, false),
    t("lotus_gather_results", Safe, false),
    // Tasks
    t("lotus_list_tasks", Safe, false),
    t("lotus_get_task", Safe, false),
    t("lotus_create_task", Safe, false),
    t("lotus_update_task", Safe, false),
    t("lotus_complete_task", Safe, false),
    t("lotus_request_task_review", Safe, false),
    t("lotus_append_task_feedback_event", Safe, false),
    // Automations: saved switched off, and a run's output is a draft the user sends.
    // Reminders: Lotus's own list, told only to the user; a title can quote Slack or GitHub.
    t("lotus_remind_set", Safe, false),
    t("lotus_remind_list", Safe, true),
    t("lotus_remind_end", Safe, false),
    // Ways of working (ADR-0074): an agent only drafts; the user's click on the card saves.
    t("lotus_recipe_propose", Safe, false),
    t("lotus_recipe_list", Safe, false),
    t("lotus_recipe_start", Safe, false),
    t("lotus_recipe_step", Safe, false),
    t("lotus_automation_list", Safe, false),
    t("lotus_automation_options", Safe, false),
    t("lotus_automation_create", Safe, false),
    t("lotus_automation_update", Safe, false),
    t("lotus_automation_submit", Safe, false),
    t("lotus_automation_delete", Risky, false),
    // Factory: saving a spec starts nothing, the user approves it in the panel.
    t("lotus_factory_save_spec", Safe, false),
    // Notes and canvas
    t("lotus_notes_read", Safe, false),
    t("lotus_notes_write", Safe, false),
    t("lotus_arrange_canvas", Safe, false),
    t("lotus_save_canvas_theme", Safe, false),
    t("lotus_canvas_draw", Safe, false),
    t("lotus_canvas_draw_diagram", Safe, false),
    t("lotus_canvas_list_participants", Safe, false),
    t("lotus_canvas_mark_blocked", Safe, false),
    t("lotus_canvas_read_assignment", Safe, false),
    t("lotus_canvas_read_shapes", Safe, false),
    t("lotus_canvas_record_evidence", Safe, false),
    t("lotus_canvas_memory_list", Safe, false),
    t("lotus_canvas_memory_search", Safe, false),
    t("lotus_canvas_memory_write", Safe, false),
    t("lotus_canvas_memory_archive", Safe, false),
    t("lotus_canvas_memory_restore", Safe, false),
    t("lotus_canvas_memory_promote", Safe, false),
    // Outside readers
    t("lotus_github_read", Safe, true),
    t("lotus_notion_read", Safe, true),
    // LotusBot's GitHub reads (#390): GET only, as the user's gh login; what they return is outside text.
    t("lotus_github_review_queue", Safe, true),
    t("lotus_github_read_item", Safe, true),
    t("lotus_github_search", Safe, true),
    t("lotus_github_notifications", Safe, true),
    // LotusBot's GitHub writes (#391): each waits for the card, which names target, change and login.
    t("lotus_github_comment", Risky, false),
    t("lotus_github_create_issue", Risky, false),
    t("lotus_github_request_reviewers", Risky, false),
    t("lotus_github_labels", Risky, false),
    t("lotus_github_assignees", Risky, false),
    t("lotus_github_rerun_checks", Risky, false),
    t("lotus_github_merge", Risky, false),
    t("lotus_github_close", Risky, false),
    // The Lotus Browser: every result can carry the page's own text.
    t("lotus_browser_open", Safe, true),
    t("lotus_browser_navigate", Safe, true),
    t("lotus_browser_back", Safe, true),
    t("lotus_browser_forward", Safe, true),
    t("lotus_browser_reload", Safe, true),
    t("lotus_browser_snapshot", Safe, true),
    t("lotus_browser_screenshot", Safe, true),
    t("lotus_browser_inspect", Safe, true),
    // Each of its steps passes the browser's own gates, as a single action does.
    t("lotus_browser_run", Safe, true),
    t("lotus_browser_search", Safe, true),
    t("lotus_browser_logs", Safe, true),
    t("lotus_browser_targets", Safe, true),
    t("lotus_browser_tabs", Safe, true),
    t("lotus_browser_wait_for", Safe, true),
    t("lotus_browser_click", Safe, true),
    t("lotus_browser_hover", Safe, true),
    t("lotus_browser_type", Safe, true),
    t("lotus_browser_press_key", Safe, true),
    t("lotus_browser_fill_form", Safe, true),
    t("lotus_browser_select_option", Safe, true),
    t("lotus_browser_scroll", Safe, true),
    t("lotus_browser_viewport", Safe, true),
    t("lotus_browser_annotation", Safe, true),
];

pub fn class_of(tool: &str) -> Option<&'static ToolClass> {
    TOOLS.iter().find(|c| c.name == tool)
}

/// The prompt a `SendsPrompt` tool passes on, shown whole on the card.
pub fn prompt_of(tool: &str, args: &Value) -> String {
    let text = |key: &str| args[key].as_str().filter(|s| !s.trim().is_empty()).map(str::to_string);
    let found = match tool {
        "lotus_chat_delegate" => text("prompt"),
        "lotus_chat_tell" => text("text"),
        "lotus_spawn_cell" => text("initialPrompt"),
        "lotus_dispatch_to_cell" => text("task").or_else(|| text("command")),
        _ => None,
    };
    found.unwrap_or_default()
}

/// Whether a `SendsPrompt` call sends a prompt at all (a spawn without `initialPrompt` does not).
pub fn sends_prompt(tool: &str, args: &Value) -> bool {
    !prompt_of(tool, args).is_empty()
}

/// Whether one item of a chat's timeline brought in outside text (#401): a Lotus outside tool, any
/// other MCP server (Slack, Notion, a browser…), a web fetch or search, or a command that reaches
/// the network (`gh`, `curl`, `wget`). Best-effort, like the risky command patterns: it reads the
/// tool's name and the command line, not what came back.
pub fn item_reads_outside(item: &serde_json::Value) -> bool {
    match item["kind"].as_str() {
        Some("tool") => {
            let name = item["name"].as_str().unwrap_or_default();
            // Claude: mcp__<server>__<tool>. Codex: "<server> · <tool>".
            let (server, tool) = match name.strip_prefix("mcp__") {
                Some(rest) => rest.split_once("__").unwrap_or((rest, "")),
                None => name.split_once(" · ").unwrap_or(("", name)),
            };
            if tool.starts_with("lotus_") && class_of(tool).is_some() {
                return class_of(tool).is_some_and(|c| c.outside);
            }
            !server.is_empty() || matches!(tool, "WebFetch" | "WebSearch" | "web_fetch" | "web_search")
        }
        Some("command") => item["command"]
            .as_str()
            .unwrap_or_default()
            .split(|c: char| c.is_whitespace() || ";|&()`$\"'".contains(c))
            .any(|word| matches!(word, "gh" | "curl" | "wget" | "http" | "https" | "xh")),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The tool names the Lotus MCP sidecar offers, read from its source.
    fn sidecar_tools() -> Vec<String> {
        let read = |file: &str| {
            std::fs::read_to_string(format!("{}/../scripts/{file}", env!("CARGO_MANIFEST_DIR"))).expect("the sidecar source")
        };
        let source = ["lotus-mcp-server.mjs", "lotus-mcp-browser-tools.mjs", "lotus-mcp-remind-tools.mjs", "lotus-mcp-recipe-tools.mjs"].map(read).join("\n");
        let mut names: Vec<String> = source
            .lines()
            .filter_map(|line| line.trim().strip_prefix("name: \"lotus_"))
            .filter_map(|rest| rest.split('"').next())
            .map(|rest| format!("lotus_{rest}"))
            .collect();
        names.sort();
        names.dedup();
        names
    }

    #[test]
    fn every_lotus_tool_is_classified() {
        let tools = sidecar_tools();
        assert!(tools.len() > 50, "read too few tools: {tools:?}");
        let missing: Vec<&String> = tools.iter().filter(|name| class_of(name).is_none()).collect();
        assert!(missing.is_empty(), "give these a risk class and an outside flag in tool_risk.rs: {missing:?}");
        let stale: Vec<&str> = TOOLS.iter().map(|c| c.name).filter(|name| !tools.iter().any(|t| t == name)).collect();
        assert!(stale.is_empty(), "no longer offered by the sidecar: {stale:?}");
    }

    #[test]
    fn an_item_that_brought_in_outside_text_is_recognised() {
        use serde_json::json;
        let outside = [
            json!({ "kind": "tool", "name": "mcp__lotus__lotus_github_read_item" }),
            json!({ "kind": "tool", "name": "mcp__lotus-dev__lotus_notion_read" }),
            json!({ "kind": "tool", "name": "lotus · lotus_github_search" }),
            json!({ "kind": "tool", "name": "mcp__slack__read_channel" }),
            json!({ "kind": "tool", "name": "WebFetch" }),
            json!({ "kind": "command", "command": "gh issue view 12 --repo acme/acme-web" }),
            json!({ "kind": "command", "command": "cd /repo && curl -s https://example.com" }),
        ];
        for item in outside {
            assert!(item_reads_outside(&item), "{item}");
        }
        let inside = [
            json!({ "kind": "tool", "name": "mcp__lotus__lotus_list_tasks" }),
            json!({ "kind": "tool", "name": "TodoWrite" }),
            json!({ "kind": "command", "command": "bun run test" }),
            json!({ "kind": "command", "command": "git log --oneline -5" }),
            json!({ "kind": "fileRead", "path": "/repo/README.md" }),
            json!({ "kind": "search", "query": "fn gate" }),
        ];
        for item in inside {
            assert!(!item_reads_outside(&item), "{item}");
        }
    }

    #[test]
    fn each_tool_is_listed_once() {
        let mut names: Vec<&str> = TOOLS.iter().map(|c| c.name).collect();
        names.sort();
        let before = names.len();
        names.dedup();
        assert_eq!(before, names.len());
    }

    #[test]
    fn the_prompt_each_sender_passes_on() {
        let args = serde_json::json!({ "prompt": "fix it", "text": "next", "initialPrompt": "boot", "task": "do", "command": "ls" });
        assert_eq!(prompt_of("lotus_chat_delegate", &args), "fix it");
        assert_eq!(prompt_of("lotus_chat_tell", &args), "next");
        assert_eq!(prompt_of("lotus_spawn_cell", &args), "boot");
        assert_eq!(prompt_of("lotus_dispatch_to_cell", &args), "do");
        assert!(!sends_prompt("lotus_spawn_cell", &serde_json::json!({ "provider": "claude" })));
    }
}
