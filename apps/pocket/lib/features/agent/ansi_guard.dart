/// Drops terminal protocols this emulator mis-parses (`CSI > 4 ; 2 m` underline bug in
/// `xterm.dart` 4.0.0, Kitty graphics shown as Base64) before it sees them. Only a private
/// prefix **and** final `m` are dropped; `CSI ? 1049 h` must survive. Delete with the emulator.
class AnsiGuard {
    /// A sequence split across two socket frames, held until its final byte arrives.
    /// `OutputBuffer` keeps chunks whole but not escape sequences, and a cut sequence would
    /// be reassembled by the emulator into the one this class removes.
  String _pending = '';

  /// Whether a Kitty graphics APC is being discarded until its string terminator.
  ///
  /// This is state rather than a buffered string because an image payload can be many
  /// megabytes. Holding the payload would replace a rendering bug with a memory spike.
  bool _droppingKittyGraphics = false;

  bool _addressesCursor = false;

    /// Whether this pane paints a screen rather than printing lines.
    ///
    /// Not `CSI ? 1049 h`: it is announced once at session start and scrolls out of the
    /// host's 64 KB replay ring. Checks what a screen-painter keeps doing instead — cursor
    /// addressing and region erases. Sticky, since reflowing a screen destroys it.
  bool get paintsScreen => _addressesCursor;

  static const int _escape = 0x1b;
  static const int _bracket = 0x5b; // [
  static const int _underscore = 0x5f; // _
  static const int _capitalG = 0x47; // G

  /// Whether a byte may open a private parameter list: `<`, `=`, `>`, `?`.
  static bool _isPrivatePrefix(int c) => c >= 0x3c && c <= 0x3f;

  /// Parameter bytes of a CSI sequence: digits, `;`, `:`, and the private prefixes.
  static bool _isParameter(int c) => c >= 0x30 && c <= 0x3f;

  /// Intermediate bytes — space through `/`. Rare, but part of the grammar.
  static bool _isIntermediate(int c) => c >= 0x20 && c <= 0x2f;

  /// Final byte of a CSI sequence: `@` through `~`.
  static bool _isFinal(int c) => c >= 0x40 && c <= 0x7e;

  /// Passes [chunk] through, minus the sequences above.
  ///
  /// Returns everything that is safe to render now; an unterminated sequence at the end
  /// is withheld and prepended to the next call.
  String pass(String chunk) {
    final input = _pending.isEmpty ? chunk : _pending + chunk;
    _pending = '';

    final out = StringBuffer();
    var i = 0;

    while (i < input.length) {
      if (_droppingKittyGraphics) {
        final end = input.indexOf('\x1b\\', i);
        if (end < 0) {
          // ST itself may straddle socket frames. Retain only its possible ESC prefix,
          // never the image body.
          if (input.codeUnitAt(input.length - 1) == _escape) {
            _pending = input.substring(input.length - 1);
          }
          return out.toString();
        }
        _droppingKittyGraphics = false;
        i = end + 2;
        continue;
      }

      final c = input.codeUnitAt(i);

      // Kitty graphics is an APC introduced by `ESC _ G` and closed by ST (`ESC \\`).
      // xterm.dart has no graphics implementation, so passing the command through makes
      // its Base64-encoded PNG body visible as terminal text.
      if (c == _escape &&
          i + 1 < input.length &&
          input.codeUnitAt(i + 1) == _underscore) {
        if (i + 2 >= input.length) {
          _pending = input.substring(i);
          return out.toString();
        }
        if (input.codeUnitAt(i + 2) == _capitalG) {
          _droppingKittyGraphics = true;
          i += 3;
          continue;
        }
      }

      // Anything that is not the start of a CSI sequence is copied verbatim. That is
      // the overwhelming majority of the stream, and it never gets inspected twice.
      if (c != _escape || i + 1 >= input.length || input.codeUnitAt(i + 1) != _bracket) {
        // An `ESC` as the very last character could still begin one.
        if (c == _escape && i + 1 >= input.length) {
          _pending = input.substring(i);
          return out.toString();
        }
        out.writeCharCode(c);
        i++;
        continue;
      }

      final start = i;
      var j = i + 2;
      final private = j < input.length && _isPrivatePrefix(input.codeUnitAt(j));

      while (j < input.length && _isParameter(input.codeUnitAt(j))) {
        j++;
      }
      while (j < input.length && _isIntermediate(input.codeUnitAt(j))) {
        j++;
      }

      // Ran out before the final byte: hold the fragment rather than guess at it.
      if (j >= input.length || !_isFinal(input.codeUnitAt(j))) {
        _pending = input.substring(start);
        return out.toString();
      }

      final finalByte = input.codeUnitAt(j);
      final isSgr = finalByte == 0x6d; // m
      if (!private) _noteScreenPainting(finalByte);
      if (!(private && isSgr)) out.write(input.substring(start, j + 1));
      i = j + 1;
    }

    return out.toString();
  }

    /// The final bytes that mean "put the cursor somewhere" or "erase this to redraw it".
    /// Not `\r`/`\n` (every command emits them) nor private `?` forms (mouse and paste
    /// toggles say nothing about output shape).
  static const Set<int> _screenPainting = {
    0x48, 0x66, // H f
    0x41, 0x42, 0x43, 0x44, // A B C D
    0x4a, 0x4b, // J K
    0x64, 0x47, // d G
  };

  void _noteScreenPainting(int finalByte) {
    if (_screenPainting.contains(finalByte)) _addressesCursor = true;
  }
}
