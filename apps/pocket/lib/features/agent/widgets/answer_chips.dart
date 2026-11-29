import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/permission.dart';
import '../../shared/tactile.dart';

/// The answers, carried across the flip, so the card's actionable half follows the
/// operator to the terminal's own view of the prompt.
///
/// [PermissionPrompt]'s own options at equal weight (ADR-8). Hidden while keys are live.
class AnswerChips extends StatelessWidget {
  const AnswerChips({required this.agent, required this.prompt, required this.onAnswer, super.key});

  /// Who is waiting, by the name the page already uses for them.
  final String agent;

  final PermissionPrompt prompt;

  /// Sends the option's printed digit. Gated upstream — this widget decides nothing.
  final void Function(PromptOption option) onAnswer;

  static const double height = 44;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Container(
      color: t.termBg,
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 0),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 6,
                height: 6,
                decoration: BoxDecoration(shape: BoxShape.circle, color: t.waiting),
              ),
              const SizedBox(width: 7),
              Flexible(
                child: Text(
                  '$agent is waiting for your choice',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: t.ui.copyWith(fontSize: 12, fontWeight: FontWeight.w500, color: t.waiting),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              for (var i = 0; i < prompt.options.length; i++) ...[
                if (i > 0) const SizedBox(width: 8),
                Expanded(child: _chip(context, t, prompt.options[i])),
              ],
            ],
          ),
        ],
      ),
    );
  }

  Widget _chip(BuildContext context, AppTokens t, PromptOption option) => Semantics(
        button: true,
        // The digit first, so it is what a screen reader says before the words — the same
        // order the chip draws them in.
        label: '${option.key} ${option.label}',
        excludeSemantics: true,
        child: Material(
          color: t.waiting.withValues(alpha: 0.05),
          borderRadius: context.shape.radius(ShapeRole.block),
          child: InkWell(
            onTap: () {
              // Same weight as the card's own buttons: these are the same answer,
              // reachable while the terminal is up, and must not feel lighter for it.
              Tactile.answered();
              onAnswer(option);
            },
            borderRadius: context.shape.radius(ShapeRole.block),
            child: Container(
              height: height,
              padding: const EdgeInsets.symmetric(horizontal: 8),
              decoration: BoxDecoration(
                borderRadius: context.shape.radius(ShapeRole.block),
                border: Border.all(color: t.waiting.withValues(alpha: 0.35)),
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  // Shown as well as sent, so the operator can check the chip against the
                  // prompt printed right above it.
                  Text(option.key, style: t.mono.copyWith(fontSize: 12, color: t.waiting)),
                  const SizedBox(width: 6),
                  Flexible(
                    child: Text(
                      option.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: t.ui.copyWith(fontSize: 13, fontWeight: FontWeight.w500, color: t.text),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
}
