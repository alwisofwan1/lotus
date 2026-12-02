"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ChoiceCards } from "@/components/ui/choice-cards";
import { Switch } from "@/components/ui/switch";
import { Toast } from "@/components/ui/toast";
import { AlertTriangle, Check, Copy, Lock, MoreHorizontal, Plus, Users } from "lucide-react";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  accountRemovalCheck,
  chooseUsageAccount,
  createAccount,
  createRemoteAccount,
  getAntigravityLogin,
  getRemoteUsage,
  getUsageSnapshot,
  listAccounts,
  listRemoteAccounts,
  removeAccount,
  removeRemoteAccount,
  setRemoteDefaultAccount,
  unhideAccount,
  type AccountProvider,
  type AccountRemovalCheck,
  type AccountView,
  type SingleLogin,
} from "@/lib/tauri-api";
import { CliLogo } from "../components/CliLogo";
import { requestSignInPane } from "@/modules/workspace-shell/services/sign-in-pane";
import { machineLabel, type UsageAccount } from "@/modules/workspace-shell/services/usage";
import { useLotusSettings } from "../lotus-settings-context";
import { Input } from "@/components/ui/field";
import { SettingRow, SettingsGroup } from "../components/SettingsGroup";

/** How often the list is re-read while a sign-in runs in a terminal Lotus cannot watch, and for how long. */
const SIGN_IN_POLL_MS = 3000;
const SIGN_IN_WAIT_MS = 5 * 60_000;
/** How long a notice ("now the default", "signed in") stays. */
const NOTICE_MS = 6000;

/** The same rule as `accounts::create_in`, checked while typing so the click never fails on it. */
const NAME_MAX = 32;
const NAME_RULE = /^[a-z0-9][a-z0-9_-]*$/;

export function accountNameProblem(name: string, taken: readonly string[]): string | null {
  if (!name) return null;
  if (name.length > NAME_MAX) return `Up to ${NAME_MAX} characters.`;
  if (!NAME_RULE.test(name)) {
    const suggestion = name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|-+$/g, "").slice(0, NAME_MAX);
    return `Use lowercase letters, numbers, - or _.${suggestion && suggestion !== name ? ` Try ${suggestion}.` : ""}`;
  }
  if (taken.includes(name)) return `You already have an account named ${name}.`;
  return null;
}

const CONTEXT_OPTIONS = [
  { value: "shared", icon: Users, title: "Shared", detail: "Sees the same chats, memory, skills and CLAUDE.md as your other accounts." },
  { value: "private", icon: Lock, title: "Private", detail: "Starts empty. Nothing is shared. Good for client work." },
] as const;

type Notice = { title: string; undo?: () => void };

/**
 * Claude accounts whose saved login the server turned down (`usage.rs`: the usage endpoint
 * answered 401/403). The state file still names who it was, so without this the row would read
 * as signed in. An access token past its `expiresAt` is not counted: the CLI refreshes it on the
 * next run, and Lotus never refreshes it itself (that would sign the CLI out).
 */
async function rejectedLogins(target: string | null): Promise<Set<string>> {
  const usage: UsageAccount[] = target ? ((await getRemoteUsage()).find((m) => m.target === target)?.accounts ?? []) : await getUsageSnapshot();
  return new Set(usage.filter((u) => u.provider === "claude" && /^sign-in expired/.test(u.error ?? "")).map((u) => u.account));
}

/**
 * Settings › Accounts › Claude (mockups/accounts-settings.html): every Claude account Lotus found,
 * the default for new chats, and Add / Sign in / Delete. Each row shows who it is; the folder and
 * where Lotus found it are in the row's drawer (⋯). With `target`, the same for another machine
 * over its open SSH connection (issues/05).
 *
 * States the page covers: loading (skeleton, no "0 signed in" flash), a failed read (plain words,
 * the raw message under Details, Try again), an empty list, a default that is signed out (new
 * chats would fail), and a sign-in Lotus cannot watch (the list is re-read on window focus and
 * every few seconds until the login shows up).
 *
 * Delete (mockups/accounts-unified.html, decisions 4–6): a Lotus-made account is deleted; a ccs or
 * env account is removed from Lotus (hidden everywhere, files untouched), and a ccs one can also
 * have its folder deleted when the checkbox says so. Rules live in `accounts::remove_in`.
 *
 * `provider="codex"`: the same for Codex, one `CODEX_HOME` per account (multi-provider step 3).
 * Codex has no shared context to choose, and other machines list Claude only.
 */
