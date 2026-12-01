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

/// The space between two turns, and nothing else.
///
/// No rule, no label: [DayMark] already spends a hairline on the larger boundary. Sized
/// against the gaps inside a turn so one turn reads as one block at a glance.
class TurnGap extends StatelessWidget {
  const TurnGap({super.key});

  /// Gaps inside a turn are now ~16 px (bubble 16, prose 6 + its action row), so 32 still
  /// reads as a boundary without leaving half a screen of floor between turns.
  @override
  Widget build(BuildContext context) => const SizedBox(height: 32);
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
