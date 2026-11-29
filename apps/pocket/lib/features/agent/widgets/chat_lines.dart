import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/runner_mark.dart';
import '../chat_transcript.dart';
import '../pending_dispatch.dart';
import 'prose_selection.dart';
import 'line_details.dart';

/// Your message, on your side.
///
/// Right-aligned, as side is the fastest authorship signal a phone has (no avatars, no
/// agent bubble). It hugs what you said and is capped short of the right edge.
class MineBubble extends StatelessWidget {
  const MineBubble({required this.text, this.at, this.state, this.onRetry, super.key});

  final String text;

  /// When the host says it happened. Null while this is still only the phone's claim,
  /// which is also why a pending bubble offers no timestamp to long-press for.
  final DateTime? at;

  final DispatchState? state;
  final VoidCallback? onRetry;

  bool get _failed => state == DispatchState.failed;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final at = this.at;

    return GestureDetector(
      onTap: _failed ? onRetry : null,
      onLongPress: at == null ? null : () => showLineDetails(context, text: text, at: at),
      child: Opacity(
        // Dimmed rather than marked with a spinner: the sentence is legible, and the
        // fact that it has not landed yet is a property of the whole line.
        opacity: state == DispatchState.sending ? 0.55 : 1,
        child: Padding(
          padding: const EdgeInsets.only(top: 4, bottom: 16),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              // Loose by default, so the bubble takes its own width and is only
              // clamped by what is left. The gutter is what stops it reaching the
              // far edge — no `LayoutBuilder`, and it holds at any width.
              const SizedBox(width: 48),
              Flexible(
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  decoration: BoxDecoration(
                    // One step further off the floor than a row: this is the only
                    // thing on the screen that is a *container*, so it has to survive
                    // being read at arm's length.
                    color: Color.alphaBlend(t.raise, Color.alphaBlend(t.raise, t.bg)),
                    borderRadius: BorderRadius.only(
                      topLeft: Radius.circular(context.shape[ShapeRole.bubble]),
                      topRight: Radius.circular(context.shape[ShapeRole.bubble]),
                      bottomLeft: Radius.circular(context.shape[ShapeRole.bubble]),
                      bottomRight: Radius.circular(context.shape[ShapeRole.tail]),
                    ),
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(text, style: t.ui.copyWith(fontSize: 15, height: 1.4, color: t.text)),
                      // `accepted` deliberately draws nothing: the host has it, so there
                      // is no longer anything to report about it.
                      if (state == DispatchState.sending || _failed) _meta(t),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// The send state, on the line it belongs to.
  ///
  /// Not a snackbar, which reports somewhere else, times out and leaves nothing behind. Red
  /// is allowed: a dispatch that never left the device is a failure.
  Widget _meta(AppTokens t) => Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Text(
          _failed ? 'not sent · tap to retry' : 'sending…',
          style: t.mono.copyWith(
            fontSize: 11,
            letterSpacing: 0.06 * 11,
            color: _failed ? t.error : t.muted,
          ),
        ),
      );
}

/// What it said, in serif. The typeface is the whole signal.
///
/// No long-press sheet: inside a `SelectionArea` it wins the gesture arena and the selection
/// toolbar never appears. The timestamp sits in the label row and copy is the selection menu's.
class ProseLine extends StatelessWidget {
  const ProseLine({
    required this.item,
    required this.agent,
    this.runner = '',
    this.onQuote,
    super.key,
  });

  final ChatItem item;

  /// `Cell.agentType`: the runner's mark drawn before the name.
  final String runner;

  /// Who is speaking. Drawn once above the words rather than as an avatar beside them:
  /// six unlabelled replies in a column read as one essay, which is exactly what a
  /// device showed. `MVP.md` bans avatars and this keeps that.
  final String agent;

  /// Quotes text into the composer, **unsent**. Null on a surface with no composer to
  /// quote into, and the affordance is then not drawn rather than drawn and inert.
  final void Function(String text)? onQuote;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Padding(
      padding: const EdgeInsets.only(top: 2, bottom: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // `◆ Kai · 20:46` in the page's own voice: who said it, and when ("an hour ago"
          // and "yesterday" decide whether to act).
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Row(
              children: [
                RunnerMarkGlyph(agentType: runner, color: t.muted, size: 13),
                const SizedBox(width: 6),
                Flexible(
                  child: Text(
                    '$agent · ${clockLabel(item.timestamp)}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: t.ui.copyWith(fontSize: 13, fontWeight: FontWeight.w500, color: t.muted),
                  ),
                ),
              ],
            ),
          ),
          SelectableProse(item: item, onQuote: onQuote),
          if (item.truncated) _cutOff(t),
          ProseActions(text: item.text, onQuote: onQuote),
        ],
      ),
    );
  }

  /// Says the message stops here because the host cut it, not because the agent
  /// finished. Mono under serif prose is this screen's grammar for "the app talking".
  Widget _cutOff(AppTokens t) => Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(
          'message cut short by the host — raw terminal has the rest',
          style: t.mono.copyWith(fontSize: 11.5, height: 1.5, color: t.muted),
        ),
      );
}
