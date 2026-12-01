import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';
import '../terminal_geometry.dart';
import 'terminal_metrics.dart';

/// How this pane **looks**: cell size and how it is fitted to the screen.
///
/// A small card that floats above the box or the dock: `Fit | 1:1` (fixed-width panes
/// only), then `A ●●●○○○ A`, one dot per step of [terminalFontSteps]. No unit: the dots say
/// where on the scale the text is, and the terminal itself shows the result.
class TerminalLook extends StatelessWidget {
  const TerminalLook({
    required this.fit,
    required this.zoom,
    required this.fontSize,
    required this.onZoom,
    required this.onFontSize,
    super.key,
  });

  final TerminalFit fit;
  final TerminalZoom zoom;
  final double fontSize;
  final ValueChanged<TerminalZoom> onZoom;
  final ValueChanged<double> onFontSize;

  int get _at {
    final i = terminalFontSteps.indexOf(fontSize);
    return i < 0 ? terminalFontDefault : i;
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final at = _at;
    final last = terminalFontSteps.length - 1;

    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 8, 8, 0),
      child: Container(
        key: const ValueKey('terminal-look'),
        height: 60,
        padding: const EdgeInsets.symmetric(horizontal: 6),
        decoration: BoxDecoration(
          color: t.raise,
          borderRadius: context.shape.radius(ShapeRole.block),
          border: Border.all(color: t.lineStrong),
          boxShadow: [BoxShadow(color: t.shadow, blurRadius: 32, offset: const Offset(0, 16))],
        ),
        child: Row(
          children: [
            if (fit == TerminalFit.pinned) _zoom(context, t),
            const Spacer(),
            _end(context, t, 'A', 12, semantics: 'Smaller text', enabled: at > 0, onTap: () => _go(at - 1)),
            for (var i = 0; i <= last; i++) _dot(context, t, i, on: i == at),
            _end(context, t, 'A', 19, semantics: 'Larger text', enabled: at < last, onTap: () => _go(at + 1)),
          ],
        ),
      ),
    );
  }

  /// `Fit | 1:1` as one switch on the terminal's own ground. The track is drawn smaller
  /// than the two targets, which keep the full hit height.
  Widget _zoom(BuildContext context, AppTokens t) => Stack(
        alignment: Alignment.center,
        children: [
          Positioned.fill(
            child: Center(
              child: Container(
                height: 40,
                decoration: BoxDecoration(color: t.termBg, borderRadius: context.shape.radius(ShapeRole.key)),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 3),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                _option(context, t, 'Fit', 'Fit to screen', TerminalZoom.fit),
                _option(context, t, '1:1', 'Actual size', TerminalZoom.actual),
              ],
            ),
          ),
        ],
      );

  Widget _option(BuildContext context, AppTokens t, String label, String semantics, TerminalZoom option) {
    final on = zoom == option;
    return Semantics(
      button: true,
      selected: on,
      label: semantics,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: on
            ? null
            : () {
                Tactile.chose();
                onZoom(option);
              },
        child: SizedBox(
          width: kMinHitTarget,
          height: kMinHitTarget,
          child: Center(
            child: AnimatedContainer(
            height: 34,
            duration: const Duration(milliseconds: 180),
            curve: Curves.easeOutQuart,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: on ? t.raise2 : null,
              borderRadius: context.shape.radius(ShapeRole.key),
            ),
            child: Text(label, style: t.mono.copyWith(fontSize: 12, color: on ? t.text : t.muted)),
          ),
          ),
        ),
      ),
    );
  }

  Widget _end(
    BuildContext context,
    AppTokens t,
    String label,
    double size, {
    required String semantics,
    required bool enabled,
    required VoidCallback onTap,
  }) =>
      Semantics(
        button: true,
        enabled: enabled,
        label: semantics,
        excludeSemantics: true,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: enabled ? onTap : null,
          child: SizedBox.square(
            dimension: kMinHitTarget,
            child: Center(
              child: Text(label, style: t.ui.copyWith(fontSize: size, height: 1, color: enabled ? t.dim : t.faint)),
            ),
          ),
        ),
      );

  /// One step of the scale; the current one is larger, lit, with a soft ring.
  Widget _dot(BuildContext context, AppTokens t, int i, {required bool on}) => Semantics(
        button: true,
        selected: on,
        label: 'Text size ${i + 1} of ${terminalFontSteps.length}',
        excludeSemantics: true,
        child: GestureDetector(
          key: ValueKey('look-dot-$i'),
          behavior: HitTestBehavior.opaque,
          onTap: () => _go(i),
          child: SizedBox(
            width: 20,
            height: kMinHitTarget,
            child: Center(
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 200),
                curve: Curves.easeOutQuart,
                width: on ? 8 : 5,
                height: on ? 8 : 5,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: on ? t.text : t.faint,
                  boxShadow: on ? [BoxShadow(color: t.text.withValues(alpha: 0.08), spreadRadius: 4)] : null,
                ),
              ),
            ),
          ),
        ),
      );

  void _go(int i) {
    final next = i.clamp(0, terminalFontSteps.length - 1);
    if (terminalFontSteps[next] == fontSize) return;
    Tactile.chose();
    onFontSize(terminalFontSteps[next]);
  }
}
