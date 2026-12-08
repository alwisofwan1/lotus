import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// A 1 px dashed line with a notch cut at each edge, like a ticket's tear-off.
class SlipTear extends StatelessWidget {
  const SlipTear({super.key});

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return SizedBox(
      height: 12,
      child: CustomPaint(
        painter: _TearPainter(dash: t.lineStrong, notch: t.bg),
      ),
    );
  }
}

class _TearPainter extends CustomPainter {
  const _TearPainter({required this.dash, required this.notch});

  final Color dash;
  final Color notch;

  @override
  void paint(Canvas canvas, Size size) {
    final y = size.height / 2;
    final line = Paint()
      ..color = dash
      ..strokeWidth = 1;
    for (var x = 12.0; x < size.width - 12; x += 8) {
      canvas.drawLine(Offset(x, y), Offset(x + 4, y), line);
    }
    final fill = Paint()..color = notch;
    canvas
      ..drawCircle(Offset(0, y), 6, fill)
      ..drawCircle(Offset(size.width, y), 6, fill);
  }

  @override
  bool shouldRepaint(_TearPainter old) => old.dash != dash || old.notch != notch;
}
