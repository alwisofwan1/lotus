import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';
import '../terminal_geometry.dart';
import 'bar_button.dart';
import 'terminal_metrics.dart';

/// How this pane **looks**: cell size and how it is fitted to the screen.
///
/// The full control set did not fit in 360dp (it overflowed by 16px with keys off), so
/// `FIT`, `1:1`, `A−` and `A+` live here: they are display settings, not actions. Inline
/// like `FindBar`, so there is a single source of truth for the font size.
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

  bool get _canShrink => fontSize > terminalFontSteps.first;
  bool get _canGrow => fontSize < terminalFontSteps.last;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Container(
      decoration: BoxDecoration(
        color: t.raise,
        border: Border(top: BorderSide(color: t.line)),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      child: Row(
        children: [
          // Tidak ada yang bisa dipilih selama pane-nya dibungkus ke layar: permukaannya
          // **adalah** layar itu, jadi tidak ada cara kedua untuk melihatnya. Aturan yang
          // sama seperti sebelum pindah ke sini.
          if (fit == TerminalFit.pinned) ...[
            _zoomOption(t, 'FIT', TerminalZoom.fit),
            _zoomOption(t, '1:1', TerminalZoom.actual),
            const SizedBox(width: 12),
          ],
          const Spacer(),
          BarButton(
            label: 'A−',
            semantics: 'Smaller text',
            enabled: _canShrink,
            onTap: () => _step(-1),
          ),
          // Angkanya disebut, bukan disimpan sendiri. Di bar dulu ia tidak pernah muat;
          // di sini ada ruang, dan sebuah kontrol yang mengubah ukuran tanpa mengatakan
          // ukurannya memaksa operator menghitung dengan mata.
          SizedBox(
            width: 44,
            child: Text(
              '${fontSize.toStringAsFixed(0)}px',
              textAlign: TextAlign.center,
              style: t.mono.copyWith(fontSize: 11, color: t.dim),
            ),
          ),
          BarButton(
            label: 'A+',
            semantics: 'Larger text',
            enabled: _canGrow,
            onTap: () => _step(1),
          ),
        ],
      ),
    );
  }

  Widget _zoomOption(AppTokens t, String label, TerminalZoom option) =>
      BarButton(
        label: label,
        semantics: label == 'FIT' ? 'Fit to screen' : 'Actual size',
        enabled: zoom != option,
        on: zoom == option,
        onTap: () {
          Tactile.chose();
          onZoom(option);
        },
      );

  /// Satu langkah pada tangga ukuran, dan berhenti di ujungnya tanpa menghilang.
  void _step(int by) {
    final from = terminalFontSteps.indexOf(fontSize);
    final next = (from + by).clamp(0, terminalFontSteps.length - 1);
    if (next == from) return;
    Tactile.chose();
    onFontSize(terminalFontSteps[next]);
  }
}
