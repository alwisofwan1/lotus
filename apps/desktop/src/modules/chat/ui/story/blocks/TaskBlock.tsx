"use client";
import { useEffect, useState } from "react";
import type { BlockOf } from "../../../domain/story/story";
import { getStoryProjects, lastTaskProject, rememberTaskProject, type StoryProject } from "../../../runtime/story-client";
import { OPEN_TASK_EVENT, type OpenTaskDetail } from "../../timeline/MorningBrief";
import { SendBox } from "../SendBox";
import { SentNote } from "../SentNote";
import { useStoryDesk, useStoryPart } from "../story-context";

/** Work someone handed over: keep it as a task, then let them know if the user likes. */
export function TaskBlock({ block }: { block: BlockOf<"task"> }) {
  const { words, outcome, act } = useStoryDesk();
  const { signal } = useStoryPart();
  const [title, setTitle] = useState(block.title);
  const [projects, setProjects] = useState<StoryProject[] | null>(null);
  const [project, setProject] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [telling, setTelling] = useState(false);
  const done = signal ? outcome(signal.key) : {};
  const settled = Boolean(done.task || done.skip);

  useEffect(() => {
    if (settled) return;
    let live = true;
    getStoryProjects().then(
      (all) => {
        if (!live) return;
        setProjects(all);
        setProject((all.find((p) => p.id === lastTaskProject()) ?? all[0])?.id ?? "");
      },
      () => live && setProjects([]),
    );
    return () => {
      live = false;
    };
  }, [settled]);

  if (!signal) return null;

  const run = async (what: Parameters<typeof act>[1]) => {
    setBusy(true);
    setError(null);
    try {
      await act(signal.key, what);
      if (what.type === "task") rememberTaskProject(what.workspaceId);
    } catch (reason) {
      setError(String(reason));
    }
    setBusy(false);
  };

  if (done.task) {
    const { taskId, workspaceId, number, title: saved } = done.task;
    return (
      <>
        <p className="story-done" role="status">
          <b>{words.savedTask(number)}</b> {saved}
        </p>
        {done.reply ? (
          <SentNote person={signal.person} text={done.reply.text} />
        ) : telling ? (
          <SendBox signal={signal} draft={block.tell} link />
        ) : (
          <div className="story-links">
            {block.tell && (
              <button type="button" className="story-link" onClick={() => setTelling(true)}>
                {words.tell(signal.person)}
              </button>
            )}
            <button
              type="button"
              className="story-link"
              onClick={() => window.dispatchEvent(new CustomEvent<OpenTaskDetail>(OPEN_TASK_EVENT, { detail: { taskId, workspaceId } }))}
            >
              {words.openTask}
            </button>
          </div>
        )}
      </>
    );
  }
  if (done.skip) return <p className="story-soft">{words.skipped}</p>;

  return (
    <>
      <div className="story-note">
        <input aria-label={words.taskTitle} value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} />
        <button
          type="button"
          className="story-btn story-btn--primary"
          disabled={busy || !title.trim() || !project}
          onClick={() => void run({ type: "task", title: title.trim(), workspaceId: project })}
        >
          {words.addTask}
        </button>
        <small>
          {projects && projects.length > 0 && (
            <select aria-label={words.project} value={project} disabled={busy} onChange={(event) => setProject(event.target.value)}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          {projects?.length === 0 && words.noProject}
          {projects?.length !== 0 && block.detail && <span> · {block.detail}</span>}
        </small>
      </div>
      {error && (
        <p className="story-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="story-link" disabled={busy} onClick={() => void run({ type: "skip" })}>
        {words.skip}
      </button>
    </>
  );
}
