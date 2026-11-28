import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tilde_path.dart';
import '../spawn_choice.dart';
import 'setup_bar.dart';

/// Under the composer while an agent is being started: what will be born, a way out,
/// and where it will run.
///
/// The Setup bar (`DESIGN.md` §8) opens the one Setup sheet; the path stays stated
/// beneath it, never offered (R-10).
class StartingFooter extends StatelessWidget {
  const StartingFooter({
    required this.choice,
    required this.projectPath,
    required this.canCancel,
    required this.onChoose,
    required this.onCancel,
    super.key,
  });

  final SpawnChoice choice;
  final String projectPath;

  /// False on a project with no agents, where starting one is the only thing the field
  /// can mean and a `Cancel` would lead nowhere.
  final bool canCancel;
  final VoidCallback onChoose;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 2, 12, 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SetupBar(choice: choice, onTap: onChoose),
          Row(
            children: [
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(left: 8),
                  child: Text(
                    projectPath.isEmpty ? '' : 'Runs in ${tildePath(projectPath)}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: t.mono.copyWith(fontSize: 11, color: t.faint),
                  ),
                ),
              ),
              if (canCancel)
                InkWell(
                  onTap: onCancel,
                  borderRadius: context.shape.radius(ShapeRole.pill),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: kMinHitTarget),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      child: Center(
                        widthFactor: 1,
                        child: Text('Cancel', style: t.ui.copyWith(fontSize: 13, color: t.dim)),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
