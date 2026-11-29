import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/conversation.dart';

/// What the agent is asking **you**, in its own words.
///
/// Not a permission card: this asks the operator to *choose*, and every option carries its
/// own sentence. Drawn only while open (a settled one leaves a step line). Tappable only
/// with an [onAnswer] and a host-printed digit; otherwise it reads, as a dead control is worse.
class QuestionCard extends StatelessWidget {
  const QuestionCard({
    required this.questions,
    this.onAnswer,
    this.digits = const {},
    this.extras = const [],
    super.key,
  });

  final List<UserQuestion> questions;

  /// Called with the option's own printed digit — never with its position (ADR-8).
  final void Function(String key)? onAnswer;

  /// The digit the **terminal** printed beside an option, by label, for a cell whose options
  /// carry none of their own (`question_digits.dart`). Empty where the screen could not be
  /// read, and every option is then a line to read rather than a control.
  final Map<String, String> digits;

  /// The choices the **terminal** added under the agent's own — `Type something.`,
  /// `Chat about this`. Read off the screen, never invented: they are how a question is
  /// answered outside the list, and a phone without them holds fewer answers than the person
  /// at the keyboard. `bb` offers the same escape as "Other" with a text box.
  final List<UserQuestionOption> extras;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    if (questions.isEmpty) return const SizedBox.shrink();

    return Container(
      margin: const EdgeInsets.only(top: 8, bottom: 4),
      decoration: BoxDecoration(
        color: t.waiting.withValues(alpha: 0.05),
        borderRadius: context.shape.radius(ShapeRole.card),
        // A ring, not a left stripe — the same rule the permission card follows, so the two
        // read as one family of "this one is for you".
        border: Border.all(color: t.waiting.withValues(alpha: 0.32)),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _banner(t),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 13, 14, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (var i = 0; i < questions.length; i++) ...[
                  if (i > 0) const SizedBox(height: 18),
                  _question(context, t, questions[i]),
                ],
                for (final extra in extras) ...[
                  const SizedBox(height: 8),
                  _option(context, t, 0, extra),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _banner(AppTokens t) => Container(
        color: t.waiting,
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
        child: Text(
          questions.length > 1 ? 'QUESTIONS' : 'QUESTION',
          style: t.mono.copyWith(
            fontSize: 11,
            letterSpacing: 0.16 * 11,
            fontWeight: FontWeight.w600,
            color: t.onWaiting,
          ),
        ),
      );

  Widget _question(BuildContext context, AppTokens t, UserQuestion q) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // The agent's own short word for this question, when it wrote one. Only earns its
          // line where there is more than one — otherwise it says what the question already does.
          if (questions.length > 1 && (q.header?.isNotEmpty ?? false))
            Padding(
              padding: const EdgeInsets.only(bottom: 5),
              child: Text(
                q.header!.toUpperCase(),
                style: t.mono.copyWith(fontSize: 10, letterSpacing: 0.14 * 10, color: t.faint),
              ),
            ),
          Text(
            q.question,
            style: t.serif.copyWith(fontSize: 15, height: 1.4, color: t.text),
          ),
          if (q.multiSelect)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                'More than one may apply.',
                style: t.ui.copyWith(fontSize: 12, color: t.faint),
              ),
            ),
          const SizedBox(height: 11),
          for (var i = 0; i < q.options.length; i++) ...[
            if (i > 0) const SizedBox(height: 8),
            _option(context, t, i + 1, q.options[i]),
          ],
        ],
      );

  /// One option: its digit, its label, and its own sentence.
  ///
  /// Equal weight on every option, exactly as the permission card requires — the agent may mark
  /// one "(Recommended)" in its own words, and that is the only recommendation the app repeats.
  Widget _option(BuildContext context, AppTokens t, int digit, UserQuestionOption option) {
    final answer = option.key ?? digits[option.label];
    final tap = answer == null || onAnswer == null ? null : () => onAnswer!(answer);
    final radius = context.shape.radius(ShapeRole.option);
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: tap,
        borderRadius: radius,
        child: _body(t, answer ?? '$digit', option, radius),
      ),
    );
  }

  Widget _body(AppTokens t, String digit, UserQuestionOption option, BorderRadius radius) =>
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          borderRadius: radius,
          border: Border.all(color: t.lineStrong),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(digit, style: t.mono.copyWith(fontSize: 11, color: t.muted)),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    option.label,
                    style: t.serif.copyWith(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      height: 1.3,
                      color: t.text,
                    ),
                  ),
                  if (option.description != null && option.description!.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 3),
                      child: Text(
                        option.description!,
                        style: t.ui.copyWith(fontSize: 12.5, height: 1.35, color: t.muted),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      );
}
