import 'dart:math';

import 'package:flutter/material.dart';

/// A word that decodes into place when it changes (noise resolving left to right), used for the
/// summon sheet's thinking level. Noise is generated at the target's length so nothing reflows,
/// re-rolls at ~18/s (not per frame), and never scrambles spaces. Reduce-motion renders plain.
class EncryptedText extends StatefulWidget {
  const EncryptedText({
    required this.text,
    this.style,
    this.duration = const Duration(milliseconds: 340),
    super.key,
  });

  final String text;
  final TextStyle? style;

  /// How long the whole word takes to resolve. Per-glyph timing is staggered inside it.
  final Duration duration;

  @override
  State<EncryptedText> createState() => _EncryptedTextState();
}

/// Lowercase and digits only. The labels this renders are lowercase (`auto`, `xhigh`), and
/// noise drawn from symbols in a serif face reads as a ransom note rather than as cipher.
const String _kGlyphs = 'abcdefghijklmnopqrstuvwxyz0123456789';

/// ~18 rolls a second. See the class comment — this number is the whole effect.
const int _kRollMs = 55;

class _EncryptedTextState extends State<EncryptedText> with SingleTickerProviderStateMixin {
  late final AnimationController _decode = AnimationController(
    vsync: this,
    duration: widget.duration,
    value: 1,
  );

  @override
  void didUpdateWidget(EncryptedText old) {
    super.didUpdateWidget(old);
    if (old.text == widget.text) return;
    // Restarted, not queued: dragging through five stops should read as one continuous
    // decode, not as five animations waiting their turn.
    _decode
      ..duration = widget.duration
      ..forward(from: 0);
  }

  @override
  void dispose() {
    _decode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.disableAnimationsOf(context)) return _plain(widget.text);

    return AnimatedBuilder(
      animation: _decode,
      builder: (context, _) => _plain(_frame(_decode.value)),
    );
  }

  /// The semantics carry the real word at every point in the animation, so a screen
  /// reader is never handed the noise.
  Widget _plain(String shown) => Text(
        shown,
        style: widget.style,
        maxLines: 1,
        semanticsLabel: widget.text,
      );

  String _frame(double progress) {
    final target = widget.text;
    if (progress >= 1) return target;

    // Eased so the first glyphs land quickly and the last one is the one you watch.
    final resolved = (Curves.easeOutCubic.transform(progress) * target.length).floor();
    final roll = (progress * widget.duration.inMilliseconds / _kRollMs).floor();

    final out = StringBuffer();
    for (var i = 0; i < target.length; i++) {
      final char = target[i];
      if (i < resolved || char == ' ') {
        out.write(char);
        continue;
      }
      // Seeded per (roll, position): stable within a frame, different on the next roll.
      out.write(_kGlyphs[Random(roll * 977 + i * 31).nextInt(_kGlyphs.length)]);
    }
    return out.toString();
  }
}
