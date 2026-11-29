import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';
import '../page_mode.dart';

/// Chat ⇄ Terminal as one round key, the twin of `‹`. It shows where a tap goes; the glyph
/// turns over on the switch, and two pips say which view is on (the dark page says it too).
/// [compact] is the mini bar's version: a 32px disc in a 36px hit box.
class ViewSwitch extends StatelessWidget {
  const ViewSwitch({required this.shown, required this.onShow, this.compact = false, super.key});

  final AgentSurface shown;
  final ValueChanged<AgentSurface> onShow;
  final bool compact;

  static const double disc = 38;
  static const double _compactDisc = 32;
  static const Duration _turn = Duration(milliseconds: 420);

  double get _disc => compact ? _compactDisc : disc;
  double get _box => compact ? 36 : kMinHitTarget;

  AgentSurface get _target =>
      shown == AgentSurface.chat ? AgentSurface.terminal : AgentSurface.chat;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final onTerminal = shown == AgentSurface.terminal;
    final target = _target;
    final glyph = _disc * 18 / disc;

    return Semantics(
      key: ValueKey('view-${target.name}'),
      button: true,
      label: target == AgentSurface.chat ? 'Chat' : 'Terminal',
      hint: 'Switch view',
      excludeSemantics: true,
      onTap: () => onShow(target),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {
          Tactile.chose();
          onShow(target);
        },
        child: SizedBox(
          width: _box,
          height: _box,
          child: Center(
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 220),
              curve: Curves.easeOutQuart,
              width: _disc,
              height: _disc,
              decoration: BoxDecoration(
                // The way back's disc, so `‹` and this key read as a pair on either ground.
                color: t.raise,
                shape: BoxShape.circle,
                border: Border.all(color: t.line, width: 1),
              ),
              child: Stack(
                alignment: Alignment.center,
                children: [
                  Padding(
                    padding: EdgeInsets.only(bottom: _disc * 0.1),
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        _Turning(
                          visible: !onTerminal,
                          away: -1,
                          child: CustomPaint(
                            size: Size.square(glyph),
                            painter: ViewGlyphPainter(AgentSurface.terminal, t.text),
                          ),
                        ),
                        _Turning(
                          visible: onTerminal,
                          away: 1,
                          child: CustomPaint(
                            size: Size.square(glyph),
                            painter: ViewGlyphPainter(AgentSurface.chat, t.text),
                          ),
                        ),
                      ],
                    ),
                  ),
                  Positioned(
                    bottom: _disc * 0.13,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        _pip(t, !onTerminal),
                        const SizedBox(width: 2),
                        _pip(t, onTerminal),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _pip(AppTokens t, bool on) => AnimatedContainer(
        duration: const Duration(milliseconds: 300),
        curve: Curves.easeOutCubic,
        width: on ? 7 : 3,
        height: 3,
        decoration: BoxDecoration(
          color: on ? t.text : t.faint,
          borderRadius: BorderRadius.circular(2),
        ),
      );
}

/// A glyph that turns a quarter and shrinks away when it is not the one shown.
/// [away] is the turn's direction, so the two glyphs cross rather than follow each other.
class _Turning extends StatelessWidget {
  const _Turning({required this.visible, required this.away, required this.child});

  final bool visible;
  final double away;
  final Widget child;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(end: visible ? 0 : 1),
        duration: ViewSwitch._turn,
        curve: Curves.easeOutBack,
        builder: (_, gone, child) => Opacity(
          opacity: (1 - gone).clamp(0.0, 1.0),
          child: Transform.rotate(
            angle: away * gone * 1.5708,
            child: Transform.scale(scale: 1 - 0.5 * gone.clamp(0.0, 1.0), child: child),
          ),
        ),
        child: child,
      );
}

/// Painted rather than typed (`glyphs.dart`), on a 20-unit grid: a bubble with a soft tail
/// and two lines of text for Chat; a small window with a prompt and a cursor for Terminal.
class ViewGlyphPainter extends CustomPainter {
  const ViewGlyphPainter(this.surface, this.color);

  final AgentSurface surface;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 20);
    final pen = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.6
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    const r = Radius.circular(2.75);
    if (surface == AgentSurface.chat) {
      final bubble = Path()
        ..moveTo(6, 3.75)
        ..lineTo(14, 3.75)
        ..arcToPoint(const Offset(16.75, 6.5), radius: r)
        ..lineTo(16.75, 11.25)
        ..arcToPoint(const Offset(14, 14), radius: r)
        ..lineTo(10.4, 14)
        ..lineTo(6.5, 16.8)
        ..lineTo(6.5, 14)
        ..lineTo(6, 14)
        ..arcToPoint(const Offset(3.25, 11.25), radius: r)
        ..lineTo(3.25, 6.5)
        ..arcToPoint(const Offset(6, 3.75), radius: r)
        ..close();
      canvas
        ..drawPath(bubble, pen)
        ..drawLine(const Offset(7, 7.6), const Offset(13, 7.6), pen)
        ..drawLine(const Offset(7, 10.2), const Offset(10.5, 10.2), pen);
    } else {
      canvas
        ..drawRRect(
            RRect.fromRectAndRadius(const Rect.fromLTWH(2.75, 3.75, 14.5, 12.5), const Radius.circular(3)),
            pen)
        ..drawPath(
            Path()
              ..moveTo(6.4, 8.1)
              ..lineTo(8.7, 10)
              ..lineTo(6.4, 11.9),
            pen)
        ..drawLine(const Offset(10.9, 12.1), const Offset(13.7, 12.1), pen);
    }
  }

  @override
  bool shouldRepaint(ViewGlyphPainter old) => old.surface != surface || old.color != color;
}
