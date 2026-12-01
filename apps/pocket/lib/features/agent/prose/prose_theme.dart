import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import 'prose_model.dart';

/// Every size, colour and gap a reply is drawn with, from the palette and the operator's
/// [Reading]. The one place to tune Chat's typography; widgets never write a font size.
@immutable
class ProseTheme {
  ProseTheme._(this.tokens, this.reading);

  factory ProseTheme.of(BuildContext context) {
    final tokens = context.tokens;
    final reading = ReadingScope.of(context);
    final last = _last;
    if (last != null && last.tokens == tokens && last.reading == reading) return last;
    return _last = ProseTheme._(tokens, reading);
  }

  static ProseTheme? _last;

  final AppTokens tokens;
  final Reading reading;

  double _s(double size) => size * reading.scale;

  TextStyle get _face => reading.font == ReadingFont.mono ? tokens.mono : tokens.serif;

  /// The body every other style is cut from.
  late final TextStyle body = _face.copyWith(fontSize: _s(15.5), height: 1.62, letterSpacing: -0.05, color: tokens.text);

  late final TextStyle h1 = _heading(19, -0.3);
  late final TextStyle h2 = _heading(17, -0.2);
  late final TextStyle h3 = _heading(15.5, -0.1);

  /// h4 to h6: small and quiet, a label rather than a title.
  late final TextStyle h4 = body.copyWith(fontSize: _s(12), height: 1.4, fontWeight: FontWeight.w500, letterSpacing: 0.6, color: tokens.muted);

  TextStyle _heading(double size, double tracking) =>
      body.copyWith(fontSize: _s(size), height: 1.3, fontWeight: FontWeight.w600, letterSpacing: tracking);

  TextStyle heading(int level) => switch (level) { 1 => h1, 2 => h2, 3 => h3, _ => h4 };

  late final TextStyle quote = body.copyWith(color: tokens.dim);
  late final TextStyle inlineCode = tokens.mono.copyWith(fontSize: _s(13), height: 1.0, color: tokens.text);
  late final TextStyle code = tokens.mono.copyWith(fontSize: _s(12), height: 1.65, color: tokens.text);
  late final TextStyle codeLabel = tokens.ui.copyWith(fontSize: _s(11.5), fontWeight: FontWeight.w500, color: tokens.muted);
  late final TextStyle tableHead = tokens.ui.copyWith(fontSize: _s(11.5), fontWeight: FontWeight.w500, letterSpacing: 0.1, color: tokens.muted);
  late final TextStyle tableCell = body.copyWith(fontSize: _s(13.5), height: 1.45, fontFeatures: const [FontFeature.tabularFigures()]);
  late final TextStyle marker = body.copyWith(color: tokens.faint);
  late final TextStyle orderedMarker = tokens.mono.copyWith(fontSize: _s(12.5), height: 1.62 * 15.5 / 12.5, color: tokens.muted);
  late final TextStyle alertTitle = tokens.ui.copyWith(fontSize: _s(12), fontWeight: FontWeight.w500);

  /// Space after a block, in units of the body size: the rhythm desktop Chat reads at.
  late final double gap = _s(15.5) * 0.8;
  late final double headingGapAbove = _s(15.5) * 1.2;

  Color get link => tokens.text;
  Color get linkRule => tokens.lineStrong;
  Color get codeFill => Color.alphaBlend(tokens.line, tokens.bg);
  Color get chipFill => tokens.line;
  Color get rule => tokens.line;
  Color get ruleStrong => tokens.lineStrong;

  Color alert(AlertKind kind) => switch (kind) {
        AlertKind.warning || AlertKind.caution => tokens.waiting,
        AlertKind.important => tokens.error,
        AlertKind.tip => tokens.live,
        AlertKind.note => tokens.dim,
      };

  /// Syntax colours from roles the palette already has, so a light theme stays legible.
  late final Map<String, TextStyle> syntax = {
    'keyword': TextStyle(color: tokens.error),
    'built_in': TextStyle(color: tokens.error),
    'literal': TextStyle(color: tokens.waiting),
    'number': TextStyle(color: tokens.waiting),
    'string': TextStyle(color: tokens.live),
    'regexp': TextStyle(color: tokens.live),
    'type': TextStyle(color: tokens.waiting),
    'title': const TextStyle(fontWeight: FontWeight.w500),
    'title.class_': TextStyle(color: tokens.waiting),
    'title.function_': const TextStyle(fontWeight: FontWeight.w500),
    'attr': TextStyle(color: tokens.dim),
    'meta': TextStyle(color: tokens.muted),
    'comment': TextStyle(color: tokens.muted, fontStyle: FontStyle.italic),
    'addition': TextStyle(color: tokens.live),
    'deletion': TextStyle(color: tokens.error),
  };
}
