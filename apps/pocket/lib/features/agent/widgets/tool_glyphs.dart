import 'dart:math' as math;
import 'dart:ui' show PointMode;

import 'package:flutter/widgets.dart';

/// The prompt box's own marks (#344): drawn on a 24-unit grid with round caps, so they sit
/// at one optical size next to the `/ @ !` characters. Shapes follow the mockup.
enum ToolGlyphShape {
  /// A clock turning back: the messages this phone sent before.
  history,

  /// A key cap: the raw keys.
  keys,
}

class ToolGlyph extends StatelessWidget {
  const ToolGlyph(this.shape, {required this.color, this.size = 18, this.stroke = 1.6, super.key});

  final ToolGlyphShape shape;
  final Color color;
  final double size;
  final double stroke;

  @override
  Widget build(BuildContext context) => SizedBox(
    width: size,
    height: size,
    child: CustomPaint(painter: _ToolGlyphPainter(shape, color, stroke)),
  );
}

class _ToolGlyphPainter extends CustomPainter {
  const _ToolGlyphPainter(this.shape, this.color, this.stroke);

  final ToolGlyphShape shape;
  final Color color;
  final double stroke;

  @override
  void paint(Canvas canvas, Size size) {
    final u = size.width / 24;
    canvas.scale(u);
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke / u
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    switch (shape) {
      case ToolGlyphShape.history:
        // From the left, down and round, stopping short of the top left: the gap is where it turns.
        canvas
          ..drawArc(
            Rect.fromCircle(center: const Offset(12, 12), radius: 8.5),
            math.pi,
            -314 * math.pi / 180,
            false,
            paint,
          )
          ..drawPath(Path()..moveTo(3.5, 4.5)..lineTo(3.5, 8.5)..lineTo(7.5, 8.5), paint)
          ..drawPath(Path()..moveTo(12, 8)..lineTo(12, 12.2)..lineTo(14.8, 14), paint);
      case ToolGlyphShape.keys:
        canvas
          ..drawRRect(RRect.fromLTRBR(2.5, 6, 21.5, 18, const Radius.circular(2.5)), paint)
          ..drawPoints(PointMode.points, const [Offset(6.5, 10), Offset(10, 10), Offset(13.5, 10), Offset(17, 10)], paint)
          ..drawLine(const Offset(8, 14.2), const Offset(16, 14.2), paint);
    }
  }

  @override
  bool shouldRepaint(_ToolGlyphPainter old) => old.shape != shape || old.color != color || old.stroke != stroke;
}
