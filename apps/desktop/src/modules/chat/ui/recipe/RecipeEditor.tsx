"use client";
import "@/styles/lotusbot-recipe.css";
import { useEffect, useRef, useState } from "react";
import type { Recipe, RecipeStep, RecipeWords } from "../../domain/recipe/recipe";
import type { RecipeText } from "../../domain/recipe/words";
import { LinkButton } from "../errand/ErrandLine";

interface Row extends RecipeStep {
  key: number;
  fresh: boolean;
}

/** The steps to read and correct. What is on the screen is what a save writes. */
export function RecipeEditor({ recipe, text, busy, save, leave, onSave, onLeave }: {
  recipe: Recipe;
  text: RecipeText;
  busy: boolean;
  save: string;
  leave: string;
  onSave: (words: RecipeWords) => void;
  onLeave: () => void;
}) {
  const [title, setTitle] = useState(recipe.title);
  const [rows, setRows] = useState<Row[]>(() => recipe.steps.map((s, i) => ({ ...s, key: i, fresh: recipe.fresh.includes(i) })));
  const nextKey = useRef(recipe.steps.length);
  const [focus, setFocus] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (focus !== null) list.current?.querySelector<HTMLTextAreaElement>(`[data-key="${focus}"] textarea`)?.focus();
  }, [focus]);

  const change = (key: number, to: Partial<RecipeStep>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...to } : r)));
  const addAfter = (index: number) => {
    const key = nextKey.current++;
    setRows((all) => [...all.slice(0, index + 1), { key, text: "", ask: false, fresh: false }, ...all.slice(index + 1)]);
    setFocus(key);
  };
  const steps = rows.filter((r) => r.text.trim()).map(({ text, ask }) => ({ text, ask }));
  const draft = recipe.state === "draft";
  return (
    <>
      <div className="recipe-card">
        <input className="recipe-title" aria-label={text.name} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
        <p className="recipe-use">{text.use(recipe.when)}</p>
        {draft && (recipe.from || recipe.outside) && <p className="recipe-warning">{recipe.from ? text.fromPerson(recipe.from) : text.fromOutside}</p>}
        <ol className="recipe-steps" ref={list}>
          {rows.map((row, i) => (
            <li key={row.key} data-key={row.key} data-fresh={row.fresh || undefined}>
              <span className="recipe-n" aria-hidden>
                {i + 1}
              </span>
              {/* The hidden copy gives the box its height: WebKit has no `field-sizing`. */}
              <span className="recipe-text" data-text={row.text}>
                <textarea
                  rows={1}
                  aria-label={text.step(i + 1)}
                  value={row.text}
                  maxLength={300}
                  onChange={(e) => change(row.key, { text: e.target.value.replace(/\s*\n\s*/g, " ") })}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    addAfter(i);
                  }}
                />
              </span>
              <span className="recipe-tools">
                <button type="button" className="recipe-wait" aria-pressed={row.ask} onClick={() => change(row.key, { ask: !row.ask })}>
                  {text.waits}
                </button>
                <button type="button" className="recipe-remove" aria-label={text.removeStep(i + 1)} onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))}>
                  ×
                </button>
              </span>
            </li>
          ))}
        </ol>
        <LinkButton onClick={() => addAfter(rows.length - 1)}>{text.addStep}</LinkButton>
      </div>
      <div className="recipe-foot">
        <button type="button" className="story-btn story-btn--primary" disabled={busy || !title.trim() || steps.length === 0} onClick={() => onSave({ title, when: recipe.when, steps })}>
          {save}
        </button>
        <button type="button" className="story-btn story-btn--ghost" disabled={busy} onClick={onLeave}>
          {leave}
        </button>
      </div>
    </>
  );
}
