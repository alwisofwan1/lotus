import 'package:flutter/material.dart';

import '../../../../app/theme/theme.dart';
import '../ssh_type.dart';

/// Shared frame for every phase: title, route, content, actions pinned to the bottom.
class SshPhaseFrame extends StatelessWidget {
  const SshPhaseFrame({
    required this.title,
    required this.route,
    required this.children,
    required this.actions,
    super.key,
  });

  final String? title;
  final Widget route;
  final List<Widget> children;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Column(
      children: [
        Expanded(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
            children: [
              if (title != null) ...[Text(title!, style: t.display), const SizedBox(height: 24)],
              route,
              const SizedBox(height: 32),
              ...children,
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
          child: Column(mainAxisSize: MainAxisSize.min, children: actions),
        ),
      ],
    );
  }
}
