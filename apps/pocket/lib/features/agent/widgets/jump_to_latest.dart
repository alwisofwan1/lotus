import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// `↓ 12` in the bottom-right corner: newer output below what the operator is reading.
/// One chip for Chat and Terminal. [count] 0 draws the arrow alone ("there is more below").
class JumpToLatest extends StatelessWidget {
  const JumpToLatest({required this.count, required this.onTap, super.key});

  final int count;
  final VoidCallback onTap;

  /// Distance from the surface's bottom-right corner, the same on every surface.
  static const double inset = 14;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final shape = StadiumBorder(side: BorderSide(color: t.lineStrong));
    final counted = count > 0;

    return Semantics(
      button: true,
      label: counted ? 'Jump to latest, $count new' : 'Jump to latest',
      excludeSemantics: true,
      child: TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOutQuint,
        builder: (context, v, child) => Opacity(
          opacity: v,
          child: Transform.translate(offset: Offset(0, 6 * (1 - v)), child: child),
        ),
        child: DecoratedBox(
          decoration: ShapeDecoration(
            shape: shape,
            shadows: [BoxShadow(color: t.shadow.withValues(alpha: 0.6), blurRadius: 18, offset: const Offset(0, 8), spreadRadius: -8)],
          ),
          child: Material(
            color: t.raise,
            shape: shape,
            child: InkWell(
              onTap: onTap,
              customBorder: shape,
              child: Container(
                height: 34,
                constraints: const BoxConstraints(minWidth: 34),
                padding: counted ? const EdgeInsets.fromLTRB(10, 0, 12, 0) : EdgeInsets.zero,
                alignment: Alignment.center,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    CustomPaint(size: const Size.square(12), painter: _DownArrow(t.text)),
                    if (counted) ...[
                      const SizedBox(width: 6),
                      Text('$count', style: t.mono.copyWith(fontSize: 12, fontWeight: FontWeight.w500, color: t.text)),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _DownArrow extends CustomPainter {
  const _DownArrow(this.color);

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final s = size.width / 12;
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.6
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    canvas
      ..drawLine(Offset(6 * s, 2 * s), Offset(6 * s, 10 * s), paint)
      ..drawPath(
        Path()
          ..moveTo(2.5 * s, 6.5 * s)
          ..lineTo(6 * s, 10 * s)
          ..lineTo(9.5 * s, 6.5 * s),
        paint,
      );
  }

  @override
  bool shouldRepaint(_DownArrow old) => old.color != color;
}
