import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';
import 'code_highlight.dart';
import 'prose_theme.dart';

/// Lines a block shows before it folds behind "Show all".
const int codeFoldLines = 14;

/// A fenced block: a quiet header with the language and Copy, coloured code that scrolls
/// sideways (re-flowed code is unreadable), and a fold for long blocks.
class CodeBlockView extends StatefulWidget {
  const CodeBlockView({required this.code, required this.language, super.key});

  final String code;
  final String language;

  @override
  State<CodeBlockView> createState() => _CodeBlockViewState();
}

class _CodeBlockViewState extends State<CodeBlockView> {
  bool _open = false;
  bool _copied = false;
  Timer? _copiedReset;

  TextSpan? _span;
  (String, String, Object)? _spanKey;

  @override
  void dispose() {
    _copiedReset?.cancel();
    super.dispose();
  }

  int get _lines => '\n'.allMatches(widget.code).length + 1;

  /// Highlighting is the expensive step; it runs again only when the code or theme changes.
  TextSpan _coloured(ProseTheme theme) {
    final key = (widget.code, widget.language, theme);
    if (_spanKey != key) {
      _spanKey = key;
      _span = highlightCode(widget.code, widget.language, theme.code, theme.syntax) ??
          TextSpan(text: widget.code, style: theme.code);
    }
    return _span!;
  }

  void _copy() {
    Tactile.chose();
    unawaited(Clipboard.setData(ClipboardData(text: widget.code)));
    setState(() => _copied = true);
    _copiedReset?.cancel();
    _copiedReset = Timer(const Duration(milliseconds: 1400), () {
      if (mounted) setState(() => _copied = false);
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = ProseTheme.of(context);
    final folds = _lines > codeFoldLines && !_open;
    final lineHeight = (theme.code.fontSize ?? 12) * (theme.code.height ?? 1.65);

    Widget code = SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
      child: Text.rich(_coloured(theme), softWrap: false),
    );
    if (folds) {
      code = ShaderMask(
        blendMode: BlendMode.dstIn,
        shaderCallback: (rect) => LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [theme.tokens.text, theme.tokens.text, theme.tokens.text.withValues(alpha: 0)],
          stops: const [0, 0.6, 1],
        ).createShader(rect),
        child: SizedBox(height: lineHeight * (codeFoldLines - 4) + 22, child: ClipRect(child: code)),
      );
    }

    return Container(
      decoration: BoxDecoration(
        color: theme.codeFill,
        borderRadius: context.shape.radius(ShapeRole.block),
        border: Border.all(color: theme.rule, width: 0.5),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _Header(language: widget.language, copied: _copied, onCopy: _copy, theme: theme),
          if (!folds) code,
          if (folds)
            Stack(
              alignment: Alignment.bottomCenter,
              children: [
                code,
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _ShowAll(lines: _lines, theme: theme, onTap: () => setState(() => _open = true)),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.language, required this.copied, required this.onCopy, required this.theme});

  final String language;
  final bool copied;
  final VoidCallback onCopy;
  final ProseTheme theme;

  @override
  Widget build(BuildContext context) => Container(
        height: 32,
        padding: const EdgeInsets.only(left: 12),
        decoration: BoxDecoration(border: Border(bottom: BorderSide(color: theme.rule, width: 0.5))),
        child: Row(
          children: [
            Expanded(child: Text(language.isEmpty ? 'text' : language, style: theme.codeLabel)),
            Semantics(
              button: true,
              label: 'Copy code',
              child: GestureDetector(
                onTap: onCopy,
                behavior: HitTestBehavior.opaque,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  child: Text(
                    copied ? 'Copied' : 'Copy',
                    style: theme.codeLabel.copyWith(color: copied ? theme.tokens.live : theme.tokens.muted),
                  ),
                ),
              ),
            ),
          ],
        ),
      );
}

class _ShowAll extends StatelessWidget {
  const _ShowAll({required this.lines, required this.theme, required this.onTap});

  final int lines;
  final ProseTheme theme;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        child: GestureDetector(
          onTap: onTap,
          child: Container(
            height: 28,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: theme.tokens.raise,
              borderRadius: context.shape.radius(ShapeRole.composer),
              border: Border.all(color: theme.ruleStrong, width: 0.5),
            ),
            child: Text('Show all $lines lines', style: theme.codeLabel.copyWith(color: theme.tokens.dim)),
          ),
        ),
      );
}
