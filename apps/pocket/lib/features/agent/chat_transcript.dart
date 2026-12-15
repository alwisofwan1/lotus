import '../../data/conversation_builder.dart';
import '../../models/conversation.dart';
import '../../models/transcript.dart';

/// Which of the three kinds of line an item is, told apart by typeface, not decoration
/// (`MVP.md`) — hence no `stripe` or `icon` field.
enum ChatLine {
  /// What you asked. Rendered sans, inside the only bubble in the app.
  prompt,

  /// What it is asking **you** — a question with options, drawn as its own card. Never a
  /// permission: a permission takes a yes or a no, this takes a choice.
  question,

  /// What it did. Rendered mono: `Read src/legacy/shim.ts`, `Edit … +0 −34`.
  step,

  /// What it said. Rendered serif — the agent's own last message.
  prose,

  /// What went wrong. Rendered mono like a step, in [AppTokens.error].
  ///
  /// Was folded into [step] until 2026-09-08, which made an interruption or a failed
  /// tool look exactly like a file being read. Three meanings, one appearance.
  problem,

  /// Something worth knowing that did not go wrong.
  ///
  /// Mono like a [step] and in [AppTokens.muted] — never red, which is for failure alone.
  /// A recoverable error (`{type: "error", recoverable: true}`, e.g. a plan-limit warning)
  /// must not draw like an interrupted turn, nor the reverse.
  notice,

  /// What it was working out before it said anything.
  ///
  /// Serif *italic*: the agent's own voice, but not addressed to the operator.
  thinking,
}

/// One line of Chat, already decided.
class ChatItem {
  const ChatItem({
    required this.kind,
    required this.text,
    required this.timestamp,
    this.label,
    this.diff,
    this.truncated = false,
    this.open = false,
    this.status,
    this.questions,
    this.turnId,
    this.stopReason,
  });

  final ChatLine kind;

  /// The questions, when this is a [ChatLine.question]. Null for every other kind — a card
  /// draws from these, never from [text], because an option's own words have nowhere else to go.
  final List<UserQuestion>? questions;

  /// The prompt, the step's target, or the prose — whichever this line is.
  final String text;

  /// Tool name for a [ChatLine.step] (`Read`, `Edit`), null otherwise.
  final String? label;

  /// `+0 −34`, or null when no diff applies.
  ///
  /// Null and `+0 −0` differ: a `Read` cannot change anything, an `Edit` with zeros
  /// touched nothing. The host omits counts for the former (`contract/README.md`).
  final String? diff;

  /// Whether [text] stops short of what the agent said — only ever true on
  /// [ChatLine.prose].
  final bool truncated;

  /// A [ChatLine.step] whose result has not arrived — the tool is still running, or the
  /// ring evicted its `tool-post`. Carried so a line can say "still" without a spinner.
  final bool open;

  /// The runner's own word for how the step ended: `completed`, `failed`, `cancelled`,
  /// `in_progress`, `pending`. Kept as the wire string so a newer status still draws as a
  /// step rather than vanishing.
  final String? status;

  final DateTime timestamp;

  /// Which turn this line belongs to, as the host grouped it — null for a line that has
  /// no turn yet (a pending dispatch, the live tail).
  ///
  /// Carried rather than re-derived: the host decides turn boundaries once for every
  /// client, and `ChatLayout` groups on this.
  final String? turnId;

  /// How the turn this line belongs to ended — `end_turn`, `cancelled`, `error`,
  /// `max_turns` — as the wire string. Null while open, or for a line with no turn.
  ///
  /// On every line of the turn, not only its last: filtering can drop the last line, and
  /// the group would lose the reason it stopped.
  final String? stopReason;

  /// The same line, tagged with the turn it came from.
  ///
  /// A method rather than `turnId:` on every arm of [ChatTranscript._lineFor]: that switch
  /// decides *which typeface a part is drawn in*, and the turn is not its question.
  ChatItem inTurn(String id, String? reason) => ChatItem(
        kind: kind,
        text: text,
        timestamp: timestamp,
        label: label,
        diff: diff,
        truncated: truncated,
        open: open,
        status: status,
        questions: questions,
        turnId: id,
        stopReason: reason,
      );
}

/// Chat's content, derived from the conversation's turns.
///
/// Reads parts, not hook events; the host's converter owns turn and tool pairing. This
/// layer decides only the typeface a part is drawn in. `unknown` draws as a step labelled
/// by its raw type (never dropped); `reasoning` and `status` draw nothing.
class ChatTranscript {
  const ChatTranscript(this.items);

