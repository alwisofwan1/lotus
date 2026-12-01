import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../data/sent_history.dart';

/// The history icon's list: what this phone sent to the pane (#344). It grows inside the
/// prompt box, above the field, like a shell's own history: newest at the bottom, next to
/// the field, older ones up. A tap fills the box; nothing is sent from here.
class EarlierList extends StatelessWidget {
  const EarlierList({required this.lines, required this.onPick, this.now, super.key});

  /// Newest first, as [SentHistory.to] gives them.
  final List<SentLine> lines;
  final ValueChanged<String> onPick;
  final DateTime? now;

  static const double rowHeight = kMinHitTarget;

  /// Rows on show before the list scrolls; the top one fades out.
  static const int shown = 5;

  /// `now`, `5m`, `2h`, `3d`: how long ago, in the fewest characters.
  static String age(DateTime at, DateTime now) {
    final d = now.difference(at);
    if (d.inMinutes < 1) return 'now';
    if (d.inHours < 1) return '${d.inMinutes}m';
    if (d.inDays < 1) return '${d.inHours}h';
    return '${d.inDays}d';
  }

  /// The same, read out: "2 minutes ago".
  static String spoken(DateTime at, DateTime now) {
    final d = now.difference(at);
    String n(int v, String unit) => '$v $unit${v == 1 ? '' : 's'} ago';
    if (d.inMinutes < 1) return 'just now';
    if (d.inHours < 1) return n(d.inMinutes, 'minute');
    if (d.inDays < 1) return n(d.inHours, 'hour');
    return n(d.inDays, 'day');
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final now = this.now ?? DateTime.now();
    final scrolls = lines.length > shown;
    Widget list = SizedBox(
      height: rowHeight * (scrolls ? shown : lines.length),
      child: ListView.builder(
        key: const ValueKey('earlier-list'),
        // Reversed: it opens at the newest, at the bottom, and scrolls up into older ones.
        reverse: true,
        padding: EdgeInsets.zero,
        itemExtent: rowHeight,
        itemCount: lines.length,
        itemBuilder: (context, i) => _row(context, t, lines[i], i, now),
      ),
    );
    if (scrolls) {
      list = ShaderMask(
        // A mask: only alpha counts, so any solid token does.
        shaderCallback: (r) => LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [t.text.withValues(alpha: 0), t.text.withValues(alpha: 1)],
          stops: const [0, 0.18],
        ).createShader(r),
        blendMode: BlendMode.dstIn,
        child: list,
      );
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(6, 14, 6, 0),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          list,
          // A hairline that fades at both ends: history above, the field below.
          Container(
            height: 1,
            margin: const EdgeInsets.fromLTRB(8, 6, 8, 0),
            decoration: BoxDecoration(
              gradient: LinearGradient(
                colors: [t.lineStrong.withValues(alpha: 0), t.lineStrong, t.lineStrong, t.lineStrong.withValues(alpha: 0)],
                stops: const [0, 0.2, 0.8, 1],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _row(BuildContext context, AppTokens t, SentLine line, int i, DateTime now) {
    final first = line.text.split('\n').first;
    final newest = i == 0;
    return Semantics(
      button: true,
      label: '$first, sent ${spoken(line.at, now)}',
      excludeSemantics: true,
      child: InkWell(
        key: ValueKey('earlier-$i'),
        onTap: () => onPick(line.text),
        borderRadius: context.shape.radius(ShapeRole.key),
        highlightColor: t.raise2,
        splashColor: Colors.transparent,
        child: Padding(
          padding: const EdgeInsets.only(left: 12, right: 10),
          child: Row(
            children: [
              SizedBox(
                width: 10,
                child: Text('❯', style: t.mono.copyWith(fontSize: 13, fontWeight: FontWeight.w600, color: t.faint)),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  first,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: t.ui.copyWith(fontSize: 14, color: newest ? t.text : t.dim),
                ),
              ),
              const SizedBox(width: 10),
              Text(age(line.at, now), style: t.mono.copyWith(fontSize: 12, color: t.faint)),
            ],
          ),
        ),
      ),
    );
  }
}
