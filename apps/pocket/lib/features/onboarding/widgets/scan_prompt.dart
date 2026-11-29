import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// The scan button and the line saying typing still works, kept as one widget so the
/// fields cannot be collapsed into an "advanced" disclosure unnoticed.
class ScanPrompt extends StatelessWidget {
  const ScanPrompt({required this.onScan, required this.busy, super.key});

  final VoidCallback onScan;

  /// A pairing request is already in the air. The camera is disabled rather than
  /// hidden: a control that vanishes mid-tap moves everything under the finger.
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Column(
      children: [
        _button(context, t),
        const SizedBox(height: 20),
        _orTypeIt(t),
      ],
    );
  }

  /// Outlined, not filled, even though it is the path most operators will take.
  ///
  /// This app allows exactly two filled shapes and both are already spoken for. More to
  /// the point, `Pair` below is the button that *commits* — making the scan look
  /// heavier than the thing it feeds would misdescribe which one is the decision.
  Widget _button(BuildContext context, AppTokens t) => Semantics(
        button: true,
        enabled: !busy,
        child: Material(
          color: Colors.transparent,
          borderRadius: context.shape.radius(ShapeRole.button),
          child: InkWell(
            onTap: busy ? null : onScan,
            borderRadius: context.shape.radius(ShapeRole.button),
            child: Container(
              alignment: Alignment.center,
              padding: const EdgeInsets.symmetric(vertical: 15),
              decoration: BoxDecoration(
                border: Border.all(color: t.lineStrong),
                borderRadius: context.shape.radius(ShapeRole.button),
              ),
              child: Text(
                'Scan the QR',
                style: t.ui.copyWith(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                  color: busy ? t.muted : t.text,
                ),
              ),
            ),
          ),
        ),
      );

  /// A rule with three words on it. The typed fields are a real path, not a
  /// disclosure — a collapsed "advanced" section would hide the only way in for a
  /// Standalone Host and for a phone whose camera was refused.
  Widget _orTypeIt(AppTokens t) => Row(
        children: [
          Expanded(child: Divider(color: t.line, height: 1)),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Text('or type it', style: t.ui.copyWith(fontSize: 11.5, color: t.dim)),
          ),
          Expanded(child: Divider(color: t.line, height: 1)),
        ],
      );
}
