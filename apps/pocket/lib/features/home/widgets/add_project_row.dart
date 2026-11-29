import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// The row that is not a project: bringing a new one onto a machine.
/// Sits in the foot band beside `DiagnosticsRow`, outside the scrolling list. Not beside the
/// search dock, whose `+` was refused because starting an agent needs a project. A project is
/// what this row makes, and only the index has not picked one. Never colour: amber means an
/// agent needs you.
class AddProjectRow extends StatelessWidget {
  const AddProjectRow({required this.onSelect, super.key});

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
            'Add project',
            style: t.ui.copyWith(fontSize: 14.5, color: t.dim),
          ),
        ),
      ),
    );
  }
}
