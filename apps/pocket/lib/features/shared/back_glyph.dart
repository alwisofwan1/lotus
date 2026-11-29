import 'package:flutter/material.dart';

import '../../app/theme/theme.dart';
import 'glyphs.dart';

/// The way back, one shape on every screen: a 36px `raise` disc with the chevron, the same
/// step off the floor as other pressable surfaces. The 44px hit box is larger than the disc.
class BackGlyph extends StatelessWidget {
  const BackGlyph({required this.onTap, this.label = 'Back', super.key});

  final VoidCallback onTap;
  final String label;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Semantics(
      button: true,
      label: label,
      child: InkWell(
        onTap: onTap,
        customBorder: const CircleBorder(),
        splashColor: t.raise,
        highlightColor: t.raise,
        child: SizedBox(
          width: kMinHitTarget,
          height: kMinHitTarget,
          child: Center(
            child: Container(
              width: 36,
              height: 36,
              decoration: BoxDecoration(color: t.raise, shape: BoxShape.circle),
              child: Center(
                // Nudged one pixel left: a chevron's optical centre sits right of its box.
                child: Padding(
                  padding: const EdgeInsets.only(right: 1),
                  child: Chevron(color: t.text, direction: ChevronDirection.left, size: 12, stroke: 1.8),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
