import 'package:flutter/services.dart';

/// How tall the field may get (eight lines) before it scrolls instead of growing. Past it the
/// composer offers the whole screen (`DraftEditor`); eight is about what fits above the
/// keyboard on a 390×844 phone without writing the reply blind.
const int kComposerMaxLines = 8;

/// What the phone's keyboard does in the composer: the return key writes a line (a phone has
/// no Shift+Enter), and only the send button commits. [TextInputAction.send] drew a ➤ where
/// ⏎ goes, so no key produced a newline.
class ComposerKeys {
  const ComposerKeys._({
    required this.maxLines,
    required this.keyboardType,
    required this.action,
  });

  /// A message: grows, and the return key writes a line.
  static const chat = ComposerKeys._(
    maxLines: kComposerMaxLines,
    keyboardType: TextInputType.multiline,
    action: TextInputAction.newline,
  );

  final int maxLines;
  final TextInputType keyboardType;
  final TextInputAction action;
}
