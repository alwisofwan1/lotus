"use client";

import { useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties } from "react";

import type { UsageAccount } from "@/modules/workspace-shell/services/usage";
import { PERMISSION_MODES, permissionLabel } from "../domain/permissions";
import type { PermissionMode } from "../runtime/chat-runtime-client";
import { AccountRows, room } from "./ChatAccount";
import { ChatModelMenu, modelChip, RunnerMark, useDismiss } from "./ChatModel";
import { DitherTile } from "./Dither";
import "@/styles/chat-setup.css";

// Mockup: mockups/composer-calm.html, option A. Model, account and permission are one button in the
// composer and one sheet above it. The ring is the account's room left, the dots what the agent may do.

const ARC = 2 * Math.PI * 9.5;

/** The account's room left as a ring; null draws the track alone. */
function QuotaRing({ room: left }: { room: number | null }) {
  return (
    <svg className="chat-setup-ring" viewBox="0 0 22 22" data-low={(left !== null && left < 20) || undefined} aria-hidden>
      <circle cx="11" cy="11" r="9.5" />
      {!!left && <circle cx="11" cy="11" r="9.5" strokeDasharray={ARC} strokeDashoffset={ARC * (1 - left / 100)} />}
    </svg>
  );
}

type ModelProps = Omit<ComponentProps<typeof ChatModelMenu>, "busy" | "onBusy" | "onClose" | "stay">;

export function ChatSetup({ model, accounts, account, permission, locked, onOpen, onAccount, onPermission }: {
  model: ModelProps;
  /** The accounts this chat can run on; fewer than two = nothing to choose, so no section. */
  accounts: readonly UsageAccount[];
  account: string | null;
  /** Null: the runner touches no files (an API model). */
  permission: PermissionMode | null;
  /** A reply runs: the account and the permission wait for its end. The model does not. */
  locked: boolean;
  /** Re-reads the accounts, so a re-login or a passed limit shows. */
  onOpen: () => void;
  onAccount: (account: string) => Promise<void>;
  onPermission: (mode: PermissionMode, label: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [height, setHeight] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDismiss(ref, open, close);

  // The sheet grows upward from the card's top edge: no taller than the room above it.
  useLayoutEffect(() => {
    const card = open ? ref.current?.closest(".chat-composer-card") : null;
    if (card) setHeight(Math.floor(card.getBoundingClientRect().top - 12));
  }, [open]);

  const { name, effort } = modelChip(model);
  const hasAccounts = accounts.length > 1;
  const mine = hasAccounts ? accounts.find((a) => a.account === account) : undefined;
  const left = mine ? room(mine) : null;
  const level = PERMISSION_MODES.findIndex((m) => m.mode === permission);
  const mode = PERMISSION_MODES[level];

  const run = async (change: Promise<void>) => {
    setBusy(true);
    try {
      await change;
    } finally {
      setBusy(false);
    }
  };

  const says = [name, effort, hasAccounts && (account ?? "default account"), left !== null && `${left}% left`, permission && permissionLabel(permission)];
  return (
    <div ref={ref} className="chat-setup">
      <button
        type="button"
        className="chat-setup-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Setup: ${says.filter(Boolean).join(", ")}`}
        title={says.filter(Boolean).join(" · ")}
        data-working={locked || undefined}
        onClick={() => {
          if (!open) onOpen();
          setOpen(!open);
        }}
      >
        <span className="chat-setup-mark">
          {mine && <QuotaRing room={left} />}
          <RunnerMark runner={model.runner} />
        </span>
        <span className="chat-setup-model">{name}</span>
        {effort && <span className="chat-setup-effort">{effort}</span>}
        {hasAccounts && <span className="chat-setup-account">{account ?? "Account"}</span>}
        {permission && (
          <>
            <DitherTile lit={(level + 1) * 4} />
            <span className="chat-setup-permission">{mode?.short ?? permission}</span>
          </>
        )}
      </button>
      {open && (
        <div
          className="chat-setup-sheet"
          role="dialog"
          aria-label="Setup"
          style={height ? ({ "--chat-setup-room": `${height}px` } as CSSProperties) : undefined}
          // The sheet sits in the composer's form: Enter in the model search must not send the message.
          onKeyDown={(event) => event.key === "Enter" && event.target instanceof HTMLInputElement && event.preventDefault()}
        >
          <div className="chat-setup-models">
            <ChatModelMenu {...model} busy={busy} onBusy={setBusy} onClose={close} stay />
          </div>
          {hasAccounts && (
            <section className="chat-setup-part" aria-label="Account">
              <h3>Account</h3>
              <AccountRows accounts={accounts} current={account} glyph={QuotaRing} disabled={locked || busy} onPick={(next) => next !== account && void run(onAccount(next))} />
            </section>
          )}
          {permission && (
            <section className="chat-setup-part" aria-label="The agent may">
              <h3>
                The agent may
                <span>{locked ? "Locked until the reply ends" : mode?.detail}</span>
              </h3>
              <div className="chat-model-efforts">
                {PERMISSION_MODES.map((m) => (
                  <button
                    key={m.mode}
                    type="button"
                    className="chat-model-effort-option"
                    aria-label={m.label}
                    title={m.detail}
                    aria-pressed={m.mode === permission}
                    disabled={locked || busy}
                    onClick={() => m.mode !== permission && void run(onPermission(m.mode, m.label))}
                  >
                    {m.short}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
