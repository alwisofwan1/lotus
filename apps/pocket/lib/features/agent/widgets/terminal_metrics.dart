import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:xterm/xterm.dart';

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

/// One cell as xterm itself draws it: the same measurement `TerminalPainter` makes, at the
/// same style. The old fixed ratio (1.4 × font) disagreed with xterm's 1.2 line box, so the
/// grid sent to the host was ~15% short and the pinned box was the wrong height (measured
/// 2026-11-30: ours 15.4 px vs xterm 13.0 px at font 11, 46 vs 54 rows on a 709 px area).
Size terminalCell(double fontSize) => _cells.putIfAbsent(fontSize, () {
      const test = 'mmmmmmmmmm';
      final style = terminalTextStyle(fontSize).toTextStyle();
      final builder = ui.ParagraphBuilder(style.getParagraphStyle())
        ..pushStyle(style.getTextStyle())
        ..addText(test);
      final p = builder.build()..layout(const ui.ParagraphConstraints(width: double.infinity));
      final size = Size(p.maxIntrinsicWidth / test.length, p.height);
      p.dispose();
      return size;
    });

final Map<double, Size> _cells = {};

double terminalLineHeight(double fontSize) => terminalCell(fontSize).height;

double terminalCellWidth(double fontSize) => terminalCell(fontSize).width;

/// The one text style every terminal surface draws with, so the cell measured above is the
/// cell drawn.
TerminalStyle terminalTextStyle(double fontSize) => TerminalStyle(
      fontSize: fontSize,
      fontFamily: terminalFont,
      fontFamilyFallback: terminalFontFallback,
    );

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

/// The app's bundled mono (`pubspec.yaml`) — the same face on every phone, with box
/// drawing, instead of whatever `monospace` resolves to on this vendor's Android.
const terminalFont = 'GeistMono';

/// After [terminalFont]: the platform mono for anything it lacks, the symbols **last**, so
/// they only fill gaps and never change the width of a cell that already had a glyph.
const terminalFontFallback = ['monospace', 'Menlo', terminalSymbolFont];
