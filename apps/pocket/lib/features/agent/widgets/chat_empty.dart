import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/refreshable.dart';

/// The way into raw output.
///
/// Drawn directly, as a `TextButton` gave it a filled pill. Shared by [ChatEmpty] and the
/// transcript's live tail, as it is the same door in both.
class RawTerminalRow extends StatelessWidget {
  const RawTerminalRow({required this.onTap, super.key});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Semantics(
      button: true,
      label: 'Open raw terminal',
      child: GestureDetector(
        onTap: onTap,
        behavior: HitTestBehavior.opaque,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 14),
          child: Text(
            'RAW TERMINAL',
            textAlign: TextAlign.center,
            style: t.mono.copyWith(
              fontSize: 11,
              letterSpacing: 0.16 * 11,
              color: t.dim,
            ),
          ),
        ),
      ),
    );
  }
}

/// An agent whose transcript has nothing in it yet.
///
/// A state, not an absence: the host's ring is in memory and empty after every desktop
/// restart, so it is centred with [RawTerminalRow] beneath it. Pullable ([Refreshable.fill])
/// to tell a dead socket from an agent that has not spoken.
class ChatEmpty extends StatelessWidget {
  const ChatEmpty({
    required this.note,
    required this.onRefresh,
    required this.onOpenTerminal,
    super.key,
  });

  final String note;
  final Future<void> Function() onRefresh;
  /// Null for a Chat agent the host runs with no terminal: then no way in is drawn (#359).
  final VoidCallback? onOpenTerminal;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Refreshable.fill(
      onRefresh: onRefresh,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                note,
                textAlign: TextAlign.center,
                style: t.mono.copyWith(fontSize: 11.5, height: 1.6, color: t.muted),
              ),
              if (onOpenTerminal != null) ...[
                const SizedBox(height: 10),
                RawTerminalRow(onTap: onOpenTerminal!),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
