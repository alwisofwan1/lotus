import 'package:flutter/widgets.dart';

import '../../models/conversation.dart';
import '../../models/permission.dart';
import 'question_digits.dart';

/// What a cell is asking right now, and how — if at all — it can be answered from here.
/// Pure functions over the turns on screen and the cell's own prompt, split from `ChatBody`.

/// Answers the open question in the flow, or **null** when this cell cannot be answered
/// from here: with a terminal the digits belong to the screen (ADR-8). The label goes
/// back with the digit.
void Function(String key)? answerer(
  List<Turn> turns,
  void Function(PromptOption option) onAnswer, {
  ScreenChoices choices = ScreenChoices.none,
  VoidCallback? onHandover,
}) {
  final offered = [
    for (final q in _open(turns)?.questions ?? const <UserQuestion>[]) ...q.options,
    // The terminal's own choices answer the same question, by the same keystroke.
    ...choices.extras,
  ].where((o) => (o.key ?? choices.digits[o.label]) != null).toList(growable: false);
  if (offered.isEmpty) return null;
  return (key) {
    final option = offered.where((o) => (o.key ?? choices.digits[o.label]) == key).firstOrNull;
    if (option == null) return;
    onAnswer(PromptOption(key: key, label: option.label, selected: false));
    // The terminal's own choices do not answer the question — they end it and put the
    // cursor in the prompt. Probed on two live cells 2026-09-10: `Type something.` reports
    // the question declined, `Chat about this` asks what needs clarifying. Both expect the
    // next thing to be typed, so the keyboard goes where the terminal put its cursor.
    if (choices.extras.contains(option)) onHandover?.call();
  };
}

/// The open question as Terminal's quick answers, or **null** when its digits are not
/// all proven. Stricter than [answerer]: a row of chips reads as *all the answers*, so
/// one option without a digit drops the row, and a multi-question form is left to Chat.
PermissionPrompt? questionPrompt(List<Turn> turns, ScreenChoices choices) {
  final questions = _open(turns)?.questions ?? const <UserQuestion>[];
  if (questions.length != 1) return null;
  final asked = questions.single;
  final options = [
    for (final o in asked.options)
      if (o.key ?? choices.digits[o.label] case final key?)
        PromptOption(key: key, label: o.label, selected: false),
  ];
  if (options.isEmpty || options.length != asked.options.length) return null;
  return PermissionPrompt(question: asked.question, options: options, ask: 'question');
}

/// What the screen offers for the open question: a digit for each of the agent's options,
/// and the terminal's own choices beside them.
///
/// Read from `PermissionSnapshot.tail`, and only while the cell is waiting — a stale
/// screen would answer something nobody was shown.
ScreenChoices choicesFor(List<Turn> turns, PermissionSnapshot? permission) {
  final open = _open(turns);
  if (open == null || permission == null || !permission.awaiting) return ScreenChoices.none;
  return heldChoices(open.questions, permission.prompt) ?? choicesFromScreen(open.questions, permission.tail);
}

/// A held `AskUserQuestion` hook's own keys, when its card is this question with these labels.
/// It is answered through the hook, not the terminal, so no terminal extras ride along.
ScreenChoices? heldChoices(List<UserQuestion> questions, PermissionPrompt? prompt) {
  if (prompt == null || !prompt.isQuestion || questions.length != 1) return null;
  final asked = questions.single;
  if (asked.question.trim() != prompt.question.trim()) return null;
  final digits = {for (final o in prompt.options) o.label: o.key};
  if (!asked.options.every((o) => digits.containsKey(o.label))) return null;
  return ScreenChoices(digits: digits, extras: const []);
}

QuestionPart? _open(List<Turn> turns) => turns
    .expand((t) => t.parts)
    .whereType<QuestionPart>()
    .where((p) => p.isOpen)
    .lastOrNull;

/// Whether the terminal is still showing the question the flow has already named.
///
/// `Type something.` opens a text field inside the same prompt, so the cell stays
/// awaiting; while the screen still shows the named question, a tail card adds nothing.
bool namedOnScreen(List<Turn> turns, PermissionSnapshot? permission) {
  if (permission == null || !permission.awaiting) return false;
  final asked = turns
      .expand((t) => t.parts)
      .whereType<QuestionPart>()
      .lastOrNull
      ?.questions
      .firstOrNull;
  return asked != null && screenShows(permission.tail, asked.question);
}

/// Whether the flow is holding a question nobody has answered yet.
///
/// Read from the turns on screen rather than from `/permission`, because the flow is what
/// draws the card and the runner's own record is what settles it — Esc at the desktop closes
/// the question here, and the foot may speak again on the very next frame.
bool asking(List<Turn> turns) => turns.any(
      (t) => t.parts.any((p) => p is QuestionPart && p.isOpen),
    );

/// The keyboard, after an answer that hands the turn back to typing.
///
/// Asked for after the answer lands (a disabled composer cannot hold focus), and spent
/// once met so the next answer does not inherit it.
class TypingHandover {
  final FocusNode node = FocusNode(debugLabel: 'composer');
  bool _expected = false;

  /// The answer now in flight ends the question and expects typing next.
  void expect() => _expected = true;

  /// That answer has landed. Answers whether the keyboard was asked for — a detached node
  /// cannot report its own focus, so this is what a test can hold on to.
  bool landed() {
    if (!_expected) return false;
    _expected = false;
    node.requestFocus();
    return true;
  }

  void dispose() => node.dispose();
}
