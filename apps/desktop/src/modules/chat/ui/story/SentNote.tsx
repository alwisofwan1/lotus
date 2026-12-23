import { useStoryDesk } from "./story-context";

/** A sent answer, folded to its words. */
export function SentNote({ person, text }: { person: string; text: string }) {
  const { words } = useStoryDesk();
  return (
    <div role="status">
      <p className="story-done">
        <b>{words.sent(person)}</b>
      </p>
      <blockquote className="story-quote">{text}</blockquote>
    </div>
  );
}
