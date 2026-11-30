/// Mouse-wheel reports, as xterm.dart sends them when a finger drags a full-screen TUI.
///
/// xterm 4.0.0 encodes wheel up/down as button 68/69 (`64 + 4`, `button.dart`), which is
/// wheel **plus Shift** — Claude and Codex read it as a sideways or ignored scroll
/// (measured 2026-11-30: every drag arrived as `ESC[<68;…M`). The real codes are 64/65.
library;

final _sgr = RegExp(r'\x1b\[<(\d+);(\d+);(\d+)([Mm])');
final _x10 = RegExp(r'\x1b\[M([\s\S])([\s\S])([\s\S])');

bool _isWheel(int button) => button & 64 != 0 && button & 3 < 2;

/// [data] with xterm.dart's wheel codes put right; anything else passes unchanged.
String fixWheel(String data) {
  if (!data.contains('\x1b[')) return data;
  return data
      .replaceAllMapped(_sgr, (m) {
        final b = int.parse(m[1]!);
        final fixed = b == 68 || b == 69 ? b - 4 : b;
        return '\x1b[<$fixed;${m[2]};${m[3]}${m[4]}';
      })
      .replaceAllMapped(_x10, (m) {
        final b = m[1]!.codeUnitAt(0) - 32;
        final fixed = b == 68 || b == 69 ? b - 4 : b;
        return '\x1b[M${String.fromCharCode(fixed + 32)}${m[2]}${m[3]}';
      });
}

/// Whether [data] is nothing but wheel reports — a scroll, not typing.
bool isWheelOnly(String data) {
  if (data.isEmpty) return false;
  var rest = data;
  for (final re in [_sgr, _x10]) {
    rest = rest.replaceAllMapped(re, (m) {
      final b = re == _sgr ? int.parse(m[1]!) : m[1]!.codeUnitAt(0) - 32;
      return _isWheel(b) ? '' : m[0]!;
    });
  }
  return rest.isEmpty;
}
