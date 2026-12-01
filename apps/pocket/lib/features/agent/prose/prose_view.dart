import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import 'code_block_view.dart';
import 'prose_inline.dart';
import 'prose_model.dart';
import 'prose_theme.dart';
import 'table_view.dart';

/// Parsed blocks drawn in desktop Chat's reading rhythm. Each kind has one widget, so a new
/// kind is a new case here and nothing else changes.
class ProseView extends StatelessWidget {
  const ProseView(this.blocks, {this.onLink, super.key});

  final List<ProseBlock> blocks;
  final LinkOpener? onLink;

  @override
  Widget build(BuildContext context) => _BlockColumn(blocks: blocks, onLink: onLink);
}

class _BlockColumn extends StatelessWidget {
  const _BlockColumn({required this.blocks, required this.onLink, this.style});

  final List<ProseBlock> blocks;
  final LinkOpener? onLink;

  /// The body style inside a quote or alert, where the text is quieter.
  final TextStyle? style;

  @override
  Widget build(BuildContext context) {
    final theme = ProseTheme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < blocks.length; i++)
          Padding(
            padding: EdgeInsets.only(top: i == 0 ? 0 : _gapAbove(blocks[i], theme)),
            child: _block(blocks[i], theme),
          ),
      ],
    );
  }

  double _gapAbove(ProseBlock block, ProseTheme theme) =>
      block is HeadingBlock ? theme.headingGapAbove : theme.gap;

  Widget _block(ProseBlock block, ProseTheme theme) => switch (block) {
        ParagraphBlock(:final inlines) => ProseText(inlines, style: style ?? theme.body, onLink: onLink),
        HeadingBlock(:final level, :final inlines) =>
          Semantics(header: true, child: ProseText(inlines, style: theme.heading(level), onLink: onLink)),
        ListBlock() => _ListView(list: block, onLink: onLink, style: style),
        QuoteBlock(:final blocks) => _QuoteView(blocks: blocks, onLink: onLink),
        CodeBlock(:final code, :final language) => CodeBlockView(code: code, language: language),
        TableBlock() => TableView(table: block, onLink: onLink),
        RuleBlock() => Padding(
            padding: EdgeInsets.symmetric(vertical: theme.gap * 0.5),
            child: Container(height: 0.5, color: theme.ruleStrong),
          ),
        AlertBlock(:final kind, :final blocks) => _AlertView(kind: kind, blocks: blocks, onLink: onLink),
      };
}

class _ListView extends StatelessWidget {
  const _ListView({required this.list, required this.onLink, this.style});

  final ListBlock list;
  final LinkOpener? onLink;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) {
    final theme = ProseTheme.of(context);
    final body = style ?? theme.body;
    final markerWidth = list.ordered ? body.fontSize! * 1.5 : body.fontSize! * 1.1;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < list.items.length; i++)
          Padding(
            padding: EdgeInsets.only(top: i == 0 ? 0 : theme.gap * 0.35),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(width: markerWidth, child: _marker(list.items[i], i, theme, body)),
                Expanded(child: _BlockColumn(blocks: list.items[i].blocks, onLink: onLink, style: style)),
              ],
            ),
          ),
      ],
    );
  }

  Widget _marker(ListItem item, int index, ProseTheme theme, TextStyle body) {
    final checked = item.checked;
    if (checked != null) return _CheckMark(checked: checked, lineHeight: body.fontSize! * body.height!);
    if (list.ordered) return Text('${list.start + index}.', style: theme.orderedMarker);
    return Text('•', style: body.copyWith(color: theme.tokens.faint));
  }
}

class _CheckMark extends StatelessWidget {
  const _CheckMark({required this.checked, required this.lineHeight});

  final bool checked;
  final double lineHeight;

  @override
  Widget build(BuildContext context) {
    final theme = ProseTheme.of(context);
    return SizedBox(
      height: lineHeight,
      child: Align(
        alignment: AlignmentDirectional.centerStart,
        child: Semantics(
          checked: checked,
          child: Container(
            width: 13,
            height: 13,
            decoration: BoxDecoration(
              color: checked ? theme.tokens.dim : null,
              border: Border.all(color: checked ? theme.tokens.dim : theme.ruleStrong),
              borderRadius: context.shape.radius(ShapeRole.chip),
            ),
            child: checked ? Icon(Icons.check_rounded, size: 10, color: theme.tokens.bg) : null,
          ),
        ),
      ),
    );
  }
}

class _QuoteView extends StatelessWidget {
  const _QuoteView({required this.blocks, required this.onLink});

  final List<ProseBlock> blocks;
  final LinkOpener? onLink;

  @override
  Widget build(BuildContext context) {
    final theme = ProseTheme.of(context);
    return Container(
      padding: const EdgeInsetsDirectional.only(start: 14),
      decoration: BoxDecoration(
        border: BorderDirectional(start: BorderSide(color: theme.ruleStrong, width: 2)),
      ),
      child: _BlockColumn(blocks: blocks, onLink: onLink, style: theme.quote),
    );
  }
}

/// A GitHub alert: a soft tint and a small label, never a coloured stripe.
class _AlertView extends StatelessWidget {
  const _AlertView({required this.kind, required this.blocks, required this.onLink});

  final AlertKind kind;
  final List<ProseBlock> blocks;
  final LinkOpener? onLink;

  static const Map<AlertKind, String> _labels = {
    AlertKind.note: 'Note',
    AlertKind.tip: 'Tip',
    AlertKind.important: 'Important',
    AlertKind.warning: 'Warning',
    AlertKind.caution: 'Caution',
  };

  @override
  Widget build(BuildContext context) {
    final theme = ProseTheme.of(context);
    final tone = theme.alert(kind);
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 11, 14, 12),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.07),
        border: Border.all(color: tone.withValues(alpha: 0.22), width: 0.5),
        borderRadius: context.shape.radius(ShapeRole.block),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(_labels[kind]!, style: theme.alertTitle.copyWith(color: tone)),
          SizedBox(height: theme.gap * 0.4),
          _BlockColumn(blocks: blocks, onLink: onLink),
        ],
      ),
    );
  }
}
