import { vi } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../../app.js";
import { makeTestTaskStore } from "../task-store-fixture.js";
import { AgentRunnerRegistry } from "../../agent/registry.js";
import { ProjectRegistry } from "../../projects/registry.js";
import { NotificationBus } from "../../notifications/bus.js";
import { SessionNotFoundError } from "../../pty/errors.js";
import type { PtyManager } from "../../pty/manager.js";
import type { PtySession } from "../../pty/session.js";
import type { PtySessionState } from "../../pty/types.js";
import type { AgentRunner } from "../../agent/types.js";

export const CONTRACT_KEY = "contract-key";

/** The same scene the desktop's contract test builds: one live Claude pane, `p-1`, in `ws-1`. */
const pane: PtySessionState = {
  id: "p-1",
  cwd: "/tmp/proj",
  cols: 80,
  rows: 24,
  createdAt: 1,
  status: "running",
  provider: "claude",
  workspaceId: "ws-1",
  title: "Chase",
};

function session(): PtySession {
  return {
    state: pane,
    getBufferTail: vi.fn(() => "Running tests…"),
    bytesSeen: 16,
    readScrollback: vi.fn(() => ({ text: "Running tests…", offset: 0 })),
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(),
    onExit: vi.fn(),
    subscribeData: vi.fn(),
  } as unknown as PtySession;
}

function manager(): PtyManager {
  const live = session();
  let spawned = 0;
  const find = (id: string) => {
    if (id !== pane.id) throw new SessionNotFoundError(id);
    return live;
  };
  return {
    create: vi.fn((req: Partial<PtySessionState>) => ({ ...pane, ...req, id: `pty-${++spawned}` })),
    list: vi.fn(() => [pane]),
    listFleet: vi.fn(() => [pane]),
    getSession: vi.fn(find),
    getReadableSession: vi.fn(find),
    holdSize: vi.fn((id: string) => find(id)),
    releaseSize: vi.fn(),
    write: vi.fn((id: string) => {
      find(id);
    }),
    resize: vi.fn(),
    kill: vi.fn(),
    stop: vi.fn(),
  } as unknown as PtyManager;
}

/** A Claude runner that starts nothing: the route's answer is what the contract checks. */
function runners(): AgentRunnerRegistry {
  const registry = new AgentRunnerRegistry();
  const runner: AgentRunner = { providerId: "claude", chat: vi.fn(), spawnPty: vi.fn(async () => undefined) };
  registry.register(runner);
  return registry;
}

export async function startContractBackend(): Promise<{ url: string; server: Server }> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  server.on("request", createApp({
    ptyManager: manager(),
    agentRunners: runners(),
    projectRegistry: new ProjectRegistry([{ id: "proj", name: "proj", path: "/tmp/proj" }]),
    notificationBus: new NotificationBus(),
    taskStore: makeTestTaskStore(),
    apiKey: CONTRACT_KEY,
    port,
  }));
  return { url: `http://127.0.0.1:${port}`, server };
}