export function Subscriptions({ target = null, provider = "claude" }: { target?: string | null; provider?: AccountProvider }) {
  const p = PROVIDER[provider];
  const { closeSettings } = useLotusSettings();
  // null until the first read lands: the list is loading, or (with `loadError`) it failed.
  const [accounts, setAccounts] = useState<AccountView[] | null>(null);
  // Accounts with a saved login the server rejects: shown as "Login expired" (Claude only).
  const [expired, setExpired] = useState<ReadonlySet<string>>(new Set());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // The row whose drawer (details + remove) is open, and whether it is at the remove step.
  const [open, setOpen] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  // The command to copy when no Code shell is there to open a pane.
  const [manual, setManual] = useState<string | null>(null);
  // The account whose sign-in runs in a terminal Lotus does not watch: its row waits for the login.
  const [waiting, setWaiting] = useState<string | null>(null);
  const waitingRef = useRef<string | null>(null);
  // The account being made the default, while that call runs.
  const [choosing, setChoosing] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const where = target ? machineLabel(target) : null;

  const stopWaiting = useCallback(() => {
    waitingRef.current = null;
    setWaiting(null);
  }, []);

  /** `quiet`: a background refresh. Its failure keeps the list on screen rather than replacing it. */
  const load = useCallback(
    (quiet = false) => {
      const rejected = provider === "claude" ? rejectedLogins(target).catch(() => new Set<string>()) : Promise.resolve(new Set<string>());
      (target ? listRemoteAccounts(target).then((r) => r.accounts) : listAccounts(provider))
        .then(async (rows) => {
          const gone = await rejected;
          setAccounts(rows);
          setExpired(gone);
          setLoadError(null);
          const signedIn = rows.find((a) => a.id === waitingRef.current && a.identity && !gone.has(a.id));
          if (signedIn) {
            waitingRef.current = null;
            setWaiting(null);
            setManual(null);
            setNotice({ title: `${signedIn.id} is signed in as ${signedIn.identity?.email}` });
          }
        })
        .catch((e: unknown) => {
          if (!quiet) setLoadError(String(e));
        });
    },
    [target, provider],
  );
  useEffect(() => load(), [load]);

  // A login finished elsewhere (a terminal, another window) shows up when the user comes back.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") load(true);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  useEffect(() => {
    if (!waiting) return;
    const poll = setInterval(() => load(true), SIGN_IN_POLL_MS);
    const giveUp = setTimeout(stopWaiting, SIGN_IN_WAIT_MS);
    return () => {
      clearInterval(poll);
      clearTimeout(giveUp);
    };
  }, [waiting, load, stopWaiting]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const signIn = (account: AccountView) => {
    if (requestSignInPane(account.loginCommand, target)) {
      setManual(null);
      closeSettings();
    } else {
      setManual(account.loginCommand);
      waitingRef.current = account.id;
      setWaiting(account.id);
    }
  };

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  };

  const create = async (name: string, isolated: boolean) => {
    const ok = await run(async () => {
      const created = await (target ? createRemoteAccount(target, name, isolated) : createAccount(name, isolated, provider));
      setAdding(false);
      setAccounts((rows) => [...(rows ?? []), created]);
      signIn(created);
    });
    return ok;
  };

  const remove = (id: string, purge: boolean) =>
    run(async () => {
      await (target ? removeRemoteAccount(target, id) : removeAccount(id, purge, provider));
      setOpen(null);
      load();
    });

  const setDefault = (id: string) => (target ? setRemoteDefaultAccount(target, id) : chooseUsageAccount(id, provider));

  const choose = (id: string) => {
    const previous = accounts?.find((a) => a.inUse && !a.hidden)?.id ?? null;
    setChoosing(id);
    void run(async () => {
      await setDefault(id);
      load();
      setNotice({
        title: `${id} is now the default for new ${where ? `chats on ${where}` : "chats"}`,
        undo: previous
          ? () => {
              setNotice(null);
              void run(async () => {
                await setDefault(previous);
                load();
              });
            }
          : undefined,
      });
    }).finally(() => setChoosing(null));
  };

  const toggle = (id: string) => {
    setConfirming(false);
    setOpen(open === id ? null : id);
  };

  // Another machine's host only deletes its own Lotus-made accounts (remote_accounts.rs).
  const removable = (a: AccountView) => (target ? a.source === "lotus" : a.source !== "default" && !a.inUse);
  const shown = (accounts ?? []).filter((a) => !a.hidden);
  const hidden = (accounts ?? []).filter((a) => a.hidden);
  const isSignedIn = (a: AccountView) => !!a.identity && !expired.has(a.id);
  const loginCount = shown.filter(isSignedIn).length;
  const signedOutDefault = shown.find((a) => a.inUse && !isSignedIn(a));
  const loaded = accounts !== null;

  const meta = !loaded
    ? null
    : shown.length === 0
      ? "None yet"
      : `${loginCount}${shown.length > loginCount ? ` of ${shown.length}` : ""} signed in`;

  return (
    <SettingsGroup
      title={where ? `${p.name} · ${where}` : p.name}
      meta={meta}
      action={
        loaded && shown.length > 0 ? (
          <Button variant="ghost" size="sm" icon aria-label={`Add ${p.name} account`} title="Add account" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            <Plus size={14} aria-hidden />
          </Button>
        ) : undefined
      }
      description={target ? `The logins ${p.name} runs on, on ${where}. New chats there start on the default one.` : undefined}
      footer={
        manual || error || notice ? (
          <>
            {notice && (
              <Toast
                title={notice.title}
                action={
                  notice.undo ? (
                    <Button variant="ghost" size="sm" onClick={notice.undo}>
                      Undo
                    </Button>
                  ) : undefined
                }
              />
            )}
            {manual && (
              <span className="block">
                Run this in a terminal{where ? ` on ${where}` : ""} to sign in: <code className="font-mono text-(--ui-ink) select-all">{manual}</code>
              </span>
            )}
            {error && (
              <span className="mt-1.5 block text-(--ui-err)" role="alert">
                {plainError(error)}
              </span>
            )}
          </>
        ) : undefined
      }
      as="ul"
    >
      {!loaded && !loadError && <LoadingRows />}
      {!loaded && loadError && <LoadFailed what={`${p.name} accounts${where ? ` on ${where}` : ""}`} detail={loadError} onRetry={() => load()} />}
      {signedOutDefault && (
        <li className="ui-row-item">
          <Banner>
            <b className="font-medium text-(--ui-ink)">
              {signedOutDefault.identity ? "Your default account's login expired." : "Your default account is signed out."}
            </b>{" "}
            New chats and terminals
            {where ? ` on ${where}` : ""} can&apos;t start until you sign in or pick another default.
          </Banner>
        </li>
      )}
      {loaded && shown.length === 0 && !adding && (
        <SettingRow as="li" label={`No ${p.name} account yet`} description={`Add one to run ${p.name} in chats and terminals.`}>
          <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
            <Plus size={13} aria-hidden /> Add account
          </Button>
        </SettingRow>
      )}
      {shown.map((a, i) => {
        const twin = a.identity && shown.slice(0, i).find((b) => b.identity?.email === a.identity?.email && b.identity?.org === a.identity?.org);
        const isExpired = !!a.identity && expired.has(a.id);
        const isWaiting = waiting === a.id && !isSignedIn(a);
        return (
          <SettingRow
            key={a.id}
            as="li"
            muted={!a.identity}
            leading={<Initials account={a} />}
            label={
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="truncate">{a.identity?.email ?? a.id}</span>
                {a.identity && <span className="shrink-0 text-(length:--ds-t-meta) font-normal text-(--ui-ink-4)">{a.id}</span>}
              </span>
            }
            description={
              isWaiting ? (
                <span className="flex items-center gap-1.5" role="status">
                  <Spinner /> Waiting for the sign-in to finish…
                </span>
              ) : (
                <span className="block truncate">
                  {twin && <span className="text-(--ui-warn)">Same login as {twin.id} · </span>}
                  {a.identity ? (a.identity.org ?? "Personal") : "Not signed in"}
                  {isExpired && <span className="text-(--ui-warn)"> · Login expired</span>}
                </span>
              )
            }
            body={
              open === a.id ? (
                confirming ? (
                  <RemoveConfirm account={a} provider={provider} remote={!!target} onCancel={() => setConfirming(false)} onRemove={(purge) => void remove(a.id, purge)} />
                ) : (
                  <Details account={a} provider={provider} onRemove={removable(a) ? () => setConfirming(true) : undefined} />
                )
              ) : undefined
            }
          >
            {a.inUse && <DefaultMark />}
            {isWaiting ? (
              <Button variant="ghost" size="sm" aria-label={`Stop waiting for ${a.id}`} onClick={stopWaiting}>
                Cancel
              </Button>
            ) : !isSignedIn(a) ? (
              <Button variant={a.inUse ? "primary" : "ghost"} size="sm" aria-label={`Sign in ${a.id}${isExpired ? " again" : ""}`} onClick={() => signIn(a)}>
                {isExpired ? "Sign in again" : "Sign in"}
              </Button>
            ) : a.inUse ? null : choosing === a.id ? (
              <span className="flex items-center gap-1.5 px-2 text-(length:--ds-t-meta) text-(--ui-ink-3)">
                <Spinner /> Saving…
              </span>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="ui-row-reveal"
                disabled={choosing !== null}
                aria-label={`Make ${a.id} the default${where ? ` on ${where}` : ""}`}
                onClick={() => choose(a.id)}
              >
                Make default
              </Button>
            )}
            <Button variant="ghost" size="sm" aria-label={`More for ${a.id}`} aria-expanded={open === a.id} onClick={() => toggle(a.id)}>
              <MoreHorizontal size={14} aria-hidden />
            </Button>
          </SettingRow>
        );
      })}
      {adding && (
        <li className="ui-row-item">
          <AddAccount
            provider={provider}
            taken={(accounts ?? []).map((a) => a.id)}
            onCancel={() => setAdding(false)}
            onCreate={create}
          />
        </li>
      )}
      {hidden.length > 0 && (
        <SettingRow
          as="li"
          muted
          label={`${hidden.length} removed from Lotus`}
          description="Not offered in Chat, Code, Canvas or Usage. Their files are untouched."
          body={
            showHidden ? (
              <ul className="flex flex-col gap-1.5">
                {hidden.map((a) => (
                  <li key={a.id} className="flex items-center gap-2">
                    <span className="flex-1 truncate">
                      {a.id} <span className="text-(--ui-ink-4)">{a.identity?.email}</span>
                    </span>
                    <Button size="sm" variant="ghost" aria-label={`Show ${a.id} again`} onClick={() => void run(async () => { await unhideAccount(a.id, provider); load(); })}>
                      Show again
                    </Button>
                  </li>
                ))}
              </ul>
            ) : undefined
          }
        >
          <Button size="sm" variant="ghost" aria-expanded={showHidden} onClick={() => setShowHidden(!showHidden)}>
            {showHidden ? "Hide list" : "Show"}
          </Button>
        </SettingRow>
      )}
    </SettingsGroup>
  );
}

