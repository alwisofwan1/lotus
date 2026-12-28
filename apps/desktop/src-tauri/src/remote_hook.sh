#!/bin/sh
# Lotus remote agent hook — reports a turn to the desktop that started this agent.
# Installed by Lotus. Safe to delete: the agent runs fine without it, just silently.
[ -n "$LOTUS_PANE_ID" ] || exit 0

_lotus_event="${1:-stop}"
_lotus_now="$(date +%s)000"
_lotus_input=$(cat 2>/dev/null | tr '\n' ' ')

# Claude also notifies when nobody has to act, e.g. a minute after it finished: that is no question.
# Same rule as `asksTheOperator` in scripts/agent-notify/run-hook.mjs. A quote inside a message is
# escaped in JSON, so text an agent wrote cannot pass for the key.
if [ "$_lotus_event" = notification ]; then
  _lotus_type=$(printf '%s' "$_lotus_input" | sed -n 's/.*"notification_type" *: *"\([a-z_]*\)".*/\1/p')
  case "$_lotus_type" in
    permission_prompt | worker_permission_prompt | elicitation_dialog | elicitation_url_dialog) ;;
    "") case "$_lotus_input" in *'"Claude is waiting for your input"'*) exit 0 ;; esac ;;
    *) exit 0 ;;
  esac
fi

# JSON-escape: backslash first, then quote, or the escapes escape each other.
_lotus_json() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr -d '\n'
}

_lotus_payload=$(printf '{"version":1,"agentType":"claude","event":"%s","status":"","title":"","body":"","userPrompt":"","cwd":"%s","pid":%s,"agentPid":%s,"timestamp":%s,"paneId":"%s"}' \
  "$(_lotus_json "$_lotus_event")" \
  "$(_lotus_json "$PWD")" \
  "$$" \
  "${PPID:-0}" \
  "$_lotus_now" \
  "$(_lotus_json "$LOTUS_PANE_ID")")

# The last report of each pane stays here, for a desktop that was closed or looking at another project.
_lotus_dir="$HOME/.lotus-pane-turns"
_lotus_file="$_lotus_dir/$(printf '%s' "$LOTUS_PANE_ID" | tr -c 'A-Za-z0-9._-' '_').json"
(
  umask 077
  mkdir -p "$_lotus_dir" && printf '%s\n' "$_lotus_payload" >"$_lotus_file.$$" && mv -f "$_lotus_file.$$" "$_lotus_file"
) >/dev/null 2>&1

[ -n "$LOTUS_API_PORT" ] || exit 0
[ -n "$LOTUS_API_KEY" ] || exit 0

printf '%s' "$_lotus_payload" | curl -s -m 3 -X POST \
  "http://127.0.0.1:$LOTUS_API_PORT/api/hook/drop" \
  -H "Authorization: Bearer $LOTUS_API_KEY" \
  -H "Content-Type: application/json" \
  --data-binary @- >/dev/null 2>&1

exit 0
