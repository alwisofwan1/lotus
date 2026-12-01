/// One half of a `!` run, as Claude writes it into its log: the command as one "user"
/// message (`<bash-input>`), its output as the next (`<bash-stdout>…<bash-stderr>`).
sealed class ShellPiece {
  const ShellPiece();

  /// The piece [text] holds, or null for an ordinary prompt.
  static ShellPiece? of(String text) {
    final s = text.trim();
    if (_input.firstMatch(s) case final m? when m.end == s.length) {
      return ShellCommand(_unescape(m.group(1)!).trim());
    }
    if (!s.startsWith('<bash-stdout>') && !s.startsWith('<bash-stderr>')) return null;
    final out = _stdout.firstMatch(s)?.group(1);
    final err = _stderr.firstMatch(s)?.group(1);
    if (out == null && err == null) return null;
    return ShellOutput(stdout: _clean(out), stderr: _clean(err));
  }

  static final _input = RegExp(r'^<bash-input>([\s\S]*)</bash-input>');
  static final _stdout = RegExp(r'<bash-stdout>([\s\S]*?)</bash-stdout>');
  static final _stderr = RegExp(r'<bash-stderr>([\s\S]*?)</bash-stderr>');

  static String _clean(String? raw) => raw == null ? '' : _unescape(raw).replaceAll(RegExp(r'\s+$'), '');

  /// Claude escapes the output as HTML; `&amp;` last, so `&amp;lt;` stays `&lt;`.
  static String _unescape(String s) => s
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
      .replaceAll('&amp;', '&');
}

class ShellCommand extends ShellPiece {
  const ShellCommand(this.command);
  final String command;
}

class ShellOutput extends ShellPiece {
  const ShellOutput({required this.stdout, required this.stderr});
  final String stdout;
  final String stderr;

  bool get isEmpty => stdout.trim().isEmpty && stderr.trim().isEmpty;
}
