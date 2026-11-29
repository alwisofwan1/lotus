import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import 'line_details.dart';

/// `── TODAY ──` between turns that fall on different days, so "an hour ago" and
/// "yesterday" are not confused.
class DayMark extends StatelessWidget {
  const DayMark({required this.at, this.now, super.key});

  final DateTime at;
  final DateTime? now;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final rule = Expanded(child: Container(height: 1, color: t.line));

    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 12),
      child: Row(
        children: [
          rule,
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10),
            child: Text(
              dayLabel(at, now ?? DateTime.now()),
              style: t.mono.copyWith(fontSize: 11, letterSpacing: 0.13 * 11, color: t.muted),
            ),
          ),
          rule,
        ],
      ),
    );
  }
}

/// The top of what the host still has.
///
/// A transcript that simply stops reads as "this is everything", but the host keeps only
/// a ring of sixty entries per pane.
class HistoryEdge extends StatelessWidget {
  const HistoryEdge({required this.entries, super.key});

  final int entries;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Padding(
      padding: const EdgeInsets.only(top: 2, bottom: 12),
      child: Text(
        'start of the history the host keeps\nlast $entries entries',
        textAlign: TextAlign.center,
        style: t.mono.copyWith(fontSize: 11, height: 1.6, color: t.muted),
      ),
    );
  }
}

/// The agent is working, said at the end of the transcript where the eye already is.
///
/// The motion is the text, not a pulse: a breathing dot repaints forever, says "alive" on its
/// own schedule and hangs `pumpAndSettle`. Cross-fading each new phrase moves only on news.
class LiveLine extends StatelessWidget {
  const LiveLine({required this.text, super.key});

  final String text;

  /// Long enough to register as a change, short enough not to blur a fast-moving count.
  static const Duration fade = Duration(milliseconds: 220);

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: Row(
        children: [
          Container(
            width: 5,
            height: 5,
            decoration: BoxDecoration(color: t.dim, borderRadius: BorderRadius.circular(3)),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: AnimatedSwitcher(
              duration: fade,
              child: Text(
                text,
                // Keyed by the phrase, so an unchanged one is not re-faded on every
                // rebuild the transcript triggers.
                key: ValueKey(text),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: t.mono.copyWith(fontSize: 12, color: t.dim),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The one affordance for "there is newer output than what you are reading".
///
/// The count separates "there is more" from "there is a lot more". It exists only while the
/// operator has scrolled away, when nothing is being asked of them.
class JumpToLatest extends StatelessWidget {
  const JumpToLatest({required this.onTap, required this.unread, super.key});

  final VoidCallback onTap;
  final int unread;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final counted = unread > 0;

    return Semantics(
      button: true,
      label: counted ? 'Jump to latest, $unread new' : 'Jump to latest',
      child: Material(
        color: Color.alphaBlend(t.raise, t.bg),
        shape: counted
            ? RoundedRectangleBorder(borderRadius: context.shape.radius(ShapeRole.pill))
            : const CircleBorder(),
        child: InkWell(
          onTap: onTap,
          customBorder: counted
              ? RoundedRectangleBorder(borderRadius: context.shape.radius(ShapeRole.pill))
              : const CircleBorder(),
          child: Container(
            height: 34,
            width: counted ? null : 34,
            padding: counted ? const EdgeInsets.symmetric(horizontal: 12) : EdgeInsets.zero,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              shape: counted ? BoxShape.rectangle : BoxShape.circle,
              borderRadius: counted ? context.shape.radius(ShapeRole.pill) : null,
              border: Border.all(color: t.lineStrong),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('⌄', style: t.ui.copyWith(fontSize: 15, height: 1, color: t.dim)),
                if (counted) ...[
                  const SizedBox(width: 7),
                  Text(
                    '$unread new',
                    style: t.mono.copyWith(fontSize: 11.5, color: t.dim),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}


/// The space between two turns, and nothing else.
///
/// No rule, no label: [DayMark] already spends a hairline on the larger boundary. Sized
/// against the gaps inside a turn so one turn reads as one block at a glance.
class TurnGap extends StatelessWidget {
  const TurnGap({super.key});

    /// Measured on a device: the largest gap inside a turn is ~46 logical px, and 22 left the
    /// turn boundary barely wider than an ordinary gap. 48 is near twice that.
  @override
  Widget build(BuildContext context) => const SizedBox(height: 48);
}

/// The top edge of the transcript, dissolved into the floor.
///
/// A row crossing the header boundary was sliced flat, which reads as a rendering fault.
/// A gradient in `bg` rather than a `ShaderMask`, to avoid a `saveLayer` per scroll frame.
/// [IgnorePointer], so the top 28px of the list still takes the thumb.
class TranscriptTopFade extends StatelessWidget {
  const TranscriptTopFade({super.key});

  /// Deep enough to swallow one line of prose at 15.5/1.6, shallow enough that the
  /// newest thing above it is still legible through the tail of the gradient.
  static const double height = 28;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Positioned(
      top: 0,
      left: 0,
      right: 0,
      child: IgnorePointer(
        child: Container(
          height: height,
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [t.bg, t.bg.withValues(alpha: 0)],
            ),
          ),
        ),
      ),
    );
  }
}
