import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/slash_command.dart';
import '../slash_filter.dart';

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

  static const double maxListHeight = 312;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final foot = t.mono.copyWith(fontSize: 12, color: t.muted);
    return Container(
      margin: const EdgeInsets.fromLTRB(8, 0, 8, 6),
      decoration: BoxDecoration(
        color: t.raise,
        borderRadius: context.shape.radius(ShapeRole.block),
        border: Border.all(color: t.lineStrong),
        boxShadow: [BoxShadow(color: t.shadow, blurRadius: 32, offset: const Offset(0, 14))],
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (rows.isEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
              child: Text.rich(
                TextSpan(children: [
                  const TextSpan(text: 'No command starts with '),
                  TextSpan(text: '/$query', style: t.mono.copyWith(fontSize: 13, color: t.dim)),
                  const TextSpan(text: '. ↑ sends it as you typed it.'),
                ]),
                style: t.ui.copyWith(fontSize: 13, height: 1.5, color: t.muted),
              ),
            )
          else ...[
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: maxListHeight),
              child: ListView.builder(
                key: const ValueKey('slash-list'),
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(6, 4, 6, 6),
                itemCount: rows.length,
                itemBuilder: (context, i) => _Row(row: rows[i], onPick: onPick),
              ),
            ),
            DecoratedBox(
              decoration: BoxDecoration(border: Border(top: BorderSide(color: t.line))),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
                child: Row(
                  children: [
                    Text(query.isEmpty ? '$total commands' : '${rows.length} of $total', style: foot),
                    const Spacer(),
                    Text(runner, style: foot),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.row, required this.onPick});

  final SlashRow row;
  final ValueChanged<SlashCommand> onPick;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final c = row.command;
    final nameStyle = t.mono.copyWith(fontSize: 14, fontWeight: FontWeight.w500, color: t.text);
    final mark = context.terminalPalette[TermRole.magenta];
    final name = '/${c.name}';
    // +1 for the slash, which the query does not include.
    final from = row.at < 0 ? -1 : row.at + 1;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (row.section case final section?)
          Padding(
            padding: const EdgeInsets.fromLTRB(10, 10, 10, 4),
            child: Text(
              section.toUpperCase(),
              style: t.mono.copyWith(fontSize: 11, letterSpacing: 0.66, color: t.muted),
            ),
          ),
        Semantics(
          button: true,
          label: '$name, ${c.description}',
          excludeSemantics: true,
          child: InkWell(
            key: ValueKey('slash-$name'),
            onTap: () => onPick(c),
            borderRadius: context.shape.radius(ShapeRole.key),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: kMinHitTarget),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.baseline,
                  textBaseline: TextBaseline.alphabetic,
                  children: [
                    Text.rich(
                      from < 0
                          ? TextSpan(text: name)
                          : TextSpan(children: [
                              TextSpan(text: name.substring(0, from)),
                              TextSpan(text: name.substring(from, from + row.length), style: TextStyle(color: mark)),
                              TextSpan(text: name.substring(from + row.length)),
                            ]),
                      style: nameStyle,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        c.description,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: t.ui.copyWith(fontSize: 13, color: t.muted),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}
