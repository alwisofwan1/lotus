import 'package:flutter/material.dart';

import 'runner_marks.g.dart';
import 'svg_path.dart';

/// Which runner drives this agent, as a flat silhouette in the text's colour. Narrowly reopens
/// the `MVP.md` "small text, not a logo" ruling; the word stays beside it, so an unknown runner
/// is not a blank. Colour is the row's (`muted`, or `waiting` amber), so amber keeps one meaning.
class RunnerMarkGlyph extends StatelessWidget {
  const RunnerMarkGlyph({
    required this.agentType,
    required this.color,
    this.size = 13,
    super.key,
  });

  /// `Cell.agentType` as the host sent it. Matched case-insensitively; anything with no
  /// mark falls back rather than drawing nothing.
  final String agentType;

  final Color color;
  final double size;

  /// Parsed once per runner. The paths are compile-time constants, so this is a cache of
  /// work rather than of state, and it cannot go stale.
  static final Map<String, _Drawn> _cache = {};

  static _Drawn? _drawnFor(String agentType) {
    final key = agentType.trim().toLowerCase();
    final mark = kRunnerMarks[key];
    if (mark == null) return null;
    return _cache[key] ??= _Drawn.of(mark);
  }

  @override
  Widget build(BuildContext context) {
    final drawn = _drawnFor(agentType);

    // The runner word is printed beside this on every surface that draws it, so reading
    // the mark aloud as well would say the same thing twice.
    return ExcludeSemantics(
      child: SizedBox(
        width: size,
        height: size,
        child: CustomPaint(
          painter: drawn == null
              ? _FallbackPainter(color: color)
              : _MarkPainter(drawn: drawn, color: color),
        ),
      ),
    );
  }
}

/// A parsed mark with the bounds of the ink it actually puts down. Measured because assets are
/// padded differently (`grok` fills 0.99 of its viewBox, `kimi` 0.66); without it one mark
/// looks smaller than its neighbour. Visible effect today is nil for `claude` and `codex`.
class _Drawn {
  _Drawn(this.paths, this.ink);

  factory _Drawn.of(RunnerMark mark) {
    final paths = mark.paths.map(parseSvgPath).toList(growable: false);
    var ink = paths.first.getBounds();
    for (final path in paths.skip(1)) {
      ink = ink.expandToInclude(path.getBounds());
    }
    return _Drawn(paths, ink);
  }

  final List<Path> paths;

  /// The union of every sub-path's bounds, in viewBox coordinates.
  final Rect ink;
}

class _MarkPainter extends CustomPainter {
  const _MarkPainter({required this.drawn, required this.color});

  final _Drawn drawn;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final ink = drawn.ink;
    // Longest side of the ink fills the slot, so `size` means the mark's visible size
    // rather than the size of whatever padding its exporter left around it.
    final longest = ink.width > ink.height ? ink.width : ink.height;
    if (longest <= 0) return;

    canvas.save();
    canvas.translate(size.width / 2, size.height / 2);
    canvas.scale(size.width / longest);
    canvas.translate(-ink.center.dx, -ink.center.dy);

    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.fill
      ..isAntiAlias = true;
    for (final path in drawn.paths) {
      canvas.drawPath(path, paint);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_MarkPainter old) => old.color != color || old.drawn != drawn;
}

/// A runner this build has no mark for: falls back to the app's own `◆` rather than a blank
/// slot, which would read as a rendering fault. The runner's name is printed beside it.
class _FallbackPainter extends CustomPainter {
  const _FallbackPainter({required this.color});

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final c = Offset(size.width / 2, size.height / 2);
    final r = size.width * 0.30;
    final diamond = Path()
      ..moveTo(c.dx, c.dy - r)
      ..lineTo(c.dx + r, c.dy)
      ..lineTo(c.dx, c.dy + r)
      ..lineTo(c.dx - r, c.dy)
      ..close();
    canvas.drawPath(diamond, Paint()..color = color..isAntiAlias = true);
  }

  @override
  bool shouldRepaint(_FallbackPainter old) => old.color != color;
}
