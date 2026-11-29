import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/runner_mark.dart';
import '../../shared/tilde_path.dart';

/// The seconds between *the machine took it* and *the cell is on Home*.
/// It states **where** (path and machine) at the one moment it can still be acted on (R-10).
/// There is no `Cancel`: `SpawnedCell.paneId` is optional, and ending a started process is not
/// cancelling it. Ending the agent is a left swipe on Home. `BACK` matches `agent_screen.dart`.
class StartingScreen extends StatelessWidget {
  const StartingScreen({
    required this.runner,
    required this.path,
    required this.machine,
    required this.onDismiss,
    this.tuning,
    super.key,
  });

  /// What the host will launch — `claude`, `codex`, or the operator's own runner id. Drives
  /// both the name and the mark, so an unrecognised runner still names itself.
  final String runner;

  /// Where the agent is being made. The one fact this screen exists to state.
  final String path;

  /// The machine, **already qualified**: empty when one host is paired and it would
  /// distinguish nothing (`hostQualifier`, the rule three other screens already follow).
  final String machine;

  /// Stops watching. Does not stop the agent — see the class doc.
  final VoidCallback onDismiss;

  /// `sonnet · high` — what was moved off the runner's defaults, or null when nothing
  /// was. Printed here because this is the last screen where a wrong model can still be
  /// caught before the cell has done anything with it.
  final String? tuning;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    // The same asset the list and the picker draw, at the size this screen
                    // can afford. Never [AppTokens.waiting]: amber means an agent is waiting
                    // on the operator, and starting is not that.
                    RunnerMarkGlyph(agentType: runner, color: t.dim, size: 34),
                    const SizedBox(height: 14),
                    Text(
                      runner,
                      style: t.serif.copyWith(
                        fontSize: 26,
                        fontWeight: FontWeight.w600,
                        letterSpacing: -0.4,
                        color: t.text,
                      ),
                    ),
                    const SizedBox(height: 9),
                    Text(
                      'STARTING',
                      style: t.mono.copyWith(
                        fontSize: 10.5,
                        letterSpacing: 0.18 * 10.5,
                        color: t.muted,
                      ),
                    ),
                    if (tuning case final tuning?) ...[
                      const SizedBox(height: 10),
                      Text(
                        tuning,
                        style: t.serif.copyWith(fontSize: 15, color: t.dim),
                      ),
                    ],
                    const SizedBox(height: 22),
                    Text(
                      _where,
                      textAlign: TextAlign.center,
                      style: t.mono.copyWith(fontSize: 11.5, color: t.muted),
                    ),
                  ],
                ),
              ),
            ),
            TextButton(
              onPressed: onDismiss,
              child: Text(
                'BACK',
                style: t.mono.copyWith(
                  fontSize: 10.5,
                  letterSpacing: 0.16 * 10.5,
                  color: t.dim,
                ),
              ),
            ),
            const SizedBox(height: 14),
          ],
        ),
      ),
    );
  }

  /// `~/code/cnvs on air`, or just the path where the machine distinguishes nothing.
  ///
  /// Joined here rather than by two `Text`s so the pair wraps as one sentence: on a narrow
  /// phone a path and its machine on separate lines read as two unrelated facts.
  String get _where {
    final shown = tildePath(path);
    return machine.isEmpty ? shown : '$shown on $machine';
  }
}
