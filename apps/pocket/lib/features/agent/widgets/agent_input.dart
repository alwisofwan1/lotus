import 'package:flutter/material.dart';

import '../../../data/agent_repository.dart';
import '../../../data/dictation.dart';
import '../../../data/mutation_outcome.dart';
import '../../../models/cell.dart';
import '../../shared/composer.dart';
import '../../shared/mutation_notice.dart';
import 'quote_strip.dart';
import 'composer_context.dart';

/// Puts a chosen line in the field, caret at the end, **unsent**.
///
/// Lives beside the composer rather than in the page because it is a fact about this
/// strip: the palette hands over text, and the operator still reads it and still presses
/// send. A palette that executed would be a wrong machine away from a bad afternoon.
void prefill(TextEditingController field, String line) {
  field.text = line;
  field.selection = TextSelection.collapsed(offset: line.length);
}

/// Sends one key press to the pane's PTY, and says so only when it did not land.
///
/// Not the page's `_send`, which echoes a bubble into Chat and appends a submit key.
Future<void> sendKeys(
  BuildContext context, {
  required AgentRepository repository,
  required Cell cell,
  required String data,
}) async {
  final outcome =
      await repository.sendInput(cell.ref, data, reason: 'Type into ${cell.title}');
  if (!context.mounted || outcome.succeeded) return;
  final notice = noticeFor(outcome, agent: cell.title);
  if (notice == null) return;
  // Replaces rather than queues. One notice per keystroke would stack a wall of
  // identical snackbars over the terminal the operator is trying to read, and the
  // second one tells them nothing the first did not.
  ScaffoldMessenger.maybeOf(context)
    ?..removeCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(notice)));
}

/// Sends a prompt box's writes in order (`promptWrites`), and stops at the first that
/// did not land. True when all did; the box keeps its text otherwise.
Future<MutationOutcome> sendPrompt(
  BuildContext context, {
  required AgentRepository repository,
  required Cell cell,
  required List<String> writes,
}) async {
  for (final data in writes) {
    final outcome = await repository.sendInput(cell.ref, data, reason: 'Send to ${cell.title}');
    if (outcome.succeeded) continue;
    final notice = context.mounted ? noticeFor(outcome, agent: cell.title) : null;
    if (notice != null && context.mounted) {
      ScaffoldMessenger.maybeOf(context)
        ?..removeCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(notice)));
    }
    return outcome;
  }
  return const MutationSent();
}

/// Everything the operator can say right now, as one strip at the foot of the page.
///
/// Chat's alone: there is no composer under Terminal, where typing is the dock's job and
/// a long prompt is written in Chat.
class AgentInput extends StatelessWidget {
  const AgentInput({
    required this.cell,
    required this.repository,
    required this.controller,
    this.focusNode,
    required this.sending,
    required this.terminalShown,
    required this.terminalLive,
    required this.answerable,
    required this.onSend,
    this.dictation,
    this.quote,
    this.onDropQuote,
    this.placeholder,
    super.key,
  });

  /// What the empty field says for the agent's state; null leaves it to the mood.
  final String? placeholder;

  final Cell cell;
  final AgentRepository repository;

  /// Owned by the page rather than by the composer, so a snippet chosen in the terminal
  /// has somewhere to land. See [Composer.controller].
  final TextEditingController controller;

  /// So a question's `Type something.` can put the keyboard where the terminal put its cursor.
  final FocusNode? focusNode;

  final bool sending;
  final bool terminalShown;

  /// Whether the terminal is taking keys. When it is, this strip **must not** offer a
  /// text field: two fields cannot share one keyboard, and the one that wins is whichever
  /// was tapped last — which is how a command meant for a shell ends up in a composer.
  final bool terminalLive;

  final bool answerable;

  final Dictation? dictation;

  /// What `Add to chat` is holding for this reply, or null when nothing is. The markers
  /// are added at dispatch (`withQuote`), so this is the agent's own words, unmarked.
  final String? quote;

  /// Drops it. Required alongside [quote] in practice — a strip with no way out is the
  /// one shape this must never be.
  final VoidCallback? onDropQuote;

  final Future<bool> Function(String text) onSend;

  @override
  Widget build(BuildContext context) {
    // **Nothing at all under Terminal.** Typing there is the dock's job (tiket 04), and
    // the quick answers moved inside it, above the dock (tiket 06).
    if (terminalShown || terminalLive) return const SizedBox.shrink();

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Composer(
          mood: answerable ? ComposerMood.asking : ComposerMood.working,
          agent: cell.title,
          placeholder: answerable ? null : placeholder,
          enabled: !sending,
          controller: controller,
          focusNode: focusNode,
          // Both halves or neither: a microphone with nowhere to send the audio is a
          // button that can only disappoint. `canDictateOn` reads the host's live
          // capabilities, so a desktop that gains a provider gets its mic without a
          // re-pair — and a Standalone Host never shows one.
          dictation: repository.canDictateOn(cell.host) ? dictation : null,
          dictateOn: cell.host,
          above: switch ((quote, onDropQuote)) {
            (final String held, final VoidCallback drop) =>
              QuoteStrip(text: held, onDrop: drop),
            _ => null,
          },
          about: ComposerContext(cell: cell),
          onSend: (text) => onSend(text),
        ),
      ],
    );
  }
}
