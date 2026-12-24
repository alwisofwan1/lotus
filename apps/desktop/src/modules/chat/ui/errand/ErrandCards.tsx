"use client";
import "@/styles/lotusbot-story.css";
import { useContext } from "react";
import { openLink } from "@/lib/link-router";
import type { TouchedErrands } from "../../domain/errand/errand";
import { errandWords } from "../../domain/errand/words";
import { useErrands } from "../../runtime/errand-client";
import { FileLinksContext } from "../ChatFiles";
import { ErrandKept } from "./ErrandKept";
import { ErrandError } from "./ErrandLine";
import { ErrandList } from "./ErrandList";
import { ErrandWatched } from "./ErrandWatched";

/** Under a reply that set, ended or listed reminders: what they are now, with their buttons. */
export function ErrandCards({ touched }: { touched: TouchedErrands }) {
  const { errands, busy, error, act } = useErrands(touched.ids);
  const browse = useContext(FileLinksContext)?.browse;
  if (!errands?.length) return <ErrandError error={error} />;
  return (
    <div className="story-body errand-cards" lang={errands[0].lang}>
      {touched.list ? (
        <ErrandList errands={errands} words={errandWords(errands[0].lang)} busy={busy} act={act} />
      ) : (
        errands.map((errand) => {
          const own = { errand, busy, act: (what: Parameters<typeof act>[1]) => act(errand.id, what) };
          return errand.occasion.type === "day" ? (
            <ErrandKept key={errand.id} {...own} />
          ) : (
            <ErrandWatched key={errand.id} {...own} open={(link, event) => void openLink(link, { click: event.nativeEvent, here: browse })} />
          );
        })
      )}
      <ErrandError error={error} />
    </div>
  );
}
