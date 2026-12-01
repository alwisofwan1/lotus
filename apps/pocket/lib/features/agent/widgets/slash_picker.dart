import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/slash_command.dart';
import '../slash_filter.dart';
import 'picker_sheet.dart';

/// The `/` list: a sheet on top of the prompt box, same width. A tap puts the command in
/// the box; nothing is sent from here.
class SlashPicker extends StatelessWidget {
  const SlashPicker({
    required this.rows,
    required this.query,
    required this.total,
    required this.runner,
    required this.onPick,
    super.key,
  });

  final List<SlashRow> rows;
  final String query;
  final int total;
  final String runner;
  final ValueChanged<SlashCommand> onPick;

  static const double maxListHeight = PickerSheet.maxListHeight;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return PickerSheet(
      listKey: const ValueKey('slash-list'),
      itemCount: rows.length,
      footLeft: query.isEmpty ? '$total commands' : '${rows.length} of $total',
      footRight: runner,
      empty: Text.rich(
        TextSpan(children: [
          const TextSpan(text: 'No command starts with '),
          TextSpan(text: '/$query', style: t.mono.copyWith(fontSize: 13, color: t.dim)),
          const TextSpan(text: '. ↑ sends it as you typed it.'),
        ]),
        style: t.ui.copyWith(fontSize: 13, height: 1.5, color: t.muted),
      ),
      itemBuilder: (context, i) {
        final row = rows[i];
        final c = row.command;
        final name = '/${c.name}';
        return PickerRow(
          rowKey: ValueKey('slash-$name'),
          name: name,
          detail: c.description,
          semantics: '$name, ${c.description}',
          section: row.section,
          // +1 for the slash, which the query does not include.
          at: row.at < 0 ? -1 : row.at + 1,
          length: row.length,
          onTap: () => onPick(c),
        );
      },
    );
  }
}
