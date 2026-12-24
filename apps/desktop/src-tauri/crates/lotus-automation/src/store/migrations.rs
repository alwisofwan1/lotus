//! The schema, one step per version. Never edit a shipped step; append a new one.

pub(super) const MIGRATIONS: &[&str] = &[
    // v1
    "
    CREATE TABLE automations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      trigger_json TEXT NOT NULL,
      action_json TEXT NOT NULL,
      outputs_json TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at_ms INTEGER NOT NULL
    );
    CREATE TABLE runs (
      id TEXT PRIMARY KEY,
      automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
      idempotency_key TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      finished_at_ms INTEGER,
      detail TEXT,
      UNIQUE (automation_id, idempotency_key)
    );
    CREATE INDEX runs_by_status ON runs(status);
    ",
    // v2: drafts. Never edit a shipped migration; append a new one.
    "
    CREATE TABLE drafts (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL UNIQUE REFERENCES runs(id) ON DELETE CASCADE,
      automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      subject TEXT NOT NULL,
      content_json TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL
    );
    ",
    // v3: draft lifecycle.
    "
    ALTER TABLE drafts ADD COLUMN status TEXT NOT NULL DEFAULT 'pending';
    ALTER TABLE drafts ADD COLUMN sent_url TEXT;
    CREATE INDEX drafts_by_status ON drafts(status);
    ",
    // v4: Slack trigger state.
    "
    CREATE TABLE slack_seen (
      automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      at_ms INTEGER NOT NULL,
      PRIMARY KEY (automation_id, key)
    );
    CREATE TABLE slack_cursors (channel TEXT PRIMARY KEY, ts TEXT NOT NULL);
    CREATE TABLE slack_own_reactions (
      channel TEXT NOT NULL, ts TEXT NOT NULL, name TEXT NOT NULL,
      PRIMARY KEY (channel, ts, name)
    );
    ",
    // v5: schedule triggers — the instant each automation was last checked up to.
    "
    CREATE TABLE schedule_cursors (
      automation_id TEXT PRIMARY KEY REFERENCES automations(id) ON DELETE CASCADE,
      at_ms INTEGER NOT NULL
    );
    ",
    // v6: failed runs in a row pause an automation; only runs after this rowid count.
    "
    ALTER TABLE automations ADD COLUMN streak_floor INTEGER NOT NULL DEFAULT 0;
    ",
    // v7: the Slack thread each PR was last asked about in, whatever its run did,
    // so a later review of that PR (the Review button) can still reply there;
    // and when a draft was sent.
    "
    CREATE TABLE pr_slack_threads (
      automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
      pr TEXT NOT NULL,
      context_json TEXT NOT NULL,
      at_ms INTEGER NOT NULL,
      PRIMARY KEY (automation_id, pr)
    );
    ALTER TABLE drafts ADD COLUMN sent_at_ms INTEGER;
    ",
    // v8: the agent session a run kept, so it can be reopened in a pane.
    "
    ALTER TABLE runs ADD COLUMN session_json TEXT;
    ",
    // v9: what any request source acted on, not only Slack; and a PR review no longer needs a
    // GitHub review request, so its `reviewer_team` goes (ADR-0041).
    "
    ALTER TABLE slack_seen RENAME TO trigger_seen;
    UPDATE automations SET action_json = json_remove(action_json, '$.config.reviewer_team')
      WHERE json_extract(action_json, '$.kind') = 'pr_review';
    ",
    // v10: what each run was handed, so one cut off by a shutdown can run again at the next start —
    // once: `resumed` marks the second try, which is never resumed itself.
    "
    ALTER TABLE runs ADD COLUMN payload_json TEXT;
    ALTER TABLE runs ADD COLUMN resumed INTEGER NOT NULL DEFAULT 0;
    ",
    // v11: feedback in the existing Slack review thread, retained across restarts.
    "CREATE TABLE review_feedback (
        automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
        pr TEXT NOT NULL, event_id TEXT NOT NULL, content_json TEXT NOT NULL,
        PRIMARY KEY (automation_id, pr, event_id)
    );",
    // v12: how far each review thread has been read, so a catch-up also sees replies.
    "CREATE TABLE slack_thread_cursors (
        channel TEXT NOT NULL, thread_ts TEXT NOT NULL, ts TEXT NOT NULL,
        PRIMARY KEY (channel, thread_ts)
    );",
    // v13: Slack requests GitHub or the engine could not take yet, tried again at the next catch-up.
    "CREATE TABLE slack_retries (
        automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
        channel TEXT NOT NULL, message_ts TEXT NOT NULL,
        request_json TEXT NOT NULL, attempts INTEGER NOT NULL, at_ms INTEGER NOT NULL,
        PRIMARY KEY (automation_id, channel, message_ts)
    );",
    // v14: a PR keeps every Slack thread it was asked about in, so a second engineer's thread
    // is still read for replies after a first one asked about the same PR.
    "
    CREATE TABLE pr_slack_threads_v14 (
      automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
      pr TEXT NOT NULL,
      channel TEXT NOT NULL,
      thread_ts TEXT NOT NULL,
      context_json TEXT NOT NULL,
      at_ms INTEGER NOT NULL,
      PRIMARY KEY (automation_id, pr, channel, thread_ts)
    );
    INSERT INTO pr_slack_threads_v14 (automation_id, pr, channel, thread_ts, context_json, at_ms)
      SELECT automation_id, pr, COALESCE(json_extract(context_json, '$.channel'), ''),
             COALESCE(json_extract(context_json, '$.thread_ts'), ''), context_json, at_ms
      FROM pr_slack_threads;
    DROP TABLE pr_slack_threads;
    ALTER TABLE pr_slack_threads_v14 RENAME TO pr_slack_threads;
    ",
    // v15: other Slack threads that asked for a run's review while it was already under way;
    // Send replies in each of them too.
    "CREATE TABLE run_slack_threads (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        channel TEXT NOT NULL, thread_ts TEXT NOT NULL, context_json TEXT NOT NULL,
        PRIMARY KEY (run_id, channel, thread_ts)
    );",
    // v16: a sent review's Slack reply, held until every review of its thread is sent or
    // dismissed, so the thread gets one message (ADR-0052 §8).
    "CREATE TABLE slack_reply_holds (
        draft_id TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
        channel TEXT NOT NULL, thread_ts TEXT NOT NULL, context_json TEXT NOT NULL,
        review_url TEXT NOT NULL, held_at_ms INTEGER NOT NULL, posted_at_ms INTEGER,
        PRIMARY KEY (draft_id, channel, thread_ts)
    );",
    // v17: when LotusBot reminds the user of a told message (ADR-0072). One per message of a story.
    "CREATE TABLE reminders (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        signal TEXT NOT NULL,
        at_ms INTEGER NOT NULL, set_ms INTEGER NOT NULL,
        state TEXT NOT NULL, wrote_ms INTEGER,
        PRIMARY KEY (run_id, signal)
    );
    CREATE INDEX reminders_by_state ON reminders(state, at_ms);",
    // v18: what LotusBot keeps in mind for a date or until something happens (ADR-0072). No link
    // to runs: an errand outlives the story it came from.
    "CREATE TABLE errands (
        id TEXT PRIMARY KEY, state TEXT NOT NULL, created_ms INTEGER NOT NULL, body_json TEXT NOT NULL
    );
    CREATE INDEX errands_by_state ON errands(state, created_ms);",
    // v19: the ways of working the user taught, and each use of one (ADR-0074).
    "CREATE TABLE recipes (
        id TEXT PRIMARY KEY, state TEXT NOT NULL, created_ms INTEGER NOT NULL, body_json TEXT NOT NULL
    );
    CREATE INDEX recipes_by_state ON recipes(state, created_ms);
    CREATE TABLE recipe_runs (
        id TEXT PRIMARY KEY, recipe_id TEXT NOT NULL, started_ms INTEGER NOT NULL, body_json TEXT NOT NULL
    );",
];