/** The add form under the rows: a name checked as you type, then (Claude only) Shared or Private. */
function AddAccount({
  provider,
  taken,
  onCancel,
  onCreate,
}: {
  provider: AccountProvider;
  taken: string[];
  onCancel: () => void;
  onCreate: (name: string, isolated: boolean) => Promise<boolean>;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [context, setContext] = useState<"shared" | "private">("shared");
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();
  const problem = accountNameProblem(trimmed, taken);
  const submit = async () => {
    if (!trimmed || problem || busy) return;
    setBusy(true);
    const ok = await onCreate(trimmed, provider === "claude" && context === "private");
    if (!ok) setBusy(false);
  };
  return (
    <form
      className="flex flex-col gap-5 px-4 pt-4 pb-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className="flex flex-col gap-1.5">
        <span className="flex justify-between text-(length:--ds-t-meta) font-medium text-(--ui-ink-2)">
          <label htmlFor={`${id}-name`}>Name</label>
          {/* The count only matters near the limit. */}
          {trimmed.length >= NAME_MAX - 8 && (
            <span aria-hidden className={`tabular-nums ${trimmed.length > NAME_MAX ? "text-(--ui-err)" : "text-(--ui-ink-4)"}`}>
              {trimmed.length}/{NAME_MAX}
            </span>
          )}
        </span>
        <Input
          id={`${id}-name`}
          mono
          filled
          autoFocus
          aria-label="New account name"
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${id}-hint`}
          placeholder="work, client-a…"
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
        />
        <span id={`${id}-hint`} className={`text-(length:--ds-t-micro) ${problem ? "text-(--ui-err)" : "text-(--ui-ink-4)"}`} aria-live="polite">
          {problem ?? "Only for you, to tell accounts apart."}
        </span>
      </div>
      {provider === "claude" && (
        <div className="flex flex-col gap-1.5">
          <span className="text-(length:--ds-t-meta) font-medium text-(--ui-ink-2)">Chats and memory</span>
          <ChoiceCards label="Chats and memory" options={CONTEXT_OPTIONS} value={context} onChange={setContext} />
          <span className="text-(length:--ds-t-micro) text-(--ui-ink-4)">You can&apos;t change this later.</span>
        </div>
      )}
      <div className="flex items-center justify-end gap-1.5">
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={!trimmed || !!problem || busy}>
          {busy ? (
            <>
              <Spinner /> Creating…
            </>
          ) : (
            "Sign in with browser"
          )}
        </Button>
      </div>
    </form>
  );
}

function DefaultMark() {
  return (
    <span className="inline-flex items-center gap-1.5 pr-1 text-(length:--ds-t-meta) text-(--ui-ink-3)">
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-(--ui-ink)" />
      Default
    </span>
  );
}

function Spinner() {
  return <span aria-hidden className="inline-block h-3 w-3 shrink-0 animate-spin rounded-full border-[1.5px] border-current border-r-transparent motion-reduce:animate-none" />;
}

/** A tinted line at the top of a card: a problem with the rows under it. */
function Banner({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-2.5 bg-[color-mix(in_oklab,var(--ui-warn)_9%,transparent)] px-4 py-2.5 text-(length:--ds-t-meta) leading-snug text-(--ui-ink-2)">
      <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0 text-(--ui-warn)" />
      <span>{children}</span>
    </div>
  );
}

function LoadingRows() {
  return (
    <>
      <span className="sr-only" role="status">
        Loading accounts
      </span>
      {[0, 1].map((i) => (
        <li key={i} aria-hidden className="ui-row-item">
          <div className="ui-row">
            <span className="h-7 w-7 shrink-0 animate-pulse rounded-full bg-(--ui-fill-active) motion-reduce:animate-none" />
            <span className="flex flex-1 flex-col gap-2">
              <span className="h-2.5 w-2/5 animate-pulse rounded bg-(--ui-fill-active) motion-reduce:animate-none" />
              <span className="h-2 w-1/5 animate-pulse rounded bg-(--ui-fill-active) motion-reduce:animate-none" />
            </span>
          </div>
        </li>
      ))}
    </>
  );
}

/** A read that failed: what failed in plain words, the raw message one click away, and a retry. */
function LoadFailed({ what, detail, onRetry }: { what: string; detail: string; onRetry: () => void }) {
  return (
    <li className="ui-row-item">
      <div role="alert" className="flex items-start gap-2.5 bg-[color-mix(in_oklab,var(--ui-err)_7%,transparent)] px-4 py-3 text-(length:--ds-t-meta) text-(--ui-ink-2)">
        <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0 text-(--ui-err)" />
        <div className="min-w-0 flex-1">
          <b className="font-medium text-(--ui-ink)">Couldn&apos;t read your {what}.</b> Your chats are fine; only this list failed.
          <details className="mt-1">
            <summary className="cursor-pointer text-(--ui-ink-3)">Details</summary>
            <code className="mt-1 block font-mono text-(length:--ds-t-micro) break-all text-(--ui-ink-3) select-all">{detail}</code>
          </details>
        </div>
        <Button variant="ghost" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </li>
  );
}

/** Rust's messages start lowercase ("an account named x already exists"); show them as a sentence. */
function plainError(message: string) {
  const text = message.replace(/^Error:\s*/, "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Antigravity keeps one login per Mac user (Keychain `gemini`/`antigravity`, `accounts.rs`), so it
 * gets one row and no Add (mockups/accounts-multi-provider.html, "One login only"). Hidden when
 * `agy` is not installed.
 */
export function AntigravityLogin() {
  const { closeSettings } = useLotusSettings();
  const [login, setLogin] = useState<SingleLogin | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  useEffect(() => {
    getAntigravityLogin()
      .then(setLogin)
      .catch(() => {});
  }, []);
  if (!login) return null;
  const signIn = () => {
    if (requestSignInPane(login.loginCommand, null)) closeSettings();
    else setManual(login.loginCommand);
  };
  return (
    <SettingsGroup
      title="Antigravity"
      meta="One login per Mac"
      description="Antigravity keeps one login for this Mac user, so there is no Add. To switch, sign out and in again inside agy."
      footer={
        manual ? (
          <span className="block">
            Run this in a terminal to sign in: <code className="font-mono text-(--ui-ink) select-all">{manual}</code>
          </span>
        ) : undefined
      }
      as="ul"
    >
      <SettingRow
        as="li"
        leading={
          <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-(--ui-fill)">
            <CliLogo id="antigravity" brand size={14} />
          </span>
        }
        label={login.email ?? (login.signedIn ? "Signed in" : "Not signed in")}
        description={login.signedIn ? "Google account" : "Opens agy to sign in with Google"}
      >
        {!login.signedIn && (
          <Button variant="secondary" size="sm" aria-label="Sign in Antigravity" onClick={signIn}>
            Sign in
          </Button>
        )}
      </SettingRow>
    </SettingsGroup>
  );
}

/** Two letters for the row: the folder name, so two logins with one email still look different. */
function Initials({ account }: { account: AccountView }) {
  const letters = account.id.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "?";
  return (
    <span
      aria-hidden
      className={`relative grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${
        account.identity ? "bg-(--ui-fill-active) text-(--ui-ink-3)" : "text-(--ui-ink-4) shadow-[inset_0_0_0_1px_var(--ui-line)]"
      }`}
    >
      {letters}
      {account.context === "isolated" && (
        <span title="Private: own chats and memory" className="absolute -right-1 -bottom-1 grid h-3.5 w-3.5 place-items-center rounded-full bg-(--ui-card) text-(--ui-ink-3) shadow-[0_0_0_1px_var(--ui-line)]">
          <Lock size={8} strokeWidth={2.5} />
        </span>
      )}
    </span>
  );
}

const PROVIDER: Record<AccountProvider, { name: string; envKey: string }> = {
  claude: { name: "Claude", envKey: "CLAUDE_CONFIG_DIR" },
  codex: { name: "Codex", envKey: "CODEX_HOME" },
};

const foundIn = (source: AccountView["source"], provider: AccountProvider) =>
  ({ default: `${PROVIDER[provider].name}'s own folder`, env: `From ${PROVIDER[provider].envKey}`, ccs: "From ccs", lotus: "Made in Lotus" })[source];

/** Home as `~`, for display only (the title and the copy keep the full path). */
const tildePath = (dir: string) => dir.replace(/^(\/Users|\/home)\/[^/]+/, "~");

/** The row's drawer: the folder, then where it came from and whether it shares chats and memory. */
function Details({ account, provider, onRemove }: { account: AccountView; provider: AccountProvider; onRemove?: () => void }) {
  const [copied, setCopied] = useState(false);
  const shared = account.source === "default" || account.context === "shared";
  return (
    <div className="flex items-center gap-3 text-(length:--ds-t-meta) text-(--ui-ink-3)">
      <div className="group flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-mono text-(length:--ds-t-micro) text-(--ui-ink-2)" title={account.dir}>
            {tildePath(account.dir)}
          </span>
          <button
            type="button"
            className="shrink-0 text-(--ui-ink-4) opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-(--ui-ink)"
            aria-label={`Copy the folder of ${account.id}`}
            onClick={() => void copyTextToClipboard(account.dir).then(() => setCopied(true))}
          >
            {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
          </button>
        </span>
        <span>
          {foundIn(account.source, provider)}
          {provider === "claude" && (shared ? " · shared chats and memory" : " · private: own chats and memory")}
        </span>
      </div>
      {onRemove && (
        <Button size="sm" variant="ghost" className="text-(--ui-err)" aria-label={`${account.source === "lotus" ? "Delete" : "Remove"} ${account.id}`} onClick={onRemove}>
          {account.source === "lotus" ? "Delete…" : "Remove…"}
        </Button>
      )}
    </div>
  );
}

/**
 * The confirm under a row. What it says follows what the click will do: hide (ccs/env), or delete a
 * folder (a Lotus account, or ccs with the box ticked). A delete is blocked while anything runs on
 * the account, and needs the name typed when chats exist only in that folder.
 */
function RemoveConfirm({
  account,
  provider,
  remote,
  onCancel,
  onRemove,
}: {
  account: AccountView;
  provider: AccountProvider;
  remote: boolean;
  onCancel: () => void;
  onRemove: (purge: boolean) => void;
}) {
  const [purge, setPurge] = useState(false);
  const [typed, setTyped] = useState("");
  const [check, setCheck] = useState<AccountRemovalCheck | null>(null);
  const lotus = account.source === "lotus";
  const deletes = lotus || purge;

  useEffect(() => {
    // Another machine's processes and folders are not visible from here; its host checks for itself.
    if (remote) return;
    let live = true;
    accountRemovalCheck(account.id, provider)
      .then((c) => live && setCheck(c))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [account.id, provider, remote]);

  const running = deletes ? (check?.running ?? []) : [];
  const onlyHere = deletes && (account.context === "isolated" || !!check?.ownHistory);
  const blocked = running.length > 0 || (onlyHere && typed !== account.id);

  const typeToConfirm = onlyHere && running.length === 0;
  const actions = (
    <>
      <span className="flex-1" />
      <Button size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button size="sm" variant={deletes ? "danger" : "secondary"} disabled={blocked} onClick={() => onRemove(purge)}>
        {deletes ? "Delete" : "Remove"}
      </Button>
    </>
  );

  return (
    <div className="flex flex-col gap-2.5 rounded-(--ui-r-md) bg-(--ui-fill) px-3.5 py-3 text-(length:--ds-t-meta) text-(--ui-ink-2)">
      <p>
        <span className="block text-(--ui-ink)">{lotus ? `Delete ${account.id}?` : `Remove ${account.id} from Lotus?`}</span>
        <span className="text-(--ui-ink-3)">
          {lotus
            ? "Deletes its folder and signs it out."
            : account.source === "env"
              ? `It comes from ${PROVIDER[provider].envKey} in your shell, so Lotus only hides it.`
              : "Its files and login stay. You can show it again below."}
        </span>
      </p>
      {account.source === "ccs" && (
        <label className="flex items-center gap-2.5">
          <Switch checked={purge} onChange={setPurge} label="Also delete its folder and sign out" />
          Also delete its folder and sign out
        </label>
      )}
      {running.length > 0 && (
        <p className="text-(--ui-warn)" role="alert">
          {running.map((r) => r.replace(/^\d+\s+/, "")).join(", ")} still {running.length > 1 ? "run" : "runs"} on {account.id}. Close {running.length > 1 ? "them" : "it"} first.
        </p>
      )}
      {typeToConfirm && <p className="text-(--ui-err)">Its chats and memory exist only here and will be gone.</p>}
      <div className="flex items-center gap-2">
        {typeToConfirm && (
          <>
            <span>
              Type <b className="font-medium text-(--ui-ink)">{account.id}</b>
            </span>
            <Input mono filled aria-label={`Type ${account.id} to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} className="w-36" />
          </>
        )}
        {actions}
      </div>
    </div>
  );
}