  final List<ChatItem> items;

  bool get isEmpty => items.isEmpty;

  /// Hook entries, as the live stream and an older host still deliver them.
  factory ChatTranscript.of(List<TranscriptEntry> entries) =>
      ChatTranscript.ofTurns(turnsFromEntries(entries, Provenance.hook));

  factory ChatTranscript.ofTurns(List<Turn> turns) {
    final items = <ChatItem>[];
    for (final turn in turns) {
      for (final part in turn.parts) {
        final item = _lineFor(part);
        if (item != null) items.add(item.inTurn(turn.turnId, turn.stopReason));
      }
    }
    return ChatTranscript(items);
  }

  /// `UserPromptSubmit`, as its own entry — kept as a name other code refers to.
  static const String userSaid = 'prompt-submit';

  static ChatItem? _lineFor(Part part) => switch (part) {
        UserMessagePart(:final text) when text.isNotEmpty =>
          ChatItem(kind: ChatLine.prompt, text: text, timestamp: part.ts),
        AssistantTextPart(:final text, :final truncated) when text.isNotEmpty => ChatItem(
            kind: ChatLine.prose, text: text, truncated: truncated, timestamp: part.ts),
        // Redacted reasoning is dropped rather than drawn as an empty block: the host
        // says the runner withheld it, and an empty rule would read as a rendering bug.
        ReasoningPart(:final text, :final redacted) when text.isNotEmpty && !redacted =>
          ChatItem(kind: ChatLine.thinking, text: text, timestamp: part.ts),
        ToolCallPart() when part.title.isNotEmpty || part.toolName.isNotEmpty => ChatItem(
            kind: ChatLine.step,
            text: part.title,
            label: part.toolName,
            diff: _diffFor(part),
            open: part.isOpen,
            status: part.status,
            timestamp: part.ts,
          ),
        // **A card only while it is a question.** Once it is over the options are no longer
        // anything to choose between — a list of roads not taken, above the agent's reply,
        // taking half the screen. `bb` does not keep them either: its form is a *pending*
        // interaction, and a resolved one leaves the thread with the ordinary event.
        QuestionPart(:final questions) when questions.isNotEmpty && !part.isOpen => ChatItem(
            kind: ChatLine.step,
            label: 'question',
            text: _settled(part),
            status: part.cancelled ? 'cancelled' : 'completed',
            timestamp: part.ts,
          ),
        QuestionPart(:final questions) when questions.isNotEmpty => ChatItem(
            kind: ChatLine.question,
            text: questions.first.question,
            questions: questions,
            timestamp: part.ts,
          ),
        // `recoverable` is the host's own word for "this did not go wrong", and it decides
        // which of the two kinds this is. Red is not a synonym for "the runner spoke up".
        ErrorPart(:final message, :final recoverable) => ChatItem(
            kind: recoverable ? ChatLine.notice : ChatLine.problem,
            text: message,
            label: recoverable ? 'notice' : 'error',
            timestamp: part.ts),
        // Read-only: the desktop's card answers a gate (#395), so the phone only says so.
        GatePart(:final title, :final target) => ChatItem(
            kind: ChatLine.notice,
            label: 'gate',
            text: '${_gateWords(part)}: $title — $target',
            timestamp: part.ts),
        UnknownPart(:final rawType, :final summary) =>
          ChatItem(kind: ChatLine.step, text: summary, label: rawType, timestamp: part.ts),
        _ => null,
      };

  static String _gateWords(GatePart part) => switch (part.outcome) {
        null => 'Waiting for approval on the desktop',
        'approved' => 'Approved on the desktop',
        _ => 'Rejected on the desktop',
      };

  /// The one line a settled question leaves behind: what was chosen, or — when the answer
  /// named nothing, and when the operator refused it — what was asked.
  static String _settled(QuestionPart part) {
    final chosen = (part.answered ?? const {}).values.expand((a) => a).toList(growable: false);
    return chosen.isEmpty ? part.questions.first.question : chosen.join(', ');
  }

  /// `+0 −34`. Null when the host sent neither count.
  ///
  /// Uses U+2212 MINUS, not a hyphen — it aligns with `+` at the same optical weight,
  /// which matters in a mono column of these.
  static String? _diffFor(ToolCallPart part) {
    if (!part.hasDiff) return null;
    return '+${part.additions ?? 0} −${part.deletions ?? 0}';
  }
}
