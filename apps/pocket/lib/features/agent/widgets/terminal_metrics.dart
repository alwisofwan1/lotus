import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// How large the terminal draws its cells, as steps rather than a slider.
///
/// Two buttons are unambiguous beside pan and pinch. 8.5 shows the shape of a wide screen;
/// 18 reads a permission prompt while walking, where a fitted 93-column host lands near 7px.
const List<double> terminalFontSteps = [8.5, 10, 11, 13, 15.5, 18];

/// Where a freshly opened terminal starts: the size this screen has always used.
const int terminalFontDefault = 2;

/// The terminal ignores the phone's font-size setting: xterm scales text by
/// `MediaQuery.textScalerOf` but the cell metrics are measured unscaled, so cells came
/// out smaller than measured. The terminal's own A−/A+ is the size control.
const TextScaler terminalTextScaler = TextScaler.noScaling;

/// The line box for a given cell size. 1.4 is the ratio the pinned surface has always
/// been laid out with, kept in one place now that the size can move.
double terminalLineHeight(double fontSize) => fontSize * 1.4;

/// The advance width of one cell, measured rather than assumed, so a hardcoded ratio
/// cannot drift from the platform's monospace font. Not cached: a platform font change
/// could not invalidate it.
double terminalCellWidth(double fontSize) {
  final painter = TextPainter(
    text: TextSpan(
      text: '0',
      style: TextStyle(
        fontSize: fontSize,
        fontFamily: 'monospace',
        fontFamilyFallback: terminalFontFallback,
      ),
    ),
    textDirection: TextDirection.ltr,
  )..layout();
  return painter.width;
}

/// A separator with a rule beneath it, not a block with a coloured stripe down its
/// left — that shape is banned in this design.
Widget terminalGapNotice(AppTokens t, int missing) => Container(
      margin: const EdgeInsets.only(left: 16, right: 16, bottom: 6),
      padding: const EdgeInsets.only(bottom: 10),
      decoration: BoxDecoration(border: Border(bottom: BorderSide(color: t.waiting))),
      child: Text(
        '$missing bytes never arrived — the ring buffer had already moved past them.',
        style: t.mono.copyWith(fontSize: 11.5, height: 1.6, color: t.waiting),
      ),
    );

/// The app's own symbol font (`pubspec.yaml`), for the glyphs a TUI draws that no phone
/// font has — Claude's `⏵⏵` arrived as `□□` (LOT2-104).
const terminalSymbolFont = 'LotusSymbols';

/// After `monospace`: the desktop monos first, the symbols **last**, so they only fill
/// gaps and never change the width of a cell that already had a glyph.
const terminalFontFallback = ['Menlo', 'SF Mono', 'Consolas', terminalSymbolFont];
