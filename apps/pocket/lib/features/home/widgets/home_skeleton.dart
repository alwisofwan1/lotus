import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// The project index before any machine has answered: still rows in the shape of the real
/// ones, under the real header. No spinner and no shimmer (`DESIGN.md` §8).
class HomeSkeleton extends StatelessWidget {
  const HomeSkeleton({super.key});

  /// Wide enough to look like names, varied so the rows do not read as a pattern.
  static const _names = [0.42, 0.3, 0.36, 0.48];

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Semantics(
      label: 'Loading projects',
      child: ExcludeSemantics(
        child: Column(
          children: [
            for (final share in _names)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
                decoration: BoxDecoration(border: Border(bottom: BorderSide(color: t.line))),
                child: Row(
                  children: [
                    _bar(context, t, width: 44, height: 44, role: ShapeRole.row),
                    const SizedBox(width: 16),
                    Expanded(
                      child: LayoutBuilder(
                        builder: (context, box) => Align(
                          alignment: Alignment.centerLeft,
                          child: _bar(context, t, width: box.maxWidth * share, height: 14),
                        ),
                      ),
                    ),
                    _bar(context, t, width: 36, height: 10),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _bar(BuildContext context, AppTokens t, {required double width, required double height, ShapeRole role = ShapeRole.tag}) =>
      Container(
        width: width,
        height: height,
        decoration: BoxDecoration(color: t.raise, borderRadius: context.shape.radius(role)),
      );
}
