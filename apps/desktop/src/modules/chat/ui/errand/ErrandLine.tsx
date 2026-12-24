import { Fragment, type ReactNode } from "react";

/** "**Monday 16:30** and **Tuesday 09:00**". */
export function BoldList({ items, and }: { items: string[]; and: string }) {
  return items.map((item, i) => (
    <Fragment key={item}>
      {i > 0 && (i === items.length - 1 ? and : ", ")}
      <b>{item}</b>
    </Fragment>
  ));
}

export function LinkButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" className="story-link" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

export function ErrandError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p className="story-error" role="alert">
      {error}
    </p>
  );
}
