import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import '../../shared/tactile.dart';
import '../link_target.dart';
import 'prose_model.dart';
import 'prose_theme.dart';

typedef LinkOpener = void Function(BuildContext context, LinkTarget target);

/// A run of inlines as one selectable [Text.rich]. Links are tappable spans, not widgets,
/// so a drag selection crosses them like any other word.
class ProseText extends StatefulWidget {
  const ProseText(this.inlines, {required this.style, this.onLink, this.textAlign = TextAlign.start, super.key});

  final List<ProseInline> inlines;
  final TextStyle style;
  final LinkOpener? onLink;
  final TextAlign textAlign;

  @override
  State<ProseText> createState() => _ProseTextState();
}

class _ProseTextState extends State<ProseText> {
  final List<TapGestureRecognizer> _taps = [];

  @override
  void dispose() {
    _release();
    super.dispose();
  }

  void _release() {
    for (final tap in _taps) {
      tap.dispose();
    }
    _taps.clear();
  }

  @override
  Widget build(BuildContext context) {
    _release();
    final theme = ProseTheme.of(context);
    return Text.rich(TextSpan(style: widget.style, children: _spans(widget.inlines, theme)), textAlign: widget.textAlign);
  }

  List<InlineSpan> _spans(List<ProseInline> inlines, ProseTheme theme, [TapGestureRecognizer? tap]) => [
        for (final inline in inlines) _span(inline, theme, tap),
      ];

  InlineSpan _span(ProseInline inline, ProseTheme theme, TapGestureRecognizer? tap) => switch (inline) {
        TextRun(:final text) => TextSpan(text: text, recognizer: tap),
        BreakRun() => const TextSpan(text: '\n'),
        CodeRun(:final code) => TextSpan(
            text: ' $code ',
            recognizer: tap,
            style: theme.inlineCode.copyWith(
              fontSize: (widget.style.fontSize ?? 15) * 0.84,
              backgroundColor: theme.chipFill,
            ),
          ),
        StyledRun(:final emphasis, :final children) =>
          TextSpan(style: _emphasis(emphasis, theme), children: _spans(children, theme, tap)),
        LinkRun(:final url, :final children) => TextSpan(
            style: TextStyle(
              color: theme.link,
              decoration: TextDecoration.underline,
              decorationColor: theme.linkRule,
            ),
            children: _spans(children, theme, _linkTap(url)),
          ),
      };

  TextStyle _emphasis(Emphasis emphasis, ProseTheme theme) => switch (emphasis) {
        Emphasis.strong => TextStyle(fontWeight: FontWeight.w600, color: theme.tokens.text),
        Emphasis.italic => TextStyle(fontStyle: FontStyle.italic, color: theme.tokens.dim),
        Emphasis.strike => TextStyle(decoration: TextDecoration.lineThrough, color: theme.tokens.muted),
      };

  TapGestureRecognizer? _linkTap(String url) {
    final open = widget.onLink;
    if (open == null) return null;
    final tap = TapGestureRecognizer()..onTap = () {
        Tactile.chose();
        open(context, LinkTarget.of(url));
      };
    _taps.add(tap);
    return tap;
  }
}
