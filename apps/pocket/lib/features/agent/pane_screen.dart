import 'package:xterm/xterm.dart';

/// What the phone reads off a Claude pane's screen (#343). Claude draws its input as
/// `❯ text` between two `─` rules; the placeholder there is faint (SGR 2), typed text is not.
class PaneScreen {
  PaneScreen(this.terminal);

  final Terminal terminal;

  /// How far back an echo is looked for: the screen and a little scrollback.
  static const int echoReach = 200;

  /// The row of the input box, or null when the screen has none.
  int? get inputRow {
    final buffer = terminal.buffer;
    final top = buffer.scrollBack;
    for (var y = buffer.height - 2; y > top; y--) {
      if (_isRule(buffer.lines[y - 1]) && _isRule(buffer.lines[y + 1]) && _promptAt(buffer.lines[y]) != null) {
        return y;
      }
    }
    return null;
  }

  /// Text typed in the pane but not sent; null when the row is empty or not found.
  String? get typed {
    final y = inputRow;
    if (y == null) return null;
    final line = terminal.buffer.lines[y];
    final out = StringBuffer();
    for (var x = _promptAt(line)! + 1; x < line.length; x++) {
      final cp = line.getCodePoint(x);
      if (cp == 0) {
        if (x > 0 && line.getWidth(x - 1) == 2) continue;
        out.write(' ');
      } else if (line.getAttributes(x) & CellAttr.faint == 0) {
        out.writeCharCode(cp);
      }
    }
    final s = out.toString().trim();
    return s.isEmpty ? null : s;
  }

  /// How many messages Claude holds for its next turn: the shaded `❯` rows right above
  /// its `Queued ·` line.
  int get queued {
    final buffer = terminal.buffer;
    var y = buffer.height - 1;
    while (y >= buffer.scrollBack && !buffer.lines[y].getText().contains('Queued ·')) {
      y--;
    }
    var n = 0;
    for (y--; y >= buffer.scrollBack; y--) {
      final line = buffer.lines[y];
      final start = _firstInk(line);
      if (start == null) continue;
      if (line.getBackground(start) & CellColor.typeMask == CellColor.normal) break;
      if (line.getCodePoint(start) == 0x276F) n++;
    }
    return n;
  }

  /// How often the start of [text] shows outside the input row: a count, so a send can
  /// tell its own echo from an older line with the same words.
  int echoes(String text) {
    final key = echoKey(text);
    if (key.isEmpty) return 0;
    final skip = inputRow;
    var n = 0;
    final buffer = terminal.buffer;
    final from = (buffer.height - echoReach).clamp(0, buffer.height);
    for (var y = from; y < buffer.height; y++) {
      if (y == skip) continue;
      if (_squash(buffer.lines[y].getText()).contains(key)) n++;
    }
    return n;
  }

  /// The first words of a send, as the pane will wrap and space them.
  static String echoKey(String text) {
    final first = _squash(text.split('\n').first);
    return first.length > 20 ? first.substring(0, 20) : first;
  }

  static String _squash(String s) => s.trim().replaceAll(RegExp(r'\s+'), ' ');

  static int? _firstInk(BufferLine line) {
    for (var x = 0; x < line.length; x++) {
      final cp = line.getCodePoint(x);
      if (cp != 0 && cp != 0x20) return x;
    }
    return null;
  }

  static int? _promptAt(BufferLine line) {
    for (var x = 0; x < line.length; x++) {
      final cp = line.getCodePoint(x);
      if (cp == 0 || cp == 0x20) continue;
      return cp == 0x276F ? x : null;
    }
    return null;
  }

  static bool _isRule(BufferLine line) {
    var rules = 0;
    for (var x = 0; x < line.length; x++) {
      final cp = line.getCodePoint(x);
      if (cp == 0x2500) {
        rules++;
      } else if (cp != 0 && cp != 0x20) {
        return false;
      }
    }
    return rules >= 8;
  }
}
