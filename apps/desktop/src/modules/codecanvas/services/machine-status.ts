import type { TunnelStatus } from "@/lib/tauri-api";
import type { MachineHooks } from "../hooks/useMachineTunnel";
import { describeRemoteFailure, isConnectFailure, type RemoteFailure } from "./remote-failure";

/**
 * What a remote board says about its machine, in the chip and in the popover behind it (board 22).
 *
 * Two rows, because there are two promises: **Connection** is whether ssh gets in at all, and **Way
 * home** is whether an agent there can report its turn back. Screen 10 is the contract that keeps
 * them apart — a dead tunnel stops the reporting, not the terminal — so the chip never turns green on
 * "ssh works" alone, and never turns red on a forward that failed over a connection that did not.
 */
export interface MachineStatusInput {
  label: string;
  tunnel: TunnelStatus | null;
  hooks: MachineHooks | null;
  /** The operator pressed Disconnect; nothing reconnects until they ask. */
  disconnected?: boolean;
}

export type MachineTone = "ok" | "warn" | "bad" | "off";

export interface MachineStatusRow {
  tone: MachineTone;
  title: string;
  sub: string;
  /** What ssh or the installer said, for when the summary is not enough. */
  detail?: string | null;
}

export interface MachineStatusView {
  tone: MachineTone;
  /** The chip's text. */
  chip: string;
  /** The chip's tooltip, one line plus the raw detail. */
  title: string;
  connection: MachineStatusRow;
  wayHome: MachineStatusRow;
  /** Set only when ssh could not get in: the one sentence and one action of screen 05. */
  failure: RemoteFailure | null;
  /** The action the popover leads with, or none when there is nothing to fix. */
  primary: "retry" | "reconnect" | null;
}

const CONNECTED: MachineStatusRow = { tone: "ok", title: "Connected", sub: "ssh is in, terminals can open" };

export function machineStatusView({ label, tunnel, hooks, disconnected }: MachineStatusInput): MachineStatusView {
  if (disconnected) {
    return {
      tone: "off",
      chip: `${label} · disconnected`,
      title: `${label} · disconnected — running terminals stay alive`,
      connection: {
        tone: "off",
        title: "Disconnected",
        sub: "Running terminals stay alive; agents stop reporting until you reconnect",
      },
      wayHome: { tone: "off", title: "Closed", sub: "Opens again when you reconnect" },
      failure: null,
      primary: "reconnect",
    };
  }

  const preparing = (connection: MachineStatusRow, wayHome: MachineStatusRow): MachineStatusView => ({
    tone: "warn",
    chip: `${label} · preparing…`,
    title: `${label} · opening the way home…`,
    connection,
    wayHome,
    failure: null,
    primary: null,
  });

  if (!tunnel || (tunnel.state === "closed" && !tunnel.detail)) {
    return preparing(
      { tone: "warn", title: "Connecting…", sub: "Opening ssh to this machine" },
      { tone: "warn", title: "Waiting to connect", sub: "Opens once ssh is in" },
    );
  }

  if (tunnel.state !== "open" && isConnectFailure(tunnel.detail)) {
    const failure = describeRemoteFailure(tunnel.detail, label);
    return {
      tone: "bad",
      chip: `${label} · failed`,
      title: `${failure.title}\n${failure.detail}`,
      connection: { tone: "bad", title: "Failed", sub: failure.title, detail: failure.detail },
      wayHome: { tone: "off", title: "Waiting to connect", sub: "Opens once ssh is in" },
      failure,
      primary: "retry",
    };
  }

  if (tunnel.state !== "open") {
    return {
      tone: "warn",
      chip: `${label} · not reporting`,
      title: `${label} · way home lost — terminals keep running, agents stop reporting${tunnel.detail ? `\n${tunnel.detail}` : ""}`,
      connection: CONNECTED,
      wayHome: {
        tone: "warn",
        title: "Lost",
        sub: "Terminals keep running, agents stop reporting",
        detail: tunnel.detail,
      },
      failure: null,
      primary: "retry",
    };
  }

  if (hooks?.state === "pending") {
    return preparing(CONNECTED, { tone: "warn", title: "Installing hooks…", sub: "So agents can report when they finish" });
  }

  if (hooks?.state === "failed") {
    return {
      tone: "warn",
      chip: `${label} · not reporting`,
      title: `${label} · way home open, but hooks did not install — agents will not report when they finish${hooks.detail ? `\n${hooks.detail}` : ""}`,
      connection: CONNECTED,
      wayHome: {
        tone: "warn",
        title: "Hooks did not install",
        sub: "Agents will not report when they finish",
        detail: hooks.detail,
      },
      failure: null,
      primary: "retry",
    };
  }

  return {
    tone: "ok",
    chip: label,
    title: `${label} · agents on this machine can report back`,
    connection: CONNECTED,
    wayHome: { tone: "ok", title: "Open", sub: `Agents can report back · port ${tunnel.ports.join(", ") || "—"}` },
    failure: null,
    primary: null,
  };
}
