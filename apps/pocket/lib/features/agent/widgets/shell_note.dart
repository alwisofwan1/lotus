import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// One line above the box in shell mode: where the command runs, and that the agent reads the
/// output. Said, so nobody guesses which machine runs `rm`.
class ShellNote extends StatelessWidget {
  const ShellNote({required this.folder, this.agent, super.key});

  final String? folder;

  /// `claude`, `codex`: who reads the output. Null says "the agent".
  final String? agent;

  /// `/home/dev/x` and `/Users/dev/x` read as `~/x`; the phone cannot know the host's home.
  static String short(String path) {
    final home = RegExp(r'^/(?:home|Users)/[^/]+').firstMatch(path);
    return home == null ? path : '~${path.substring(home.end)}';
  }

  static String _who(String? agent) =>
      agent == null || agent.isEmpty ? 'The agent' : '${agent[0].toUpperCase()}${agent.substring(1)}';

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final style = t.mono.copyWith(fontSize: 12, height: 1.4, color: t.muted);
    final where = folder;
    return Padding(
      key: const ValueKey('shell-note'),
      padding: const EdgeInsets.fromLTRB(22, 0, 22, 2),
      child: Text.rich(
        TextSpan(children: [
          if (where != null) ...[
            const TextSpan(text: 'runs in '),
            TextSpan(text: short(where), style: TextStyle(color: t.dim)),
            const TextSpan(text: ' · '),
          ],
          TextSpan(text: '${_who(agent)} sees the output'),
        ]),
        style: style,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
    );
  }
}
