import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const listSshHosts = vi.fn();
const machineAccessLogin = vi.fn();
vi.mock("@/lib/tauri-api", () => ({
  listSshHosts: (...args: unknown[]) => listSshHosts(...args),
  machineAccessLogin: (...args: unknown[]) => machineAccessLogin(...args),
}));

const { CanvasMachineStatus } = await import("../CanvasMachineStatus");

const OPEN = { state: "open" as const, ports: [9877] };

function setup(overrides: Partial<Parameters<typeof CanvasMachineStatus>[0]> = {}) {
  const props = {
    label: "devbox-vps",
    host: "devbox-vps",
    tunnel: OPEN,
    hooks: { state: "ready" as const },
    onRetry: vi.fn(),
    onRecheck: vi.fn(() => Promise.resolve()),
    onDisconnect: vi.fn(),
    placement: "up" as const,
    ...overrides,
  };
  render(<CanvasMachineStatus {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /devbox-vps/ }));
  return props;
}

describe("the machine popover (board 22)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listSshHosts.mockResolvedValue([]);
    machineAccessLogin.mockResolvedValue(null);
  });

  it("shows both promises and lets the operator recheck or let go of a healthy machine", async () => {
    const props = setup();
    const pop = screen.getByRole("dialog", { name: "Machine devbox-vps" });
    expect(pop.textContent).toMatch(/Connection.*Connected/);
    expect(pop.textContent).toMatch(/Way home.*Open/);

    fireEvent.click(screen.getByRole("button", { name: "Recheck machine" }));
    expect(props.onRecheck).toHaveBeenCalledOnce();
    await screen.findByRole("button", { name: "Recheck machine · done" });

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(props.onDisconnect).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers a retry, not a disconnect, when the way home dropped", () => {
    const props = setup({ tunnel: { state: "failed", ports: [], detail: "remote port forwarding failed for listen port 9877" } });
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(props.onRetry).toHaveBeenCalledOnce();
  });

  /// Sign in again is only real for a machine behind Cloudflare Access; elsewhere it would do nothing.
  it("offers Sign in again on a failed connection only when the host has an Access sign-in", async () => {
    listSshHosts.mockResolvedValue([{ alias: "devbox-vps", accessHostname: "ssh.example.dev" }]);
    setup({ tunnel: { state: "failed", ports: [], detail: "SSH connection timed out after 35 s" } });
    expect(screen.getByRole("dialog").textContent).toMatch(/did not answer in time/);
    expect(screen.queryByRole("button", { name: "Recheck machine" })).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in again" }));
    expect(machineAccessLogin).toHaveBeenCalledWith("ssh.example.dev");
  });

  it("has no Sign in again for a plain ssh host", async () => {
    listSshHosts.mockResolvedValue([{ alias: "devbox-vps" }]);
    setup({ tunnel: { state: "failed", ports: [], detail: "Permission denied (publickey)." } });
    await waitFor(() => expect(listSshHosts).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("reconnects a machine the operator let go of", () => {
    const props = setup({ disconnected: true });
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    expect(props.onRetry).toHaveBeenCalledOnce();
  });
});
