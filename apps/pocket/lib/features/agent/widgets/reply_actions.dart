import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';

/// Copy and Quote under a reply: two small line icons in the ornament ink, no words.
/// Copy is seen to work: the icon turns into a check with `Copied` for a moment.
class ReplyActions extends StatefulWidget {
  const ReplyActions({required this.text, this.onQuote, super.key});

  final String text;

  /// Puts the reply above the composer. Null hides the icon, never draws it inert.
  final void Function(String text)? onQuote;

  @override
  State<ReplyActions> createState() => _ReplyActionsState();
}

class _ReplyActionsState extends State<ReplyActions> {
  bool _copied = false;
  Timer? _reset;

  @override
  void dispose() {
    _reset?.cancel();
    super.dispose();
  }

  void _copy() {
    Tactile.sent();
    unawaited(Clipboard.setData(ClipboardData(text: widget.text.trimRight())));
    setState(() => _copied = true);
    _reset?.cancel();
    _reset = Timer(const Duration(milliseconds: 1400), () {
      if (mounted) setState(() => _copied = false);
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final quote = widget.onQuote;
    // Pulled left by the icon's own inset, so the glyph lines up with the words above it.
    return Transform.translate(
      offset: const Offset(-13, 0),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          _IconAction(
            label: _copied ? 'Copied' : 'Copy reply',
            icon: _copied ? _Glyph.check : _Glyph.copy,
            color: _copied ? t.live : t.faint,
            onTap: _copy,
          ),
          if (_copied)
            Transform.translate(
              offset: const Offset(-8, 0),
              child: ExcludeSemantics(child: Text('Copied', style: t.ui.copyWith(fontSize: 12, color: t.live))),
            )
          else if (quote != null)
            _IconAction(
              label: 'Quote reply',
              icon: _Glyph.quote,
              color: t.faint,
              onTap: () {
                Tactile.chose();
                quote(widget.text.trimRight());
              },
            ),
        ],
      ),
    );
  }
}

enum _Glyph { copy, quote, check }

class _IconAction extends StatelessWidget {
  const _IconAction({required this.label, required this.icon, required this.color, required this.onTap});

  final String label;
  final _Glyph icon;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        label: label,
        child: InkResponse(
          onTap: onTap,
          radius: 18,
          highlightColor: Colors.transparent,
          splashColor: context.tokens.line,
          child: SizedBox(
            width: kMinHitTarget,
            height: 36,
            child: Center(
              child: CustomPaint(
                key: ValueKey('reply-${icon.name}'),
                size: const Size.square(15),
                painter: _GlyphPainter(icon, color),
              ),
            ),
          ),
        ),
      );
}

/// The three glyphs on a 16-unit grid with a 1.5 stroke, drawn rather than taken from an
/// icon font: this screen has no icon set.
class _GlyphPainter extends CustomPainter {
  const _GlyphPainter(this.icon, this.color);

  final _Glyph icon;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 16);
    final pen = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    switch (icon) {
      case _Glyph.copy:
        canvas
          ..drawRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(5.25, 5.25, 8.5, 8.5), const Radius.circular(2)), pen)
          ..drawPath(
              Path()
                ..moveTo(10.75, 5.25)
                ..lineTo(10.75, 3.75)
                ..arcToPoint(const Offset(9.25, 2.25), radius: const Radius.circular(1.5), clockwise: false)
                ..lineTo(4.25, 2.25)
                ..arcToPoint(const Offset(2.75, 3.75), radius: const Radius.circular(1.5), clockwise: false)
                ..lineTo(2.75, 8.75)
                ..arcToPoint(const Offset(4.25, 10.25), radius: const Radius.circular(1.5), clockwise: false)
                ..lineTo(5.25, 10.25),
              pen);
      case _Glyph.quote:
        canvas.drawPath(
            Path()
              ..moveTo(6.5, 4)
              ..lineTo(3, 7.5)
              ..lineTo(6.5, 11)
              ..moveTo(3, 7.5)
              ..lineTo(10, 7.5)
              ..arcToPoint(const Offset(13, 10.5), radius: const Radius.circular(3))
              ..lineTo(13, 12),
            pen);
      case _Glyph.check:
        canvas.drawPath(
            Path()
              ..moveTo(3.5, 8.5)
              ..lineTo(6.5, 11.5)
              ..lineTo(12.5, 4.5),
            pen);
    }
  }

  @override
  bool shouldRepaint(_GlyphPainter old) => old.icon != icon || old.color != color;
}
