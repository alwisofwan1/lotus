"use client";
import { FolderInput, FolderOpen, ListTodo, Plus, Zap } from "lucide-react";
import { AgentMark, presetAgent } from "@/modules/tasks/components/AgentModelPicker";
import { TicketSourceMark } from "@/modules/tasks/components/TicketSourceMark";
import { VaultConnectRow } from "@/modules/tasks/components/VaultConnectRow";
import { ClosedWorkspaceTasks } from "@/modules/tasks/components/ClosedWorkspaceTasks";
import { isTicketSource } from "@/modules/tasks/services/ticket-sources";
import type { DelegationPreset } from "@/modules/tasks/services/delegation-preset";
import type { ClosedWorkspaceTaskClient } from "@/modules/tasks/services/closed-workspace-tasks";
import type { TasksNavProject } from "@/modules/tasks/components/TasksNavPanel";
import type { TasksSelection } from "@/modules/tasks/hooks/useTaskListView";
import type { TrackerProject } from "@/modules/tasks/types";
import type { DockScopeItem, DockScopeSection } from "../DockScope";

/** The extra pages a Tasks scope row can open in the detail slot. */
export type DockTasksPage = "vault" | "recovery";

interface ScopeInput {
  selection: TasksSelection;
  projects: readonly TasksNavProject[];
  totalCount: number;
  activeCount: number;
  presets: readonly DelegationPreset[];
  onSelect: (selection: TasksSelection) => void;
  onAddSource: () => void;
  onEditPreset: (preset: DelegationPreset | "new") => void;
  onOpenPage: (page: DockTasksPage) => void;
}

/**
 * What the full Tasks sidebar holds, as the Dock's scope menu: the two views everybody uses, the
 * projects, the ticket sources, the agent presets — and, under the rule, adding a source or a
 * preset, the vault's folder and the tasks closed workspaces left behind (those open as a page).
 */
export function taskScope({ selection, projects, totalCount, activeCount, presets, onSelect, onAddSource, onEditPreset, onOpenPage }: ScopeInput) {
  const workspaces = projects.filter((project) => !isTicketSource(project));
  const sources = projects.filter(isTicketSource);
  const current = typeof selection === "string" && selection !== "active" ? projects.find((project) => project.id === selection) : undefined;
  const sections: DockScopeSection[] = [
    {
      items: [
        { id: "all", label: "All tasks", count: totalCount, icon: <ListTodo size={14} strokeWidth={1.75} />, onSelect: () => onSelect(null) },
        // "Running agents", not "Active": the count is panes at work (Tasks revamp D5).
        { id: "active", label: "Running agents", count: activeCount, icon: <Zap size={14} strokeWidth={1.75} />, onSelect: () => onSelect("active") },
      ],
    },
    {
      title: "Projects",
      items: workspaces.map((project) => ({
        id: project.id,
        label: project.prefix ? `${project.name} · ${project.prefix}` : project.name,
        count: project.taskCount,
        color: project.color ?? "var(--dock-line-2)",
        onSelect: () => onSelect(project.id),
      })),
    },
  ];
  if (sources.length) {
    sections.push({
      title: "Ticket sources",
      items: sources.map((project) => ({
        id: project.id,
        label: project.source?.syncLine ? `${project.name} · ${project.source.syncLine}` : project.name,
        count: project.taskCount,
        icon: <TicketSourceMark kind={project.source!.kind} size={13} />,
        onSelect: () => onSelect(project.id),
      })),
    });
  }
  if (presets.length) {
    sections.push({
      title: "Agent presets",
      items: presets.map((preset) => ({
        id: `preset:${preset.id}`,
        label: preset.account ? `${preset.name} · ${preset.account}` : preset.name,
        icon: <AgentMark agent={presetAgent(preset.agent)} size={14} />,
        onSelect: () => onEditPreset(preset),
      })),
    });
  }
  const footer: DockScopeItem[] = [
    { id: "add-source", label: "Add ticket source", icon: <Plus size={14} strokeWidth={1.75} />, onSelect: onAddSource },
    { id: "new-preset", label: "New agent preset", icon: <Plus size={14} strokeWidth={1.75} />, onSelect: () => onEditPreset("new") },
    { id: "vault", label: "Obsidian vault…", icon: <FolderOpen size={14} strokeWidth={1.75} />, onSelect: () => onOpenPage("vault") },
    { id: "recovery", label: "From closed workspaces…", icon: <FolderInput size={14} strokeWidth={1.75} />, onSelect: () => onOpenPage("recovery") },
  ];
  return {
    label: selection === null ? "All tasks" : selection === "active" ? "Running agents" : (current?.name ?? "Project"),
    count: selection === null ? totalCount : selection === "active" ? activeCount : current?.taskCount,
    color: current && !current.source ? current.color : undefined,
    selectedId: selection === null ? "all" : selection,
    sections,
    footer,
  };
}

/**
 * The vault's folder form and the tasks closed workspaces left behind, as a page over the list:
 * in the full surface both sit in the sidebar, which the Dock does not have room for.
 */
export function DockTasksManagePage({
  page,
  vault,
  vaultFormRequest,
  projects,
  closedWorkspaceClient,
  onMoved,
}: {
  page: DockTasksPage;
  vault: { path: string; connect: (path: string, ticketCount: number) => void; disconnect: () => void };
  vaultFormRequest: number;
  projects: readonly TrackerProject[];
  closedWorkspaceClient?: ClosedWorkspaceTaskClient;
  onMoved: () => void;
}) {
  return (
    <div className="dock-tk-page" data-page={page}>
      <section className="dock-tk-page-section" aria-labelledby="dock-tk-vault-head">
        <h3 id="dock-tk-vault-head">Obsidian vault</h3>
        <div className="tk-nav dock-tk-page-nav">
          <VaultConnectRow path={vault.path} onConnect={(path, count) => vault.connect(path, count)} onDisconnect={vault.disconnect} openRequest={vaultFormRequest} />
        </div>
      </section>
      <section className="dock-tk-page-section" aria-labelledby="dock-tk-recovery-head">
        <h3 id="dock-tk-recovery-head">From closed workspaces</h3>
        {/* Draws nothing when nothing was left behind; the empty box then says so (CSS). */}
        <div className="tk-nav dock-tk-page-nav dock-tk-recovery">
          <ClosedWorkspaceTasks projects={projects} client={closedWorkspaceClient} onMoved={onMoved} />
        </div>
      </section>
    </div>
  );
}
