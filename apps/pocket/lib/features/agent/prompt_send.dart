import '../../models/runner_family.dart';

/// The writes that put [text] into a pane's prompt and submit it, in order. Enter is its
/// own write: a TUI keeps a burst with a newline in it as an unsent paste. Several lines
/// go as one bracketed paste when the pane asked for it, or a shell runs each on arrival.
List<String> promptWrites(String text, {required bool bracketed}) {
  final body = text.replaceAll('\r\n', '\n').trimRight();
  if (body.trim().isEmpty) return const [];
  if (!body.contains('\n')) return [body, '\r'];
  return [bracketed ? '\x1b[200~$body\x1b[201~' : body.replaceAll('\n', '\r'), '\r'];
}

/// How many of the pane's bottom rows the prompt box may cover: the agent's own input
/// area, which the box stands in for. Zero for a runner whose layout is unknown, so a
/// box never hides output nobody measured.
/// Claude: a separator, the prompt, a separator, two status lines, and the blank line
/// above them that absorbs the grid's half-row offset. Measured on a phone, 2026-11-30.
int promptRows(String? provider) => RunnerFamily.of(provider).isClaudeFamily ? 6 : 0;
