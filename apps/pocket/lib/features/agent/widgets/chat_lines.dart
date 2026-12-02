import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../chat_transcript.dart';
import '../pending_dispatch.dart';
import 'prose_selection.dart';
import 'reply_actions.dart';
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
        opacity: state == DispatchState.sending || state == DispatchState.held ? 0.55 : 1,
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
                      if (state != null && state != DispatchState.accepted) _meta(t),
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
          switch (state) {
            DispatchState.failed => 'not sent · tap to retry',
            DispatchState.held => 'sent when the agent is up',
            _ => 'sending…',
          },
          style: t.mono.copyWith(
            fontSize: 11,
            letterSpacing: 0.06 * 11,
            color: _failed ? t.error : t.muted,
          ),
        ),
      );
}

/// What it said, with no name or time around it: side already says who is speaking.
///
/// The turn's [answer] keeps Copy and Quote under it. An earlier reply shows them when
/// tapped, on a soft tint that marks which reply they belong to, and hides them on the next
/// tap. Holding a word still selects text.
class ProseLine extends StatefulWidget {
  const ProseLine({required this.item, this.onQuote, this.answer = true, super.key});

  final ChatItem item;

  /// Quotes text into the composer, **unsent**. Null on a surface with no composer to
  /// quote into, and the affordance is then not drawn rather than drawn and inert.
  final void Function(String text)? onQuote;

  /// The last reply of its turn.
  final bool answer;

  @override
  State<ProseLine> createState() => _ProseLineState();
}

class _ProseLineState extends State<ProseLine> {
  bool _open = false;

  /// Where and when the current touch began, to tell a tap from a drag or a hold.
  (Offset, Duration)? _down;

  bool get _shows => widget.answer || _open;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final item = widget.item;
    final speed = AppMotion.of(context, AppMotion.settle);

    final content = Padding(
      padding: const EdgeInsets.only(top: 6, bottom: 2),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SelectableProse(item: item, onQuote: widget.onQuote),
          if (item.truncated) _cutOff(t),
          AnimatedSize(
            duration: speed,
            curve: AppMotion.curve,
            alignment: Alignment.topLeft,
            child: _shows
                ? Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: ReplyActions(text: item.text, onQuote: widget.onQuote),
                  )
                : const SizedBox(width: double.infinity),
          ),
        ],
      ),
    );

    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          // The tint reaches past the words; the words stay on the column's edge.
          Positioned(
            left: -10,
            right: -10,
            top: 0,
            bottom: 0,
            child: AnimatedContainer(
              duration: speed,
              curve: AppMotion.curve,
              decoration: BoxDecoration(
                color: _open && !widget.answer ? t.raise : t.raise.withValues(alpha: 0),
                borderRadius: context.shape.radius(ShapeRole.block),
              ),
            ),
          ),
          if (widget.answer)
            content
          else
            // A raw listener, not a GestureDetector: the selection region inside wins every
            // tap in the gesture arena, so a recognizer here never fires.
            Listener(
              behavior: HitTestBehavior.translucent,
              onPointerDown: (e) => _down = (e.position, e.timeStamp),
              onPointerUp: (e) {
                final down = _down;
                _down = null;
                if (down == null) return;
                final still = (e.position - down.$1).distance < kTouchSlop;
                final quick = e.timeStamp - down.$2 < kLongPressTimeout;
                if (still && quick) setState(() => _open = !_open);
              },
              onPointerCancel: (_) => _down = null,
              child: content,
            ),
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
