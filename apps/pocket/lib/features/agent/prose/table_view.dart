import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';
import 'prose_inline.dart';
import 'prose_model.dart';
import 'prose_theme.dart';

/// Tab-separated rows: Sheets and Notion paste it as a table, and it reads fine as text.
String tableTsv(TableBlock table) => [
      table.header,
      ...table.rows,
    ].map((row) => row.map((cell) => cell.plain.replaceAll(RegExp(r'\s+'), ' ').trim()).join('\t')).join('\n');

/// A table in a soft rounded frame with hairlines between every cell, and a Copy that
/// pastes into a spreadsheet. Wider than the phone, it scrolls, and the side with more
/// to see fades.
class TableView extends StatefulWidget {
  const TableView({required this.table, this.onLink, super.key});

  final TableBlock table;
  final LinkOpener? onLink;

  @override
  State<TableView> createState() => _TableViewState();
}

class _TableViewState extends State<TableView> {
  final ScrollController _scroll = ScrollController();
  bool _moreLeft = false;
  bool _moreRight = false;
  bool _copied = false;
  Timer? _copiedReset;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_measure);
    WidgetsBinding.instance.addPostFrameCallback((_) => _measure());
  }

  @override
  void dispose() {
    _copiedReset?.cancel();
    _scroll.dispose();
    super.dispose();
  }

  void _measure() {
    if (!mounted || !_scroll.hasClients) return;
    final position = _scroll.position;
    final left = position.extentBefore > 1;
    final right = position.extentAfter > 1;
    if (left != _moreLeft || right != _moreRight) {
      setState(() {
        _moreLeft = left;
        _moreRight = right;
      });
    }
  }

  void _copy() {
    Tactile.chose();
    unawaited(Clipboard.setData(ClipboardData(text: tableTsv(widget.table))));
    setState(() => _copied = true);
    _copiedReset?.cancel();
    _copiedReset = Timer(const Duration(milliseconds: 1400), () {
      if (mounted) setState(() => _copied = false);
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = ProseTheme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Align(
          alignment: AlignmentDirectional.centerEnd,
          child: Semantics(
            button: true,
            label: 'Copy table',
            child: GestureDetector(
              onTap: _copy,
              behavior: HitTestBehavior.opaque,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 4, 2, 6),
                child: Text(
                  _copied ? 'Copied' : 'Copy table',
                  style: theme.codeLabel.copyWith(color: _copied ? theme.tokens.live : theme.tokens.muted),
                ),
              ),
            ),
          ),
        ),
        Container(
          decoration: BoxDecoration(
            borderRadius: context.shape.radius(ShapeRole.block),
            border: Border.all(color: theme.ruleStrong, width: 0.5),
          ),
          clipBehavior: Clip.antiAlias,
          // Always the same tree: swapping the mask in and out would remount the scroller
          // and throw the operator back to the first column.
          child: ShaderMask(
            blendMode: BlendMode.dstIn,
            shaderCallback: (rect) => _fade(rect, theme.tokens.text),
            child: SingleChildScrollView(
              controller: _scroll,
              scrollDirection: Axis.horizontal,
              child: _grid(theme),
            ),
          ),
        ),
      ],
    );
  }

  Shader _fade(Rect rect, Color ink) {
    final edge = rect.width <= 0 ? 0.0 : (28 / rect.width).clamp(0.0, 0.5);
    return LinearGradient(
      colors: [
        ink.withValues(alpha: _moreLeft ? 0 : 1),
        ink,
        ink,
        ink.withValues(alpha: _moreRight ? 0 : 1),
      ],
      stops: [0, edge, 1 - edge, 1],
    ).createShader(rect);
  }

  Widget _grid(ProseTheme theme) {
    final table = widget.table;
    final columns = table.header.length;
    final secondary = theme.tableCell.copyWith(color: theme.tokens.dim);
    final hairline = BorderSide(color: theme.rule, width: 0.5);

    Widget cell(List<ProseInline> inlines, int column, TextStyle style) {
      final align = column < table.aligns.length ? table.aligns[column] : CellAlign.start;
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
        child: ProseText(
          inlines,
          style: style,
          onLink: widget.onLink,
          textAlign: switch (align) {
            CellAlign.start => TextAlign.start,
            CellAlign.center => TextAlign.center,
            CellAlign.end => TextAlign.end,
          },
        ),
      );
    }

    return Table(
      defaultColumnWidth: const IntrinsicColumnWidth(),
      border: TableBorder(horizontalInside: hairline, verticalInside: hairline),
      children: [
        TableRow(
          decoration: BoxDecoration(color: theme.codeFill),
          children: [for (var c = 0; c < columns; c++) cell(table.header[c], c, theme.tableHead)],
        ),
        for (final row in table.rows)
          TableRow(
            children: [
              for (var c = 0; c < columns; c++)
                cell(c < row.length ? row[c] : const [], c, c == 0 ? theme.tableCell : secondary),
            ],
          ),
      ],
    );
  }
}
