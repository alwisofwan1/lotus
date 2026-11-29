import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// The way in to pairing a second machine. Outlined like `ScanPrompt`: filled shapes are
/// commits, and this only opens a screen. Sits below the host list, next to what it adds to.
class PairAnother extends StatelessWidget {
  const PairAnother({required this.onTap, super.key});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Padding(
      padding: const EdgeInsets.only(top: 22, bottom: 4),
      child: Semantics(
        button: true,
        child: Material(
          color: Colors.transparent,
          borderRadius: context.shape.radius(ShapeRole.button),
          child: InkWell(
            onTap: onTap,
            borderRadius: context.shape.radius(ShapeRole.button),
            child: Container(
              height: 48,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                border: Border.all(color: t.lineStrong),
                borderRadius: context.shape.radius(ShapeRole.button),
              ),
              child: Text(
                'Pair another machine',
                style: t.ui.copyWith(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                  color: t.text,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
