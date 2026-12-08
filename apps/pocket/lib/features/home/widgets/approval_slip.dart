import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/approval.dart';
import '../../shared/age_label.dart';
import 'slide_to_answer.dart';
import 'slip_tear.dart';

/// Approves or rejects one LotusBot card; true when the card is settled (answered here or already elsewhere).
typedef DecideApproval = Future<bool> Function(BuildContext context, Approval card, {required bool approve});

/// A LotusBot approval card from a desktop Chat (#392), in the Needs you slip shape.
/// It answers only Approve or Reject; there is no way to open the chat from here.
class ApprovalSlip extends StatelessWidget {
  const ApprovalSlip({
    required this.card,
    required this.where,
    required this.onDecide,
    required this.now,
    this.offline = false,
    super.key,
  });

  final Approval card;

  /// The machine's name, empty where it tells nothing apart.
  final String where;
  final DecideApproval onDecide;
  final DateTime now;
  final bool offline;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: t.raise,
        borderRadius: context.shape.radius(ShapeRole.card),
        border: Border.all(color: t.waitingRule.withValues(alpha: 0.2)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _head(t),
          _ask(t),
          const SlipTear(),
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
            child: offline
                ? _needsConnection(t)
                : SlideToAnswer(
                    yesLabel: 'Approve',
                    noLabel: 'Reject',
                    onYes: () => onDecide(context, card, approve: true),
                    onNo: () => onDecide(context, card, approve: false),
                  ),
          ),
        ],
      ),
    );
  }

  Widget _head(AppTokens t) {
    final age = ageLabel(now.difference(card.at).inMilliseconds.clamp(0, 1 << 53));
    final meta = [if (where.isNotEmpty) where, ?age].join(' · ');
    return Container(
      color: t.waitingTint,
      padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
      child: Row(
        children: [
          SizedBox.square(
            dimension: 24,
            child: Center(
              child: switch (card.avatar) {
                final avatar? => Text(avatar, style: t.ui.copyWith(fontSize: 16, fontWeight: FontWeight.w600, color: t.text)),
                null => Icon(Icons.verified_user_outlined, size: 20, color: t.dim),
              },
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  card.chat,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: t.ui.copyWith(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w600, color: t.text),
                ),
                if (meta.isNotEmpty)
                  Text(
                    meta,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: t.ui.copyWith(fontSize: 13, height: 18 / 13, color: t.muted),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 10),
          Container(width: 6, height: 6, decoration: BoxDecoration(color: t.waitingRule, shape: BoxShape.circle)),
          const SizedBox(width: 6),
          Text(
            'Wants your OK',
            style: t.ui.copyWith(fontSize: 13, height: 18 / 13, fontWeight: FontWeight.w600, color: t.waiting),
          ),
        ],
      ),
    );
  }

  Widget _ask(AppTokens t) => Padding(
    padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          card.title,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: t.ui.copyWith(fontSize: 15, height: 22 / 15, fontWeight: FontWeight.w600, color: t.text),
        ),
        if (card.reason case final reason? when reason.isNotEmpty) ...[
          const SizedBox(height: 4),
          Text(
            reason,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: t.ui.copyWith(fontSize: 13, height: 18 / 13, color: t.muted),
          ),
        ],
      ],
    ),
  );

  Widget _needsConnection(AppTokens t) => SizedBox(
    height: SlideToAnswer.height,
    child: Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Icon(Icons.cloud_off_outlined, size: 18, color: t.muted),
        const SizedBox(width: 8),
        Text('Needs connection', style: t.ui.copyWith(fontSize: 15, color: t.dim)),
      ],
    ),
  );
}
