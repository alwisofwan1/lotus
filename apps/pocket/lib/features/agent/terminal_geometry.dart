import 'package:xterm/xterm.dart';

/// How close to look at a pinned screen. **Not** whether to reflow it.
///
/// Reflowing a coordinate-addressed screen produces overlapping nonsense, so that choice
/// is not offered; only the zoom question remains.
enum TerminalZoom {
  /// The host's whole width, scaled to the screen. Where every visit starts.
  fit,

  /// One cell per cell. Readable, and panned.
  actual,
}

/// How the emulator is drawn on a screen far narrower than the host's.
enum TerminalFit {
    /// Reflowed to the phone's width, scrolled vertically like any other text.
    ///
    /// Right for line-based output (`git log`, test runs, build output), which is most of
    /// what a pane emits.
  flow,

  /// Drawn at the host's own width and panned.
  ///
  /// The only correct choice for a TUI on the alternate screen: it addresses the cursor
  /// by coordinate, so re-wrapping it produces overlapping nonsense (`issues/03`).
  pinned,
}

/// Where the cursor sits **inside the rows the surface actually draws**.
///
/// `absoluteCursorY` runs to thousands on the main screen, past what `TerminalView` draws
/// (the bottom of the buffer), and the pane went blank. The window is the top [rows] of a
/// [screen]-row emulator; [screen] defaults to [rows].
int cursorRowInWindow({
  required int absoluteCursorY,
  required int totalLines,
  required int rows,
  int? screen,
}) {
  if (rows <= 0) return 0;
  final depth = screen ?? rows;
  final firstDrawn = totalLines > depth ? totalLines - depth : 0;
  return (absoluteCursorY - firstDrawn).clamp(0, rows - 1);
}

/// The size a pane is actually using, measured from what it drew.
///
/// The client cannot ask: `cols`/`rows` appear nowhere on the `/m/*` surface. The widest
/// line the emulator laid out *is* the width the host is using.
class TerminalGeometry {
  const TerminalGeometry({required this.columns, required this.rows});

  final int columns;
  final int rows;

  /// What a pinned emulator is built at, before anything is known.
  ///
  /// Generous on purpose — see [TerminalGeometry.of]. Wide enough to contain any
  /// plausible host so the measurement is real, deep enough that a full-screen TUI is
  /// not clipped at the bottom.
  static const int roomyColumns = 160;
  static const int roomyRows = 48;

  /// Wide enough that a pane which has drawn almost nothing still has room to grow into
  /// its first real line, rather than being re-pinned on every frame.
  static const int minColumns = 40;

  /// A ceiling, not an expectation. Past this the pan is unusable anyway, and a runaway
  /// line should not stretch the surface to the horizon.
  static const int maxColumns = 200;

  static const int minRows = 10;

        /// Measures the widest and lowest cell the pane has actually drawn, over the window the
        /// surface draws rather than the whole buffer.
        ///
        /// Only truthful while the emulator is wider than the host: cells past its width are
        /// never stored, so it would report back the number it was given.
  factory TerminalGeometry.of(Terminal terminal) {
    final buffer = terminal.buffer;
    final total = buffer.lines.length;
    final drawn = terminal.viewHeight;
    final first = total > drawn ? total - drawn : 0;

    var widest = 0;
    var lowest = 0;

    for (var y = first; y < total; y++) {
      final used = buffer.lines[y].getTrimmedLength();
      if (used == 0) continue;
      if (used > widest) widest = used;
      lowest = y - first + 1;
    }

    return TerminalGeometry(
      columns: widest.clamp(minColumns, maxColumns),
      rows: lowest.clamp(minRows, drawn),
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is TerminalGeometry && other.columns == columns && other.rows == rows;

  @override
  int get hashCode => Object.hash(columns, rows);

  @override
  String toString() => '$columns×$rows';
}
