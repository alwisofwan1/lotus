import 'package:flutter/material.dart';

import '../prose/prose_cache.dart';
import '../prose/prose_inline.dart';
import '../prose/prose_view.dart';

/// What the agent said, drawn as the markdown it is.
///
/// Parsing goes through [ProseCache], so a row that scrolls back into view, or a reply
/// that grows by a few words, does not parse its text from the start again.
class AgentProse extends StatelessWidget {
  const AgentProse({required this.text, this.onLink, this.streaming = false, super.key});

  final String text;

  /// Opens a link the agent wrote: a bare address, a path, or a markdown `[a](b)`, all
  /// three arriving classified. Null leaves every link as plain underlined text.
  final LinkOpener? onLink;

  /// True while the reply still grows: only the unsettled tail is parsed again.
  final bool streaming;

  @override
  Widget build(BuildContext context) =>
      ProseView(ProseCache.shared.blocks(text, streaming: streaming), onLink: onLink);
}
