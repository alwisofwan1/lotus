import 'package:flutter/material.dart';

import '../../../data/agent_outcome.dart';
import '../../../models/cell_result.dart';
import '../chat_layout.dart';
import '../chat_transcript.dart';
import '../question_digits.dart';
import '../shell_run.dart';
import '../pending_dispatch.dart';
import 'chat_lines.dart';
import 'chat_steps.dart';
import 'chat_marks.dart';
import 'chat_progress.dart';
import 'chat_result.dart';
import 'question_card.dart';
import 'shell_run_lines.dart';

/// One row of Chat, as the widget it is.
///
/// A pure mapping from row to widget, split from [ChatView] so the scroll state lives
/// elsewhere. Everything a row needs arrives as an argument.
class ChatRowView extends StatelessWidget {
  const ChatRowView({
    required this.row,
    required this.expanded,
    required this.onToggleRun,
    this.onRetry,
    this.outcome,
    this.result,
    this.onOpenChanges,
    this.onAnswerQuestion,
    this.questionChoices = ScreenChoices.none,
    this.onQuote,
    super.key,
  });

  final ChatRow row;

  /// Which collapsed runs and settled thinking blocks the operator has opened, by id.
  final Set<String> expanded;

  /// Toggles one of them. The set lives with the scroll state, in [ChatView].
  final void Function(String id) onToggleRun;

  final void Function(PendingDispatch)? onRetry;
  final AgentOutcome? outcome;
  final CellResult? result;
  final VoidCallback? onOpenChanges;

  /// Answers a question in the flow, by the digit the host printed beside the option.
  ///
  /// Null on a cell this app cannot answer from here — a terminal cell, where the digits
  /// belong to the screen (ADR-8) — and the card is then a record rather than a control.
  final void Function(String key)? onAnswerQuestion;

  /// What the screen offers for this question — a digit per option, and the terminal's own
  /// choices. Empty for a cell whose options carry their own digits, and for one whose screen
  /// could not be read.
  final ScreenChoices questionChoices;

  /// Quotes a reply into the composer, unsent. Null where there is no composer.
  final void Function(String text)? onQuote;

  @override
  Widget build(BuildContext context) => switch (row) {
        HistoryEdgeRow(:final entries) => HistoryEdge(entries: entries),
        DayBreakRow(:final at) => DayMark(at: at),
        TurnBreakRow() => const TurnGap(),
        LineRow(:final item, :final answer) => _line(item, answer: answer),
        PendingRow(:final pending) => MineBubble(
            text: pending.text,
            state: pending.state,
            onRetry: onRetry == null ? null : () => onRetry!(pending),
          ),
        LiveRow(:final text) => LiveLine(text: text),
        ProgressRow(:final progress) => WorkingLine(progress: progress),
        SummaryRow(:final turnId, :final progress) => WorkedLine(
            progress: progress,
            open: expanded.contains(turnId),
            onToggle: () => onToggleRun(turnId),
          ),
        ResultRow() => ResultBlock(
            facts: resultFacts(outcome, result),
            onOpenChanges: onOpenChanges,
          ),
      };

  Widget _line(ChatItem item, {bool answer = true}) => switch (item.kind) {
        // A `!` run arrives as two tagged prompts; each half is drawn as what it is.
        ChatLine.prompt => switch (ShellPiece.of(item.text)) {
            final ShellCommand command => ShellCommandBubble(command: command, at: item.timestamp),
            final ShellOutput output => ShellOutputWell(output: output),
            null => MineBubble(text: item.text, at: item.timestamp),
          },
        ChatLine.question => QuestionCard(
            questions: item.questions ?? const [],
            onAnswer: onAnswerQuestion,
            digits: questionChoices.digits,
            extras: questionChoices.extras,
          ),
        // Work stays in Terminal; `ChatLayout` never hands these over.
        ChatLine.step || ChatLine.thinking => const SizedBox.shrink(),
        ChatLine.problem => ProblemLine(item: item),
        ChatLine.notice => NoticeLine(item: item),
        ChatLine.prose => ProseLine(item: item, onQuote: onQuote, answer: answer),
      };
}
