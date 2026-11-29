import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/glyphs.dart';
import '../../shared/runner_mark.dart';
import '../../shared/tactile.dart';
import '../spawn_choice.dart';

/// One quiet bar under the task: the agent's mark, its name, and one line of setup.
/// A tap opens the Setup sheet (`DESIGN.md` §8, mockup section 1).
class SetupBar extends StatelessWidget {
  const SetupBar({required this.choice, required this.onTap, super.key});

  final SpawnChoice choice;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final runner = choice.runner;
    final line = setupLine(choice);
    return Semantics(
      button: true,
      label: 'Setup: ${runner.label}${line.isEmpty ? '' : ', $line'}',
      child: Material(
        color: t.raise,
        borderRadius: context.shape.radius(ShapeRole.card),
        child: InkWell(
          onTap: () {
            Tactile.chose();
            onTap();
          },
          borderRadius: context.shape.radius(ShapeRole.card),
          child: ExcludeSemantics(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(9, 9, 14, 9),
              child: Row(
                children: [
                  Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      color: t.bg,
                      borderRadius: context.shape.radius(ShapeRole.row),
                      border: Border.all(color: t.line),
                    ),
                    alignment: Alignment.center,
                    child: RunnerMarkGlyph(
                      agentType: runner.isCustom ? runner.label : runner.id,
                      color: brandColorFor(runner.id, Theme.of(context).brightness) ?? t.dim,
                      size: 18,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          runner.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: t.ui.copyWith(fontSize: 15, height: 19 / 15, fontWeight: FontWeight.w500, color: t.text),
                        ),
                        if (line.isNotEmpty)
                          Text(
                            line,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: t.ui.copyWith(fontSize: 13, height: 16 / 13, color: t.muted),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  Chevron(color: t.muted, size: 11),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// `Sonnet · high thinking · asks first`: the whole setup, resting values included, because
/// this bar is the last place it can be read before Start.
String setupLine(SpawnChoice choice) => [
      if (choice.signedOut) 'Sign in on your Mac',
      ?choice.modelLabel,
      if (choice.effort case final e?) '$e thinking',
      ?choice.postureLabel,
      ?choice.profileLabel,
      if (!choice.terminal) 'no terminal',
    ].join(' · ');
