import '../../models/conversation.dart';

/// The digit the **terminal** printed beside each of a question's options, read off the screen.
///
/// The terminal adds options of its own, so a digit from the card's order could answer the
/// wrong one (ADR-8). Returns nothing unless the screen shows this question, every option
/// is on it with a distinct digit, and there is exactly one question. See [ScreenChoices.none].
ScreenChoices choicesFromScreen(List<UserQuestion> questions, String? screen) {
  if (questions.length != 1 || screen == null || screen.isEmpty) return ScreenChoices.none;
  final asked = questions.single;
  final lines = screen.split('\n').map((l) => l.trimRight()).toList(growable: false);
  if (!screenShows(screen, asked.question)) return ScreenChoices.none;

  final printed = <String, String>{};
  for (final line in lines) {
    final match = _option.firstMatch(line);
    final digit = match?.group(1);
    final text = match?.group(2)?.trim();
    if (digit == null || text == null || text.isEmpty) continue;
    printed.putIfAbsent(text, () => digit);
  }

  final digits = <String, String>{};
  for (final option in asked.options) {
    final line = printed.entries.where((e) => _says(e.key, option.label)).toList(growable: false);
    if (line.length != 1) return ScreenChoices.none;
    if (digits.values.contains(line.single.value)) return ScreenChoices.none;
    digits[option.label] = line.single.value;
  }
  return ScreenChoices(digits: digits, extras: _extras(printed, digits));
}

/// The choices the **terminal** added under the agent's own — `Type something.`,
/// `Chat about this`.
///
/// Read rather than invented (label verbatim, digit as printed), and taken only where they
/// follow the agent's options without a gap, so another numbered line cannot become a button.
List<UserQuestionOption> _extras(Map<String, String> printed, Map<String, String> digits) {
  final taken = digits.values.map(int.tryParse).whereType<int>().toList(growable: false);
  if (taken.isEmpty) return const [];
  final byDigit = {
    for (final entry in printed.entries)
      if (int.tryParse(entry.value) != null) int.parse(entry.value): entry.key,
  };
  final extras = <UserQuestionOption>[];
  var next = taken.reduce((a, b) => a > b ? a : b) + 1;
  for (var label = byDigit[next]; label != null; label = byDigit[next]) {
    extras.add(UserQuestionOption(label: label, key: '$next'));
    next++;
  }
  return extras;
}

/// What a screen offers: the agent's own options with the digit each was printed under, and
/// the terminal's own choices beside them.
class ScreenChoices {
  const ScreenChoices({required this.digits, required this.extras});

  static const none = ScreenChoices(digits: {}, extras: []);

  /// Digit by option label, for the options the agent itself wrote.
  final Map<String, String> digits;

  /// The terminal's own choices, in the order it printed them.
  final List<UserQuestionOption> extras;

  /// Nothing here can be answered — the two signals did not agree.
  bool get isEmpty => digits.isEmpty;
}

/// Whether the screen has [text] on a line of its own — allowing for the pane edge having cut
/// it short. What it answers is "is the terminal still showing this", which is how the phone
/// tells a prompt it has already named from one it has not.
bool screenShows(String? screen, String text) =>
    screen != null &&
    screen.split('\n').any((line) => _says(line.trim(), text));

/// `❯ 1. Label`, or `  2. Label` — the marker on the highlighted row is part of the screen,
/// not part of the label.
final _option = RegExp(r'^\s*[>❯›]?\s*(\d+)\.\s+(.+)$');

/// Whether a line of screen is [text] — allowing for the pane edge having cut it short.
///
/// A prefix only counts from six characters, so a narrow pane cannot make two different
/// options look like the same one.
bool _says(String line, String text) =>
    line == text || (line.length >= 6 && text.startsWith(line));
