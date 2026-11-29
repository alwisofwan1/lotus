import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:gpt_markdown/gpt_markdown.dart';

import '../../../app/theme/theme.dart';
import '../link_target.dart';
import 'prose_links.dart';
import 'prose_table.dart';

/// What the agent said, rendered as the markdown it actually is.
///
/// Every builder here takes something away from a general markdown renderer's palette:
/// only two colours are allowed, so structure is carried by typeface and weight.
class AgentProse extends StatelessWidget {
  const AgentProse({required this.text, this.onLink, super.key});

  final String text;

  /// Opens a link the agent wrote — a bare address, a path, or a markdown `[a](b)`, all
  /// three arriving here classified. Null leaves every link as plain underlined text,
  /// which is what this screen did for its whole life until 2026-09-17.
  final void Function(BuildContext context, LinkTarget target)? onLink;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return GptMarkdownTheme(
      gptThemeData: _theme(t),
      child: _markdown(context, t),
    );
  }

    /// Headings, rules and link colours, pulled back into this app's two-colour palette.
    ///
    /// The package takes headings from Material's sans `textTheme`, a voice the design does
    /// not have (serif is said, mono is done). Sizes step down: this is a phone.
  static GptMarkdownThemeData _theme(AppTokens t) {
    TextStyle heading(double size) => t.serif.copyWith(
          fontSize: size,
          height: 1.3,
          fontWeight: FontWeight.w600,
          color: t.text,
        );

    return GptMarkdownThemeData(
      brightness: Brightness.dark,
      h1: heading(19),
      h2: heading(17),
      h3: heading(15.5),
      h4: heading(14.5),
      h5: heading(14.5),
      h6: heading(14.5),
      // The rule the package draws under an `h1`, and the one a `---` produces: this
      // app's hairline, whose job is to separate rows without fencing them in.
      hrLineColor: t.line,
      hrLineThickness: 1,
      hrLinePadding: const EdgeInsets.symmetric(vertical: 8),
      // Blue and red are the package's defaults and neither is available here — red is
      // reserved for a cell in the error state. `linkBuilder` already draws the link,
      // so these only matter if that builder is ever removed; they are set so the
      // fallback is quiet rather than loud.
      linkColor: t.dim,
      linkHoverColor: t.dim,
      highlightColor: t.raise,
    );
  }

    /// The package's inline set, minus `SourceTag`, which reads the agent's own words as markup.
    ///
    /// `SourceTag` matches `[2]` anywhere (`pilih opsi [2]` became a chip, brackets and digit
    /// pulled out of the text). [GptMarkdownConfig.inlineComponents] replaces the default
    /// list, so the rest is restated here; a test pins it against package upgrades.
  List<MarkdownComponent> get _inline => [
        ATagMd(),
        ImageMd(),
        TableMd(),
        StrikeMd(),
        BoldMd(),
        ItalicMd(),
        UnderLineMd(),
        LatexMath(),
        LatexMathMultiLine(),
        HighlightedText(),
        // Last, so every construct with a syntax of its own claims its text first: a URL
        // inside backticks stays code, and `[label](url)` stays one link rather than a
        // label beside a second one.
        if (onLink case final open?) AutoLinkMd(onTap: open),
      ];

  /// The list above, for the test that pins it against the package's own.
  @visibleForTesting
  List<MarkdownComponent> get debugInlineComponents => _inline;

  Widget _markdown(BuildContext context, AppTokens t) => GptMarkdown(
      text,
      inlineComponents: _inline,
      tableBuilder: (context, rows, style, config) => ProseTable(rows: rows, config: config),
      // Serif is the signal that this is the agent talking rather than the app
      // reporting — the distinction `MVP.md` bought a whole typeface for.
      style: t.serif.copyWith(fontSize: 16, height: 1.5, color: t.text),
      // Links keep the prose colour instead of the framework's blue.
      followLinkColor: true,
      // A markdown link goes through the same door a bare one does, so an operator
      // cannot tell from the outcome which syntax the agent happened to use. What each
      // target offers is decided by `LinkTarget`, not by this call site: the old
      // blanket "nothing opens" was right about a loopback port and wrong about the doc
      // page beside it.
      onLinkTap: (url, _) {
        final open = onLink;
        if (open == null) return;
        open(context, LinkTarget.of(url));
      },
      linkBuilder: (context, span, url, style) => Text.rich(
        span,
        style: style.copyWith(
          color: t.dim,
          decoration: TextDecoration.underline,
          decorationColor: t.line,
        ),
      ),
      highlightBuilder: (context, inline, style) => _InlineCode(text: inline),
      codeBuilder: (context, name, code, closed) => _CodeBlock(code: code, language: name),
      );
}

/// `` `paneId` `` inside a sentence.
///
/// Mono at a slightly smaller size so it sits on the serif baseline without looking
/// like a different paragraph. No background fill — filled shapes are reserved for the
/// two things this app lets you press.
class _InlineCode extends StatelessWidget {
  const _InlineCode({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Text(
      text,
      style: t.mono.copyWith(fontSize: 12.5, height: 1.4, color: t.dim),
    );
  }
}

/// A fenced block.
///
/// Scrolls horizontally rather than wrapping: re-flowing code or a diff to a phone width
/// turns it into overlapping nonsense.
class _CodeBlock extends StatelessWidget {
  const _CodeBlock({required this.code, required this.language});

  final String code;

  /// The fence's info string (`bash`, `dart`), empty when it carried none.
  final String language;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Container(
      margin: const EdgeInsets.symmetric(vertical: 10),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        // One step off the app floor, the relationship `raise` already encodes — not a
        // second background colour, and not a border, which would fence it in.
        color: Color.alphaBlend(t.raise, t.bg),
        borderRadius: context.shape.radius(ShapeRole.chip),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Row(
              children: [
                Text(
                  language,
                  style: t.mono.copyWith(fontSize: 11, letterSpacing: 0.98, color: t.muted),
                ),
                const Spacer(),
                // The one thing a code block on a phone is for. It already scrolls
                // sideways rather than wrapping (`issues/03`), which makes reading a long
                // command possible and re-typing it at the desk the only way to use it.
                Semantics(
                  button: true,
                  label: 'Copy code',
                  child: GestureDetector(
                    onTap: () => Clipboard.setData(ClipboardData(text: code.trimRight())),
                    behavior: HitTestBehavior.opaque,
                    child: Padding(
                      padding: const EdgeInsets.only(left: 12, top: 2, bottom: 2),
                      child: Text(
                        'COPY',
                        style: t.mono.copyWith(
                          fontSize: 11,
                          letterSpacing: 0.14 * 11,
                          color: t.muted,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Text(
              code.trimRight(),
              softWrap: false,
              style: t.mono.copyWith(fontSize: 11.5, height: 1.5, color: t.dim),
            ),
          ),
        ],
      ),
    );
  }
}
