"use client";
import { waitOf, type ErrandAct } from "../../../domain/errand/errand";
import { errandWords } from "../../../domain/errand/words";
import type { BlockOf } from "../../../domain/story/story";
import { useErrands } from "../../../runtime/errand-client";
import { ErrandKept } from "../../errand/ErrandKept";
import { ErrandError } from "../../errand/ErrandLine";
import { ErrandTold } from "../../errand/ErrandTold";
import { useStoryDesk } from "../story-context";

/** A date LotusBot keeps: new in this story, or due now. */
export function ErrandBlock({ block }: { block: BlockOf<"errand"> }) {
  const { open } = useStoryDesk();
  const live = useErrands([block.errand]);
  const errand = live.errands?.[0];
  if (!errand) return <ErrandError error={live.error} />;
  const wait = waitOf(errand);
  const own = { errand, busy: live.busy, act: (what: ErrandAct) => live.act(errand.id, what) };
  return (
    <>
      {wait ? (
        <div className="story-links">
          <button type="button" className="story-link" onClick={(event) => open(wait.link, event)}>
            {errandWords(errand.lang).openItem}
          </button>
        </div>
      ) : block.told ? (
        <ErrandTold {...own} />
      ) : (
        <ErrandKept {...own} />
      )}
      <ErrandError error={live.error} />
    </>
  );
}
