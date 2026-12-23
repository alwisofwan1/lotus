import { personHue } from "../../domain/story/shape";

/** A person's initial on their own soft colour, the same each time. */
export function PersonDot({ name }: { name: string }) {
  const hue = personHue(name);
  return (
    <span aria-hidden className="story-dot" style={{ background: `hsl(${hue} 46% 78%)`, color: `hsl(${hue} 30% 14%)` }}>
      {[...name][0]?.toUpperCase()}
    </span>
  );
}
