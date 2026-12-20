"use client";
import { useRef, useState, type ReactNode } from "react";
import { Check, ListFilter, Plus, SlidersHorizontal } from "lucide-react";
import { FilterPropertyPicker, FilterRuleChip } from "@/modules/tasks/components/TaskFilterRules";
import { closeDetailsOnEscape, useCloseMenusOnOutsidePress } from "@/modules/tasks/components/details-menu";
import {
  defaultOperator,
  ME,
  newRuleId,
  ruleIsActive,
  ruleSummary,
  type FilterIdentity,
  type FilterOption,
  type FilterProperty,
  type TaskFilterRule,
} from "@/modules/tasks/services/task-filters";
import type { TaskSort } from "@/modules/tasks/services/task-list";
import { useCanvasOcclusionLock } from "../../../hooks/useCanvasOcclusionLock";
import type { DockChip } from "../DockFind";

const SORT_LABEL: Record<TaskSort, string> = {
  priority: "Priority",
  recent: "Recently updated",
  number: "Task number",
  manual: "Manual",
};
const SORT_ORDER: TaskSort[] = ["priority", "recent", "number", "manual"];

/**
 * The find row's chips: "Open" while finished work is hidden, then one per filter rule in its own
 * words (`Assignee: Me`). Removing a chip removes what it says.
 */
export function taskFilterChips({
  hideDone,
  onShowDone,
  rules,
  optionsFor,
  onRulesChange,
}: {
  hideDone: boolean;
  onShowDone: () => void;
  rules: readonly TaskFilterRule[];
  optionsFor: (property: FilterProperty) => FilterOption[];
  onRulesChange: (rules: TaskFilterRule[]) => void;
}): DockChip[] {
  const chips: DockChip[] = hideDone ? [{ id: "open", label: "Open", onRemove: onShowDone }] : [];
  for (const rule of rules) {
    const options = optionsFor(rule.property);
    const labelOf = (value: string) => (value === ME ? "Me" : (options.find((option) => option.value === value)?.label ?? value) || "Unnamed");
    const { property, detail } = ruleSummary(rule, labelOf);
    chips.push({
      id: rule.id,
      label: detail ? `${property}: ${detail}` : property,
      onRemove: () => onRulesChange(rules.filter((r) => r.id !== rule.id)),
    });
  }
  return chips;
}

/** A `<details>` menu in the Dock: one at a time, Escape closes it and not the Dock. */
function DockMenu({ className, label, summary, children }: { className: string; label: string; summary: ReactNode; children: ReactNode }) {
  useCloseMenusOnOutsidePress();
  // An open menu parks a Canvas Browser Node's native WebView, as every Dock popover does.
  const [open, setOpen] = useState(false);
  useCanvasOcclusionLock(open, "dock-tasks-menu");
  return (
    <details data-menu className={`dock-tk-menu ${className}`} onKeyDown={closeDetailsOnEscape} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="dock-tk-icon" title={label} aria-label={label}>
        {summary}
      </summary>
      {children}
    </details>
  );
}

/**
 * The trailing filter button: the full list's filter rules, each its own chip with its menus
 * (values, operator, "which one is you?"), `+ Filter` to add one and Clear.
 */
