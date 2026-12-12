import 'package:flutter/material.dart';

import '../../../../app/theme/theme.dart';
import '../ssh_type.dart';

/// The way in from the pairing screen: a row under its own label, so Scan and Type read first.
class SshEntryRow extends StatelessWidget {
  const SshEntryRow({required this.onTap, super.key});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('A server with no screen', style: t.meta),
        const SizedBox(height: 4),
        Semantics(
          button: true,
          child: InkWell(
            onTap: onTap,
            borderRadius: context.shape.radius(ShapeRole.row),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 64),
              child: Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(color: t.raise2, borderRadius: context.shape.radius(ShapeRole.key)),
                    child: Icon(Icons.terminal_rounded, size: 20, color: t.dim),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Connect over SSH', style: t.label),
                        const SizedBox(height: 2),
                        Text('Log in once. Pocket gets the code.', style: t.meta),
                      ],
                    ),
                  ),
                  Icon(Icons.chevron_right_rounded, size: 20, color: t.faint),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}
