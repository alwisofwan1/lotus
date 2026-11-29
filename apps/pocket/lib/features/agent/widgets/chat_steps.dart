import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../chat_transcript.dart';
import '../plan_notice.dart';
import 'line_details.dart';

/// Something the runner said that did not go wrong.
///
/// Shaped like [ProblemLine], coloured like a step: it is read in the same pass but is not a
/// failure, so the ink is not [AppTokens.error]. The glyph is `!`, not `✕`, at the same width.
class NoticeLine extends StatelessWidget {
  const NoticeLine({required this.item, super.key});

  final ChatItem item;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return GestureDetector(
      onLongPress: () => showLineDetails(context, text: item.text, at: item.timestamp),
      behavior: HitTestBehavior.opaque,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.baseline,
          textBaseline: TextBaseline.alphabetic,
          children: [
            SizedBox(
              width: 11,
              child: Text('!', style: t.mono.copyWith(fontSize: 10, color: t.muted)),
            ),
            const SizedBox(width: 7),
            Expanded(
              child: Text(
                planNoticeWords(item.text) ?? item.text,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: t.mono.copyWith(fontSize: 12, height: 1.45, color: t.muted),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// What went wrong, in the one colour this app already spends on that.
///
/// Shaped like a step (same column, mono, left glyph) because it is read in the same pass;
/// only the ink differs.
class ProblemLine extends StatelessWidget {
  const ProblemLine({required this.item, super.key});

  final ChatItem item;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return GestureDetector(
      onLongPress: () => showLineDetails(context, text: item.text, at: item.timestamp),
      behavior: HitTestBehavior.opaque,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.baseline,
          textBaseline: TextBaseline.alphabetic,
          children: [
            SizedBox(
              width: 11,
              child: Text('✕', style: t.mono.copyWith(fontSize: 10, color: t.error)),
            ),
            const SizedBox(width: 7),
            Expanded(
              child: Text(
                item.text,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: t.mono.copyWith(fontSize: 12, height: 1.45, color: t.error),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
