"use client";

import { EditorContent, useEditor } from "@tiptap/react";
import { ArrowUp, Mic, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

import type { ComposerStatus, SendMode, SentMessage } from "../domain/composer";
import type { Attachment } from "../domain/thread-event";
import type { Pick } from "@/modules/browser/domain/preview";
import { onSendNotes, useNotesFor } from "@/modules/browser/store/design-notes-store";
import type { InteractionState } from "../domain/thread-state";
import type { ApprovalDecision, ChatThread, Runner } from "../runtime/chat-runtime-client";
import { AttachButton, AttachmentDrafts, AttachmentDrop } from "./ChatAttachments";
import { CHAT_FILE_DROP, CHAT_FILE_OVER } from "./file-drag";
import { NoteList, sendNotesLabel } from "@/modules/browser/ui/DesignNotes";
import { QuoteCards } from "./ChatQuotes";
import type { Quote } from "../domain/quotes";
import type { ShownPage } from "@/modules/browser/domain/page-context";
import { PageChips } from "@/modules/browser/ui/PageChips";
import { useOffRecord } from "./LotusBotMark";
import { ChatRequest } from "./ChatRequest";
import { ChatQueue, type QueueView } from "./ChatQueue";
import { ChatTeam } from "./ChatTeam";
import { teamOf } from "../domain/team";
import { MentionPopover, useMentionPicker, type MentionChip } from "./ChatMention";
import { chatEditorExtensions, composerFocuser, insertAtCaret as insertInto, paragraphs, textBeforeCaret } from "./chat-editor";
import { SkillChip, SlashPopover, useSlashPicker } from "./ChatSlash";
import { pastedFiles, useChatAttachments } from "./useChatAttachments";
import type { ChatFolderFiles } from "../view-model/useChatFiles";
import { useChatVoice } from "../view-model/useChatVoice";
import { readComposerDraft, writeComposerDraft } from "../domain/composer-draft";
import { ChatMicButton, ChatVoiceBar, ChatVoiceHeard, ChatVoicePolished, ChatVoiceUnder, micTitle } from "./ChatVoice";
import { useAriaKeyShortcuts, useFormatShortcut } from "@/lib/hooks/useShortcutLabel";

const NO_FILES: readonly string[] = [];
const noop = () => {};
/** No local queue (a composer used on its own): a send during a turn goes out at once. */
const NO_QUEUE: QueueView = { items: [], phase: "waiting", onSteer: noop, onEdit: noop, onRemove: noop, onClear: noop, onSendNext: noop, onEditing: noop };

// Mockup: mockups/lotus-chat.fig, page "04a Composer" (#274). Every label comes from thread state.
// mockups/chat-composer-states.html: the bar under the editor holds controls only. What is going on
// lives where it happens — a copy on its chip, the send mode on the button, a wait on one status line.
const MODE_LABELS: Record<Exclude<SendMode, "send">, { tag: string; hint: string }> = {
  steer: { tag: "Steer", hint: "Read after the current step" },
  queue: { tag: "Queue", hint: "Read when this reply ends, or after its next step" },
};
/** The local queue's button: held in Lotus, sent as the next turn. */
const QUEUE_LABEL = { tag: "Queue", hint: "Sends when this turn ends" };

/** What a held message waits for, as the status line and the button's tooltip say it. */
const HELD_FOR = {
  copy: "when the attachments are copied",
  machine: "when the machine answers again",
} as const;

interface ChatComposerProps {
  threadId: string;
  /** LotusBot's chat: show Off the record (#402). */
  offRecord?: boolean;
  /** Whose `/` commands and skills the picker lists. */
  runner?: Runner;
  status: ComposerStatus;
  /** Queued and steered messages not read yet; a plain send shows in the timeline instead. */
  unread: readonly (SentMessage & { mode: Exclude<SendMode, "send"> })[];
  /** The model picker, first in the bar under the editor. */
  model?: ReactNode;
  /** Permission mode and the like, shown beside it. */
  details: readonly string[];
  /** `steer`: ⌘Enter during a turn, sent now instead of queued. */
  onSend: (text: string, attachments: Attachment[], steer?: boolean) => Promise<void>;
  /** The thread's queue (mockups/chat-queue.html). With it, Enter during a turn queues and ⌘Enter
   *  steers; without it, a send during a turn goes out at once, as Queue or Steer. */
  queue?: QueueView;
  onStop: () => void;
  /** Requests the running turn waits on, oldest first; the composer shows the first. */
  waiting: readonly InteractionState[];
  cwd: string | null;
  onDecide: (interactionId: string, decision: ApprovalDecision) => Promise<void>;
  /** Text put in the editor from outside (a run's "Ask to fix"); `n` changes per fill. Not sent.
   *  `append` adds it after what is typed instead of replacing it; `attachments` are put back too. */
  fill?: { text: string; n: number; append?: boolean; attachments?: readonly Attachment[] } | null;
  /** Called once the fill is in the editor, so the owner drops it: kept, it came back on every
   *  remount (opening another chat and back), long after it was sent. */
  onFilled?: () => void;
  /** A Design Mode note was clicked in the list: show it on its page. */
  onOpenNote?: (note: Pick) => void;
  /** The page the Preview shows (#377): it goes with the next message unless removed. */
  page?: ShownPage | null;
  onRemovePage?: () => void;
  /** Text selected on that page; it goes with the next message. */
  selection?: string | null;
  onRemoveSelection?: () => void;
  /** The caret came into the composer: the moment to look for a selection on the page. */
  onEditorFocus?: () => void;
  /** Passages quoted from the chat; they go with the next message. */
  quotes?: readonly Quote[];
  onRemoveQuote?: (id: string) => void;
  /** A Review note's card was clicked: open it in the diff. */
  onEditQuote?: (id: string) => void;
  /** Who answers: "Claude", "Codex", or the provider's name. */
  agentName?: string;
  /** The agent's plan line, at the top of the card. */
  plan?: ReactNode;
  /** The chat folder's files, offered by `@`. */
  folder?: ChatFolderFiles;
  /** Files this thread changed; a bare `@` offers them first. */
  changed?: ReadonlySet<string>;
  /** Chats `@` can name; this one is left out. */
  chats?: readonly ChatThread[];
  /** This chat, to show the agents it handed work to (among `chats`), and how to open one. */
  lead?: ChatThread;
  onOpenChat?: (threadId: string) => void;
  /** Chat is the mode on screen (not a pane in Code): the voice keys are this composer's. */
  voiceLive?: boolean;
  /** A remote chat whose machine is unreachable: typing stays, sending waits. */
  offline?: boolean;
  /** Why attachments cannot go with this chat; null = they can. */
  refuse?: string | null;
  /** Filled with "put the caret here" while mounted, for the page's ⌘L (composer-focus.ts). */
  focusRef?: { current: (() => boolean) | null };
  /** The chat runs on another machine; attachments are copied there as they are added (ADR-0069). */
  remote?: boolean;
}

/**
 * Enter sends, Shift+Enter is a new line. Sending while a turn runs queues or steers it. While the
 * turn waits on a request, the request takes the top of the composer and sending is off: the text
 * becomes the note sent with Deny, or the user's own answer to a question.
 */
export function ChatComposer({ threadId, offRecord: offRecordShown = false, runner = "claude", status, unread, model, details, onSend, onStop, waiting, cwd, onDecide, fill, onFilled, onOpenNote, page = null, onRemovePage, selection = null, onRemoveSelection, onEditorFocus, quotes = [], onRemoveQuote, onEditQuote, plan, agentName = "Claude", folder, changed, chats, lead, onOpenChat = noop, voiceLive = false, offline = false, refuse = null, remote = false, queue, focusRef }: ChatComposerProps) {
  // What was typed here before another chat was opened (or the app reloaded); read once per mount.
  const [saved] = useState(() => readComposerDraft(threadId));
  const picks = useNotesFor(threadId);
  const shortcut = useFormatShortcut();
  const ariaShortcut = useAriaKeyShortcuts();
  // Whether the caret is here: the ⌘L hint shows only while it is not (mockups/chat-composer-focus-hint.html).
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [offRecord, toggleOffRecord] = useOffRecord(threadId, offRecordShown);
  const attach = useChatAttachments({ threadId, anchor: formRef, refuse, initial: saved?.attachments, remote: remote ? "now" : null });
  const { drafts, dropping: fileDropping } = attach;
  // A file dragged from the remote Files tab (file-drag.ts); the composer is its only target.
  const [fileOver, setFileOver] = useState(false);
  const dropping = fileDropping || fileOver;
  const { restore: attachRestore } = attach;
  useEffect(() => {
    const form = formRef.current;
    if (!form || !remote) return;
    const onOver = (event: Event) => setFileOver((event as CustomEvent<boolean>).detail);
    const onDrop = (event: Event) => attachRestore([(event as CustomEvent<Attachment>).detail]);
    form.addEventListener(CHAT_FILE_OVER, onOver);
    form.addEventListener(CHAT_FILE_DROP, onDrop);
    return () => {
      form.removeEventListener(CHAT_FILE_OVER, onOver);
      form.removeEventListener(CHAT_FILE_DROP, onDrop);
    };
  }, [remote, attachRestore]);
  const running = status.activity !== null;
  const queueView = queue ?? NO_QUEUE;
  /** Enter during a turn holds the message in Lotus; ⌘Enter sends it in now. */
  const queues = queue !== undefined && running && !status.free;
  const team = useMemo(() => (lead && chats ? teamOf(lead, chats) : []), [lead, chats]);
  const request = waiting[0]?.interaction ?? null;
  const insertAtCaret = (text: string, typed: number, chip?: MentionChip) => insertInto(editor, text, typed, chip);
  const mention = useMentionPicker({ files: folder?.files ?? NO_FILES, truncated: folder?.truncated, changed, chats, current: threadId, cwd, enabled: !request && runner !== "api", onInsert: insertAtCaret });
  const mentionRef = useRef(mention);
  mentionRef.current = mention;
  const slash = useSlashPicker({
    runner,
    cwd,
    enabled: !request,
    commands: true,
    onCommand: (name) => void send(`/${name}`),
    // Removes the typed `/query`, which is everything before the caret.
    onSkill: () => editor?.chain().deleteRange({ from: 1, to: editor.state.selection.from }).run(),
    onInsert: insertAtCaret,
    initialSkill: saved?.skill,
  });
  const editorFocusRef = useRef(onEditorFocus);
  editorFocusRef.current = onEditorFocus;
  const slashRef = useRef(slash);
  slashRef.current = slash;
  // LotusBot's approval card says Reject, and typing never approves it.
  const placeholder = request
    ? `Add a note — ${agentName} gets it only if you ${request.kind === "gate" ? "Reject" : request.kind === "proposal" ? "Keep current" : "Deny"}…`
    : slash.skill
      ? (slash.skill.argumentHint ?? "Add details, or send as is…")
      : running && !status.free
        ? queue
          ? "Add to the queue…"
          : "Add to the running turn…"
        : picks.length > 0
          ? "Add a message, or just send the notes"
        : quotes.length > 0 || selection
          ? "Ask about this…"
          : page
            ? "Ask about this page…"
            : team.length > 0 || status.free
              ? `Message ${lead?.agentName ?? agentName}…`
              : "Ask anything…";
  const placeholderRef = useRef(placeholder);
  placeholderRef.current = placeholder;
  const submitRef = useRef<() => void>(() => {});
  const steerRef = useRef<() => boolean>(() => false);

  const pasteRef = useRef(attach.paste);
  pasteRef.current = attach.paste;

  const [armed, setArmed] = useState<string | null>(null);
  const armedRef = useRef(armed);
  armedRef.current = armed;
  // Send was pressed while a copy ran or the machine was away: the message goes by itself once it can.
  const [held, setHeld] = useState(false);
  const heldRef = useRef(held);
  heldRef.current = held;
  const quotesRef = useRef(quotes);
  quotesRef.current = quotes;
  const removeQuoteRef = useRef(onRemoveQuote);
  removeQuoteRef.current = onRemoveQuote;

  const editor = useEditor({
    immediatelyRender: false,
    content: saved?.doc ?? undefined,
    extensions: chatEditorExtensions({ placeholder: () => placeholderRef.current, onEnter: () => submitRef.current(), onModEnter: () => steerRef.current() }),
    editorProps: {
      // Before the keymaps, so the picker takes Enter, Tab, arrows and Escape while it is open.
      handleKeyDown: (view, event) => {
        const picker = slashRef.current;
        if (event.isComposing || view.composing) return false;
        const { empty, from } = view.state.selection;
        if (event.key === "Backspace" && empty && from === 1 && picker.backspaceAtStart()) return true;
        // Backspace in an empty input marks the last quote, a second one removes it (like tags in Mail).
        const lastQuote = quotesRef.current.at(-1);
        if (event.key === "Backspace" && empty && from === 1 && view.state.doc.textContent === "" && lastQuote) {
          if (armedRef.current === lastQuote.id) removeQuoteRef.current?.(lastQuote.id);
          else setArmed(lastQuote.id);
          return true;
        }
        if (armedRef.current) setArmed(null);
        if (mentionRef.current.keyDown(event.key, event.shiftKey) || picker.keyDown(event.key, event.shiftKey)) {
          event.stopPropagation();
          return true;
        }
        if (event.key === "Escape" && heldRef.current) {
          setHeld(false);
          return true;
        }
        return false;
      },
      attributes: { class: "chat-composer-input", role: "textbox", "aria-label": "Message", "aria-multiline": "true" },
      handlePaste: (_view, event) => {
        const files = pastedFiles(event.clipboardData);
        if (files.length === 0) return false;
        void pasteRef.current(files);
        return true;
      },
    },
    onCreate: ({ editor: e }) => setText(e.getText({ blockSeparator: "\n" })),
    onUpdate: ({ editor: e }) => setText(e.getText({ blockSeparator: "\n" })),
    onFocus: () => {
      setFocused(true);
      editorFocusRef.current?.();
    },
    onBlur: () => setFocused(false),
    onTransaction: ({ editor: e }) => {
      const beforeCaret = textBeforeCaret(e);
      slashRef.current.track(beforeCaret);
      mentionRef.current.track(beforeCaret);
    },
  });

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    writeComposerDraft(threadId, { doc: editor.isEmpty ? null : editor.getJSON(), attachments: drafts.map((d) => d.attachment), skill: slash.skill });
  }, [editor, threadId, text, drafts, slash.skill]);

  // The cursor comes back here when nothing else holds it: on mount (the first message from Start
  // swaps in this editor, a thread switch mounts a new one) and after a send. WebKit leaves a clicked
  // button unfocused, so `body` means "nowhere"; a field or terminal the user picked keeps it.
  const reclaimFocus = () => {
    const active = document.activeElement;
    if (editor && !editor.isDestroyed && (!active || active === document.body)) editor.commands.focus("end");
  };
  const reclaimRef = useRef(reclaimFocus);
  reclaimRef.current = reclaimFocus;
  useEffect(() => reclaimRef.current(), [editor]);

  useEffect(() => {
    if (!focusRef || !editor) return;
    const focus = composerFocuser(editor);
    focusRef.current = focus;
    return () => {
      if (focusRef.current === focus) focusRef.current = null;
    };
  }, [editor, focusRef]);

  // The editor is a textbox that owns the picker's listbox; ProseMirror leaves these attributes alone.
  const { "aria-controls": controls, "aria-activedescendant": activeOption } = mention.open ? mention.inputAria : slash.inputAria;
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const dom = editor.view.dom;
    dom.setAttribute("aria-autocomplete", "list");
    dom.setAttribute("aria-keyshortcuts", ariaShortcut("⌘L"));
    for (const [name, value] of [["aria-controls", controls], ["aria-activedescendant", activeOption]] as const) {
      if (value) dom.setAttribute(name, value);
      else dom.removeAttribute(name);
    }
  }, [editor, controls, activeOption, ariaShortcut]);

  // The placeholder is a decoration; an empty transaction redraws it when the state changes.
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr);
  }, [editor, placeholder]);

  useEffect(() => {
    if (!fill || !editor || editor.isDestroyed) return;
    const content = paragraphs(fill.text);
    if (fill.append && !editor.isEmpty) editor.chain().focus("end").insertContent(content).run();
    else editor.chain().setContent({ type: "doc", content }, { emitUpdate: true }).focus("end").run();
  }, [editor, fill]);

  // A new quote means "now ask about it": the caret goes to the input.
  const quoteCount = useRef(quotes.length);
  useEffect(() => {
    if (quotes.length > quoteCount.current && editor && !editor.isDestroyed) editor.commands.focus("end");
    quoteCount.current = quotes.length;
  }, [editor, quotes.length]);

  const { restore } = attach;
  useEffect(() => {
    if (!fill || !editor || editor.isDestroyed) return;
    if (fill.attachments?.length) restore(fill.attachments);
    onFilled?.();
  }, [editor, fill, restore, onFilled]);

  const { blocked, copying } = attach;
  const hasContentWith = (typed: string) => typed.trim() !== "" || slash.skill !== null || drafts.length > 0 || picks.length > 0 || quotes.length > 0 || Boolean(selection);
  const canSendWith = (typed: string) => hasContentWith(typed) && !blocked && !copying && !offline;
  const canSend = canSendWith(text);
  /** What a message sent now would have to wait for; null = nothing, it goes at once. */
  const waitsFor = copying ? "copy" : offline ? "machine" : null;
  const canHold = hasContentWith(text) && !blocked && waitsFor !== null;

  // ⌘Enter while held: the held message goes as a steer once it can.
  const [heldSteer, setHeldSteer] = useState(false);
  /** `command`: a picked `/clear` or `/compact`, sent alone. The typed `/query` goes; attachments stay.
   *  `steer`: sent in now even while the turn runs, not queued. */
  const send = async (command?: string, steer = false) => {
    // Read from the editor, not state: a dictated turn sent with ⌘Enter lands in the same tick.
    const typed = editor && !editor.isDestroyed ? editor.getText({ blockSeparator: "\n" }) : text;
    const message = command ?? slash.message(typed.trim());
    if (sending || request) return;
    // Enter in an empty composer while the queue is paused sends its next message.
    if (!command && !hasContentWith(typed) && queueView.phase === "paused" && queueView.items.length > 0) {
      queueView.onSendNext();
      return;
    }
    // Not ready yet: hold it. The text stays editable and what is in the editor then is what goes.
    if (!command && !canSendWith(typed)) {
      if (hasContentWith(typed) && !blocked && waitsFor) {
        setHeldSteer(steer);
        setHeld(true);
      }
      return;
    }
    setHeld(false);
    setSending(true);
    try {
      await onSend(message, command ? [] : attach.attachments, steer);
      editor?.commands.clearContent(true);
      slash.clear();
      if (!command) attach.clear();
    } catch {
      // The page shows the error; the text stays so it can be sent again.
    } finally {
      setSending(false);
      reclaimFocus();
    }
  };
  submitRef.current = () => void send(undefined, held && heldSteer);
  steerRef.current = () => {
    // Voice owns ⌘Enter while it listens: it finishes the turn and sends it.
    if (voiceRef.current?.capturing) return false;
    void send(undefined, true);
    return true;
  };

  // ⌘Enter in a note's card.
  const cardRef = useRef<(trusted: boolean) => void>(() => {});
  cardRef.current = (trusted) => (trusted ? submitRef.current() : editor && composerFocuser(editor)());
  useEffect(() => onSendNotes(threadId, (trusted) => cardRef.current(trusted)), [threadId]);

  // A held message goes once nothing holds it back; a copy that failed, or an emptied editor, drops the hold.
  const hasContent = hasContentWith(text);
  useEffect(() => {
    if (!held) return;
    if (blocked || !hasContent) return setHeld(false);
    if (!copying && !offline && !request && !sending) submitRef.current();
  }, [held, blocked, hasContent, copying, offline, request, sending]);

  const voiceRef = useRef<{ capturing: boolean } | null>(null);
  const voice = useChatVoice({
    editor,
    thread: { id: threadId, name: agentName },
    live: voiceLive,
    send: () => {
      if (sending || request) return false;
      void send();
      return true;
    },
  });
  voiceRef.current = voice;
  // A question carries its own answer box; the editor, and so the mic, step aside.
  const voiceOn = request?.kind !== "question";
  // Nothing in the composer at all: talking is the action, so the mic takes Send's place.
  const talkFirst = voiceOn && !running && !request && text.trim() === "" && !slash.skill && drafts.length === 0 && picks.length === 0 && quotes.length === 0 && !selection;

  const decide = async (decision: ApprovalDecision) => {
    if (!request || sending) return;
    setSending(true);
    try {
      await onDecide(request.id, decision);
      editor?.commands.clearContent(true);
    } catch {
      // The page shows the error; the request stays so it can be decided again.
    } finally {
      setSending(false);
      reclaimFocus();
    }
  };

  // With a queue, Enter during a turn always queues; the turn's own mode is what ⌘Enter does.
  const mode = queues ? QUEUE_LABEL : status.mode === "send" || status.free ? null : MODE_LABELS[status.mode];
  const starting = sending && !running;
  // The button says the action it will take: a send during a turn steers or queues it.
  const sendNotes = picks.length > 0 && !request ? sendNotesLabel(picks.length) : null;
  const label = canSend || canHold || held ? (mode?.tag ?? sendNotes) : null;
  /** Why the button shows a ring instead of its arrow. */
  const wait: "copy" | "machine" | "starting" | null = starting ? "starting" : canHold || held ? waitsFor : null;
  // The mode is the turn's when the message leaves, not when Send was pressed: the line follows it live.
  const heldMode = queues && heldSteer ? MODE_LABELS[status.mode === "send" ? "steer" : status.mode] : mode;
  const heldLine = `Sends as ${heldMode ? heldMode.tag : "a new message"} ${HELD_FOR[waitsFor ?? "copy"]}`;
  const sendTitle = held
    ? `${heldLine} · click or Esc to cancel`
    : blocked
      ? "Remove the attachment marked in red to send"
      : starting
        ? `Starting ${agentName}…`
        : canHold
          ? waitsFor === "copy"
            ? "Still copying · press to send as soon as it is done"
            : "The machine is not answering · press to send when it is back"
          : queues
            ? `${QUEUE_LABEL.hint} · ${shortcut("⌘⏎")} steers it in now`
            : (mode?.hint ?? undefined);

  return (
    <form
      ref={formRef}
      className="chat-composer"
      data-off-record={offRecord || undefined}
      data-chat-file-drop={remote ? "" : undefined}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <div
        className="chat-composer-card"
        data-slash={slash.open || mention.open || undefined}
        data-running={running || undefined}
        data-waiting={request ? true : undefined}
        data-dropping={dropping || undefined}
      >
        <SlashPopover slash={slash} place="above" />
        <MentionPopover mention={mention} place="above" />
        {dropping && <AttachmentDrop />}
        {plan}
        {/* Working shows in the timeline; the strip is only for a turn blocked on the user. */}
        {running && request && (
          <div className="chat-composer-strip">
            <span className="chat-composer-dot" aria-hidden />
            <span className="chat-composer-strip-label">
              {request.kind === "question" ? request.questions[0]?.header || "Question" : "Waiting for you"}
            </span>
            <span className="chat-composer-strip-step">
              {`${request.kind === "question" ? (request.questions[0]?.header ? "· Question" : "") : request.toolName}${waiting.length > 1 ? ` · ${waiting.length} waiting` : ""}`}
            </span>
            <button type="button" className="chat-composer-stop" onClick={onStop}>
              <Square size={9} fill="currentColor" aria-hidden />
              Stop
            </button>
          </div>
        )}
        <ChatTeam leadId={threadId} team={team} onOpen={onOpenChat} />
        <ChatQueue steered={unread} queue={queueView} running={running} />
        {request && (
          <ChatRequest
            interaction={request}
            count={waiting.length}
            cwd={cwd}
            text={text.trim()}
            busy={sending}
            onDecide={(decision) => void decide(decision)}
          />
        )}
        {request?.kind !== "question" && <PageChips page={page} selected={selection} onRemovePage={onRemovePage} onRemoveSelection={onRemoveSelection} />}
        {request?.kind !== "question" && <QuoteCards quotes={quotes} armed={armed} onRemove={(id) => onRemoveQuote?.(id)} onEdit={onEditQuote} />}
        {request?.kind !== "question" && <NoteList notes={picks} onOpen={onOpenNote} />}
        {request?.kind !== "question" && <AttachmentDrafts drafts={drafts} onRemove={attach.remove} />}
        {attach.error && (
          <p className="chat-composer-attach-error" role="alert">
            {attach.error}
          </p>
        )}
        {/* One line about a wait the user started; it never wraps, so nothing below it moves twice. */}
        {(starting || (held && waitsFor)) && !request && (
          <div className="chat-composer-status" role="status">
            <span className="chat-composer-spinner" aria-hidden />
            <span className="chat-composer-status-text">
              {starting ? `Starting ${agentName} · the first message takes a few seconds` : heldLine}
            </span>
            {held && (
              <button type="button" className="chat-composer-status-cancel" onClick={() => setHeld(false)} title="Esc">
                Cancel
              </button>
            )}
          </div>
        )}
        {/* A question carries its own answer box, so the editor steps aside while one is open. */}
        {offRecord && request?.kind !== "question" && (
          <p className="chat-composer-off-record-note">Off the record: LotusBot saves nothing from this chat to Memory until you turn it off.</p>
        )}
        <div className="chat-composer-line" hidden={request?.kind === "question"} data-voice-over={voice.capturing && !text.trim() ? true : undefined}>
          <SkillChip slash={slash} />
          <EditorContent editor={editor} className="chat-composer-editor" />
          {/* How to get back here, while the caret is elsewhere. Empty only: a draft is its own
              reminder. Always mounted and out of the flow, so its fade moves nothing. */}
          <span className="chat-composer-focus-hint" aria-hidden data-shown={!focused && text.trim() === "" && !slash.skill && !request && !voice.capturing ? true : undefined}>
            <kbd>{shortcut("⌘L")}</kbd> to type
          </span>
        </div>
        {voiceOn && <ChatVoiceHeard voice={voice} />}
        {voiceOn && voice.capturing ? (
          <div className="chat-composer-foot">
            <ChatVoiceBar voice={voice} />
          </div>
        ) : (
        <div className="chat-composer-foot" hidden={request?.kind === "question"}>
          <AttachButton disabled={request !== null} onPick={attach.pick} />
          {model}
          {offRecordShown && (
            <button
              type="button"
              className="chat-composer-off-record"
              aria-pressed={offRecord}
              title="While on, LotusBot saves nothing to Memory"
              onClick={toggleOffRecord}
            >
              Off the record
            </button>
          )}
          {request ? null : voice.polished ? (
            <span className="chat-composer-hint">
              <ChatVoicePolished voice={voice} />
            </span>
          ) : (
            <span className="chat-composer-details" title={`${shortcut("⏎")} send · ${shortcut("⇧⏎")} new line`}>
              {details.map((detail) => (
                <span key={detail}>{detail}</span>
              ))}
            </span>
          )}
          {queues && !request && (canSend || canHold) && (
            <span className="chat-composer-steer-hint">
              <kbd>{shortcut("⌘⏎")}</kbd> to steer
            </span>
          )}
          {/* Always mounted, so typing never moves anything: it only fades in once the main button is Send. */}
          {voiceOn && <ChatMicButton voice={voice} hidden={talkFirst} disabled={sending} />}
          {running && !request && !canSend && !canHold && !held ? (
            <button type="button" className="chat-composer-send" aria-label="Stop" onClick={onStop}>
              <Square size={11} fill="currentColor" aria-hidden />
            </button>
          ) : (
            <>
              {/* Typing during a turn turns Send into Steer/Queue; Stop stays reachable beside it. */}
              {running && !request && (
                <button type="button" className="chat-composer-stop-mini" aria-label="Stop" onClick={onStop}>
                  <Square size={9} fill="currentColor" aria-hidden />
                </button>
              )}
              {/* One button, two faces: the mic while there is nothing to send, Send once there is. */}
              <button
                type={talkFirst || held ? "button" : "submit"}
                className="chat-composer-send"
                data-face={talkFirst ? "mic" : "send"}
                data-primary={talkFirst || undefined}
                data-unavailable={(talkFirst && !voice.available) || undefined}
                data-labelled={(!talkFirst && label !== null) || undefined}
                data-waiting={wait ?? undefined}
                data-held={held || undefined}
                aria-label={talkFirst ? "Dictate" : held ? "Cancel send" : starting ? "Starting" : (label ?? mode?.tag ?? "Send")}
                title={talkFirst ? micTitle(voice) : sendTitle}
                onClick={talkFirst ? () => voice.toggle() : held ? () => setHeld(false) : undefined}
                disabled={talkFirst ? sending : !(canSend || canHold || held) || sending || request !== null}
                style={wait === "copy" && attach.progress !== null ? ({ "--chat-send-progress": `${attach.progress}%` } as CSSProperties) : undefined}
              >
                <Mic size={16} strokeWidth={1.8} className="chat-send-face" data-face="mic" aria-hidden />
                <ArrowUp size={16} strokeWidth={2.4} className="chat-send-face" data-face="send" aria-hidden />
                {/* A copy fills the ring as it goes; a wait with no measure (starting, the machine away) spins it. */}
                <span className="chat-send-wait" data-measured={(wait === "copy" && attach.progress !== null) || undefined} aria-hidden />
                {label && <span className="chat-send-label">{label}</span>}
              </button>
            </>
          )}
        </div>
        )}
      </div>
      {voiceOn && <ChatVoiceUnder voice={voice} />}
    </form>
  );
}
