import 'package:flutter/material.dart';

import '../../app/theme/theme.dart';

/// Claude runs a prompt that starts with `!` as a shell command, in the agent's folder.
bool isShellDraft(String text) => text.startsWith('!');

/// The prompt box's text. In shell mode the leading `!` is drawn as the prompt mark: magenta,
/// with room after it, and the command in mono. The `!` stays in the text, so Backspace on
/// it leaves the mode and the send is unchanged.
class PromptDraft extends TextEditingController {
  PromptDraft({super.text});

  /// Set by the box: whether this runner has a shell mode at all.
  bool shellMode = false;

  @override
  TextSpan buildTextSpan({required BuildContext context, TextStyle? style, required bool withComposing}) {
    if (!shellMode || !isShellDraft(text)) {
      return super.buildTextSpan(context: context, style: style, withComposing: withComposing);
    }
    return shellSpan(context, text, style ?? const TextStyle());
  }

  /// [text] as the field draws it in shell mode; the box measures with it too.
  static TextSpan shellSpan(BuildContext context, String text, TextStyle field) {
    final m = context.tokens.mono;
    final mono = field.copyWith(fontFamily: m.fontFamily, fontFamilyFallback: m.fontFamilyFallback, fontSize: 14, height: 22 / 14);
    return TextSpan(style: mono, children: [
      TextSpan(
        text: '!',
        style: TextStyle(color: context.terminalPalette[TermRole.magenta], fontWeight: FontWeight.w600, letterSpacing: 8),
      ),
      TextSpan(text: text.substring(1)),
    ]);
  }
}
