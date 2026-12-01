import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../at_filter.dart';
import 'picker_sheet.dart';

/// The `@` list: files, folders and Claude subagents, on top of the prompt box. A tap puts
/// `@path` in the box; a folder opens it instead.
class AtPicker extends StatelessWidget {
  const AtPicker({
    required this.rows,
    required this.token,
    required this.total,
    required this.runner,
    required this.onPick,
    required this.onUp,
    super.key,
  });

  final List<AtRow> rows;
  final AtToken token;

  /// Every file in the agent's folder.
  final int total;
  final String runner;
  final ValueChanged<AtRow> onPick;

  /// Leaves the folder shown for the one above it.
  final VoidCallback onUp;

  bool get _inFolder => token.isFolder && token.query.isNotEmpty;

  String get _footLeft {
    if (_inFolder) return '${rows.length} in ${token.query}';
    if (token.query.isEmpty) return '$total files';
    final files = rows.where((r) => r.kind != AtKind.agent).length;
    return '$files of $total';
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return PickerSheet(
      listKey: const ValueKey('at-list'),
      itemCount: rows.length,
      footLeft: _footLeft,
      footRight: runner,
      header: _inFolder ? _crumb(context, t) : null,
      empty: Text.rich(
        TextSpan(children: [
          TextSpan(text: _inFolder ? 'Nothing in ' : 'No file matches '),
          TextSpan(text: '@${token.query}', style: t.mono.copyWith(fontSize: 13, color: t.dim)),
          const TextSpan(text: '. ↑ sends it as you typed it.'),
        ]),
        style: t.ui.copyWith(fontSize: 13, height: 1.5, color: t.muted),
      ),
      itemBuilder: (context, i) {
        final row = rows[i];
        return PickerRow(
          rowKey: ValueKey('at-${row.insert}'),
          name: row.name,
          detail: row.detail,
          detailFromEnd: row.kind != AtKind.agent,
          semantics: switch (row.kind) {
            AtKind.folder => 'Folder ${row.insert}',
            AtKind.agent => 'Agent ${row.name}, ${row.detail}',
            AtKind.file => 'File ${row.insert}',
          },
          mark: row.mark,
          section: row.section,
          at: row.at,
          length: row.length,
          onTap: () => onPick(row),
        );
      },
    );
  }

  Widget _crumb(BuildContext context, AppTokens t) => Semantics(
    button: true,
    label: 'Up from ${token.query}',
    excludeSemantics: true,
    child: InkWell(
      key: const ValueKey('at-up'),
      onTap: onUp,
      child: Container(
        constraints: const BoxConstraints(minHeight: kMinHitTarget),
        padding: const EdgeInsets.symmetric(horizontal: 16),
        alignment: Alignment.centerLeft,
        decoration: BoxDecoration(border: Border(bottom: BorderSide(color: t.line))),
        child: Text('‹ ${token.query}', style: t.mono.copyWith(fontSize: 13, color: t.dim)),
      ),
    ),
  );
}
