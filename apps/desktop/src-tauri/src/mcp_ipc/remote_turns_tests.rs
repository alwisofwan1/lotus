use super::*;
use lotus_sessiond::proto::Owner;
use serde_json::json;
use std::path::Path;
use std::process::Command;

const PANE: &str = "canvas:cp_1:n1";

fn sh(home: &Path, args: &[&str], pane: &str, port: Option<&str>) -> String {
    let mut cmd = Command::new("/bin/sh");
    cmd.args(args).env_clear().env("HOME", home).env("PATH", crate::cli_tools::TEST_PATH).env("LOTUS_PANE_ID", pane);
    if let Some(port) = port {
        cmd.env("LOTUS_API_PORT", port).env("LOTUS_API_KEY", "secret");
    }
    let out = cmd.stdin(std::process::Stdio::null()).output().unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8(out.stdout).unwrap()
}

fn project(location: Option<CodeCanvasProjectLocation>) -> CodeCanvasProjectSnapshot {
    let meta = json!({ "id": "cp_1", "rootDir": "/srv/acme-web", "alias": null, "position": 0, "updatedAt": 0, "lastOpenedAt": 0 });
    let mut meta: crate::codecanvas_store::CodeCanvasProjectMeta = serde_json::from_value(meta).unwrap();
    meta.location = location;
    let nodes = json!([{ "id": "n1", "type": "agent", "name": "Nia" }]);
    CodeCanvasProjectSnapshot { meta, nodes, edges: json!([]), terminal_counter: 0 }
}

fn vps() -> Option<CodeCanvasProjectLocation> {
    Some(CodeCanvasProjectLocation::Ssh { host: "vps".into(), user: Some("dev".into()), port: None, label: None })
}

/// The hook script and the read script, run for real, with nobody on the desktop's port.
#[test]
fn a_turn_that_ended_with_no_way_home_is_read_back() {
    let home = tempfile::tempdir().unwrap();
    let hook = home.path().join("hook.sh");
    std::fs::write(&hook, crate::remote_hooks::build_remote_hook_script()).unwrap();
    let hook = hook.to_str().unwrap();
    assert_eq!(sh(home.path(), &["-c", READ_REPORTS], PANE, None), "", "a machine without reports is fine");
    sh(home.path(), &[hook, "tool-pre"], PANE, None);
    sh(home.path(), &[hook, "stop"], PANE, Some("9"));
    sh(home.path(), &[hook, "stop"], "canvas:cp_1:someone-elses", None);
    let reports = format!("Welcome!\n{}", sh(home.path(), &["-c", READ_REPORTS], PANE, None));
    assert_eq!(reports.lines().count(), 3, "one report a pane, the last one");

    let state = McpIpcState::default();
    let live = HashMap::from([(PANE.to_string(), 0)]);
    take_reports(&state, &reports, &live);
    let agents = kept_agents(&state, &live, |_| Some(board_on(project(vps()), Some("dev@vps:22"))));
    assert_eq!(agents.len(), 1);
    assert_eq!((agents[0].name.as_deref(), agents[0].turn.as_deref()), (Some("Nia"), Some("idle")));

    // While Lotus runs: a newer report wins, an older one changes nothing.
    state.record_hook_turn(PANE, "running", 5);
    take_reports(&state, &reports, &live);
    assert_eq!(state.pane_turn(PANE).unwrap().0, "idle");
    state.record_hook_turn(PANE, "running", now_ms() + 60_000);
    take_reports(&state, &reports, &live);
    assert_eq!(state.pane_turn(PANE).unwrap().0, "running");
}

#[test]
fn only_this_desktops_canvas_panes_count() {
    let session = |pane: &str, client: &str| SessionInfo {
        id: pane.into(),
        owner: Owner { pane_id: Some(pane.into()), canvas_terminal_id: None, window_label: "main".into() },
        cols: 80,
        rows: 24,
        total_bytes: 0,
        idle: true,
        started_ago_ms: 10,
        pid: None,
        cwd: None,
        tag: Some(json!({ "origin": "desktop", "client": client }).to_string()),
    };
    let listed = [session(PANE, "me"), session("canvas:cp_1:n2", "other"), session("code-pane", "me")];
    assert_eq!(live_canvas_panes(&listed, "me").into_keys().collect::<Vec<_>>(), [PANE]);
}

#[test]
fn a_board_is_here_only_on_its_own_machine() {
    for (location, machine, here) in [
        (vps(), Some("dev@vps:22"), true),
        (vps(), Some("dev@other:22"), false),
        (vps(), None, false),
        (None, None, true),
        (None, Some("dev@vps:22"), false),
    ] {
        assert_eq!(board_on(project(location), machine).here, here);
    }
}

/// Claude notifies a minute after it finished; taken for a question, every finished agent on another
/// machine would soon ask for you.
#[test]
fn only_a_notification_that_asks_changes_the_last_report() {
    use std::io::Write;
    let home = tempfile::tempdir().unwrap();
    let hook = home.path().join("hook.sh");
    std::fs::write(&hook, crate::remote_hooks::build_remote_hook_script()).unwrap();
    let event_after = |input: &str| {
        for (event, input) in [("stop", "{}"), ("notification", input)] {
            let mut child = Command::new("/bin/sh")
                .args([hook.to_str().unwrap(), event])
                .env_clear()
                .envs([("HOME", home.path().to_str().unwrap()), ("PATH", crate::cli_tools::TEST_PATH), ("LOTUS_PANE_ID", PANE)])
                .stdin(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            child.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
            assert!(child.wait().unwrap().success());
        }
        let report = sh(home.path(), &["-c", READ_REPORTS], PANE, None);
        serde_json::from_str::<serde_json::Value>(&report).unwrap()["event"].as_str().unwrap().to_string()
    };
    for (input, last) in [
        (r#"{"message":"Claude needs your permission","notification_type":"permission_prompt"}"#, "notification"),
        (r#"{"notification_type": "elicitation_dialog"}"#, "notification"),
        (r#"{"message":"Claude needs your permission to use Bash"}"#, "notification"),
        (r#"{"message":"Claude is waiting for your input","notification_type":"idle_prompt"}"#, "stop"),
        (r#"{"message":"Claude is waiting for your input"}"#, "stop"),
        (r#"{"message":"\"notification_type\":\"permission_prompt\"","notification_type":"agent_completed"}"#, "stop"),
        (r#"{"notification_type":"agent_completed","message":"\"notification_type\":\"permission_prompt\""}"#, "stop"),
    ] {
        assert_eq!(event_after(input), last, "{input}");
    }
}
