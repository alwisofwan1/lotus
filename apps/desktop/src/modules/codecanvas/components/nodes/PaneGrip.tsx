/**
 * The drag handle at the start of a pane header, Dia style: four dots. Shown only while a Space is in Focus
 * (canvas-space-split.css), where a header drag moves the pane (services/space-pane-drag). The whole header
 * still drags; the grip is the place that always does, even in a header full of controls.
 */
export function PaneGrip() {
  return (
    <span className="canvas-pane-grip" data-pane-grip aria-hidden="true">
      <svg viewBox="0 0 8 8" width="8" height="8" fill="currentColor">
        <circle cx="1.5" cy="1.5" r="1.1" />
        <circle cx="6.5" cy="1.5" r="1.1" />
        <circle cx="1.5" cy="6.5" r="1.1" />
        <circle cx="6.5" cy="6.5" r="1.1" />
      </svg>
    </span>
  );
}
