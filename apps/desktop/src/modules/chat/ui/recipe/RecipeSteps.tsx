"use client";
import { useContext } from "react";
import { finished, waitingStep } from "../../domain/recipe/recipe";
import { recipeText } from "../../domain/recipe/words";
import { useRecipeRun } from "../../runtime/recipe-client";
import { TurnActionsContext } from "../ChatTurnActions";
import { ErrandError } from "../errand/ErrandLine";

/** Where one use of a way is, live, with the button of the step that waits for the user. */
export function RecipeSteps({ id, live }: { id: string; live: boolean }) {
  const { run, busy, error, act } = useRecipeRun(id);
  const say = useContext(TurnActionsContext)?.say;
  if (!run) return <ErrandError error={error} />;
  const text = recipeText(run.lang);
  const waits = waitingStep(run);
  return (
    <div className="recipe-run">
      <ol className="recipe-steps" aria-label={run.title} aria-live="polite">
        {run.steps.map((step, i) => (
          <li key={i} data-state={step.state}>
            <span className="recipe-n" role="img" aria-label={`${text.step(i + 1)}, ${text.state[step.state]}`}>
              {step.state === "done" ? "✓" : step.state === "failed" ? "!" : i + 1}
            </span>
            <span>
              {step.text}
              {step.note ? <small>{step.note}</small> : step.state === "doing" && live && !run.stopped && <small>{text.running}</small>}
            </span>
            {step.ask && step.state === "todo" && !run.stopped && <span className="recipe-wait">{text.waits}</span>}
          </li>
        ))}
      </ol>
      {waits && say && (
        <div className="recipe-foot">
          <button
            type="button"
            className="story-btn story-btn--primary"
            disabled={busy}
            // The agent hears it as the user's next message.
            onClick={() => void act({ type: "go" }, () => say(text.goOnSaid(waits.text)))}
          >
            {waits.go || text.goOn}
          </button>
          <button type="button" className="story-btn story-btn--ghost" disabled={busy} onClick={() => void act({ type: "stop" })}>
            {text.stopHere}
          </button>
        </div>
      )}
      {run.stopped && (
        <p className="story-soft" role="status">
          {text.stopped}
        </p>
      )}
      {finished(run) && <p className="story-soft">{text.anyChange}</p>}
      <ErrandError error={error} />
    </div>
  );
}
