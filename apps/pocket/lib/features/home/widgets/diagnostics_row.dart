import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// The one row that is not a project, in the screen's quietest weight.
/// Outside the scrolling list so a long fleet cannot push the only route to Diagnostics off the
/// bottom. A hairline divides two kinds of row; it does not fence one into a box.
class DiagnosticsRow extends StatelessWidget {
  const DiagnosticsRow({required this.onSelect, super.key});

  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Container(
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: t.line)),
      ),
      child: InkWell(
        onTap: onSelect,
        splashColor: t.raise,
        highlightColor: t.raise,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
          child: Text(
            'Diagnostics',
            style: t.ui.copyWith(fontSize: 14.5, color: t.muted),
          ),
        ),
      ),
    );
  }
}