export function DockTaskFilterMenu({
  rules,
  onRulesChange,
  properties,
  optionsFor,
  me,
  onSetMe,
}: {
  rules: readonly TaskFilterRule[];
  onRulesChange: (rules: TaskFilterRule[]) => void;
  properties: readonly FilterProperty[];
  optionsFor: (property: FilterProperty) => FilterOption[];
  me: FilterIdentity | null;
  onSetMe: (me: FilterIdentity | null) => void;
}) {
  /** The rule just added, which opens itself so its values are the next click. */
  const [fresh, setFresh] = useState<string | null>(null);
  const active = rules.filter(ruleIsActive).length;
  const add = (property: FilterProperty) => {
    const rule: TaskFilterRule = { id: newRuleId(), property, operator: defaultOperator(property), values: [] };
    setFresh(rule.id);
    onRulesChange([...rules, rule]);
  };
  return (
    <div className="dock-tk-filters">
      {rules.length ? (
        <DockMenu
          className="dock-tk-filter-menu"
          label={active ? `Filters, ${active} active` : "Filters"}
          summary={
            <>
              <ListFilter size={14} strokeWidth={1.9} aria-hidden />
              {active ? <b className="dock-tk-badge">{active}</b> : null}
            </>
          }
        >
          <div className="dock-tk-menu-pop dock-tk-filter-pop" role="group" aria-label="Filters">
            {rules.map((rule) => (
              <FilterRuleChip
                key={rule.id}
                rule={rule}
                options={optionsFor(rule.property)}
                me={me}
                autoOpen={rule.id === fresh}
                onChange={(next) => onRulesChange(rules.map((r) => (r.id === next.id ? next : r)))}
                onRemove={() => onRulesChange(rules.filter((r) => r.id !== rule.id))}
                onSetMe={onSetMe}
              />
            ))}
            <span className="dock-tk-filter-foot">
              <FilterPropertyPicker
                properties={properties}
                onPick={add}
                summaryLabel="Add filter"
                className="tk-fr-add"
                summary={
                  <>
                    <Plus size={12} strokeWidth={2} aria-hidden />
                    Filter
                  </>
                }
              />
              <button type="button" className="tk-fr-reset" onClick={() => onRulesChange([])}>
                Clear
              </button>
            </span>
          </div>
        </DockMenu>
      ) : null}
      {/* With no rule yet the button IS "+ Filter": the property list is the next click. */}
      {rules.length === 0 ? (
        <FilterPropertyPicker
          properties={properties}
          onPick={add}
          summaryLabel="Add filter"
          className="dock-tk-add-filter"
          summary={<ListFilter size={14} strokeWidth={1.9} aria-hidden />}
        />
      ) : null}
    </div>
  );
}

export interface DockTaskViewMenuProps {
  sort: TaskSort;
  onSortChange: (sort: TaskSort) => void;
  hideDone: boolean;
  onHideDoneChange: (hide: boolean) => void;
  onRefresh: () => void;
  selecting: boolean;
  onSelectingChange: (selecting: boolean) => void;
  /** The Notion board in view can have its fields remapped. */
  onFields?: () => void;
  /** The Notion board or GitHub repo in view can be removed from Tasks. */
  onRemoveSource?: () => void;
  removeHint?: string;
}

/** The view's tools: sort, hide finished, refresh, select, and the source in view's own actions. */
export function DockTaskViewMenu({ sort, onSortChange, hideDone, onHideDoneChange, onRefresh, selecting, onSelectingChange, onFields, onRemoveSource, removeHint }: DockTaskViewMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const close = () => ref.current?.closest("details")?.removeAttribute("open");
  const run = (action: () => void) => () => {
    close();
    action();
  };
  return (
    <DockMenu className="dock-tk-view" label={`View: sorted by ${SORT_LABEL[sort].toLowerCase()}${hideDone ? ", finished hidden" : ""}`} summary={<SlidersHorizontal size={14} strokeWidth={1.9} aria-hidden />}>
      <div ref={ref} className="dock-tk-menu-pop" role="menu">
        <p className="dock-tk-menu-head">Sort by</p>
        {SORT_ORDER.map((option) => (
          <button key={option} type="button" role="menuitemradio" aria-checked={option === sort} onClick={() => onSortChange(option)}>
            {SORT_LABEL[option]}
            {option === sort ? <Check size={12} strokeWidth={2} aria-hidden className="dock-tk-check" /> : null}
          </button>
        ))}
        <hr />
        <button type="button" role="menuitemcheckbox" aria-checked={hideDone} onClick={() => onHideDoneChange(!hideDone)}>
          Hide finished
          {hideDone ? <Check size={12} strokeWidth={2} aria-hidden className="dock-tk-check" /> : null}
        </button>
        <button type="button" role="menuitemcheckbox" aria-checked={selecting} onClick={run(() => onSelectingChange(!selecting))}>
          Select tasks
          {selecting ? <Check size={12} strokeWidth={2} aria-hidden className="dock-tk-check" /> : null}
        </button>
        <button type="button" role="menuitem" onClick={run(onRefresh)}>
          Refresh
        </button>
        {onFields || onRemoveSource ? <hr /> : null}
        {onFields ? (
          <button type="button" role="menuitem" title="Choose which Notion property is which ticket field" onClick={run(onFields)}>
            Fields
          </button>
        ) : null}
        {onRemoveSource ? (
          <button type="button" role="menuitem" title={removeHint} onClick={run(onRemoveSource)}>
            Remove source
          </button>
        ) : null}
      </div>
    </DockMenu>
  );
}
