import 'chat_transcript.dart';
import 'pending_dispatch.dart';
import 'turn_progress.dart';

/// What Chat actually draws, once grouping and separators have been decided.
///
/// A pure function over the transcript: where a day starts, where a turn's progress sits,
/// what ends the list. [ChatTranscript] owns what a *line* is; this owns what a *row* is.
sealed class ChatRow {
  const ChatRow();
}

/// The transcript reaches as far back as the host keeps, and no further.
///
/// Drawn only at the ring's cap, never below it: a shorter history means nothing was
/// dropped, and announcing a limit that is not being hit reads as an apology for a
/// problem that does not exist.
class HistoryEdgeRow extends ChatRow {
  const HistoryEdgeRow(this.entries);

  final int entries;
}

/// Space between two turns — the only thing that separates them.
///
/// A break, not a container: wrapping a turn in one row would defeat `ListView.builder`
/// laziness. Space rather than a rule, as the screen allows two colours and no decoration.
class TurnBreakRow extends ChatRow {
  const TurnBreakRow();
}

/// `TODAY`, `YESTERDAY`, `7 AUG` — between turns that fall on different days.
class DayBreakRow extends ChatRow {
  const DayBreakRow(this.at);

  final DateTime at;
}

/// One line, drawn as its own kind decides.
class LineRow extends ChatRow {
  const LineRow(this.item, {this.answer = false});

  final ChatItem item;

  /// The last reply of its turn: the one that keeps Copy and Quote in view.
  final bool answer;
}

/// Something the operator said that the host has not echoed back yet.
class PendingRow extends ChatRow {
  const PendingRow(this.pending);

  final PendingDispatch pending;
}

/// The agent is working, and this says so at the end of the transcript.
///
/// The header's activity phrase is far from the eye reading the tail; answered with
/// motion and mono rather than colour.
class LiveRow extends ChatRow {
  const LiveRow(this.text);

  final String text;
}

/// The turn in progress: one line saying what the agent does now, right under the prompt.
class ProgressRow extends ChatRow {
  const ProgressRow(this.turnId, this.progress);

  final String turnId;
  final TurnProgress progress;
}

/// A finished turn's work, folded into `Worked for 3m 10s ›`.
class SummaryRow extends ChatRow {
  const SummaryRow(this.turnId, this.progress);

  final String turnId;
  final TurnProgress progress;
}

/// The last turn's facts line, the link to its changes.
class ResultRow extends ChatRow {
  const ResultRow();
}

class ChatLayout {
  ChatLayout(this.rows) : keys = _keysOf(rows) {
    for (var i = 0; i < keys.length; i++) {
      _index[keys[i]] = i;
    }
  }

  final List<ChatRow> rows;

  /// One stable id per row, parallel to [rows]. A row keeps its id when older history is
  /// paged in above it, so its state (an open reply, a table scrolled sideways) stays with it.
  final List<String> keys;

  final Map<String, int> _index = {};

  /// Where the row with this id sits now; null once it is gone.
  int? indexOf(String key) => _index[key];

  factory ChatLayout.of(
    ChatTranscript transcript, {
    int? historyEdgeAt,
    List<PendingDispatch> pending = const [],
    String? live,
    Map<String, TurnProgress> progress = const {},
    bool working = false,
    bool ending = false,
  }) {
    final rows = <ChatRow>[];
    if (historyEdgeAt != null) rows.add(HistoryEdgeRow(historyEdgeAt));

    final placed = <String>{};
    void place(String? turnId) {
      if (turnId == null || !placed.add(turnId)) return;
      final row = _progressRow(turnId, progress[turnId], working: working);
      if (row != null) rows.add(row);
    }

    DateTime? day;
    String? turn;
    for (final item in transcript.items.where(_shown)) {
      // The prompt ends where anything else of its turn begins, or where the next turn does.
      if (item.kind != ChatLine.prompt || item.turnId != turn) place(turn);
      final dayChanged = day == null || !_sameDay(day, item.timestamp);
      if (dayChanged) {
        rows.add(DayBreakRow(item.timestamp));
        day = item.timestamp;
      }
      // Only between two named turns, and never beside a day break that already separates them.
      if (turn != null && item.turnId != null && item.turnId != turn && !dayChanged) {
        rows.add(const TurnBreakRow());
      }
      turn = item.turnId ?? turn;
      rows.add(LineRow(item));
    }
    place(turn);
    _markAnswers(rows);

    for (final dispatch in pending) {
      rows.add(PendingRow(dispatch));
    }
    // A turn the transcript has no line for yet still says it is running.
    for (final e in progress.entries) {
      if (e.value.took == null) place(e.key);
    }
    if (ending) rows.add(const ResultRow());
    if (!rows.any((r) => r is ProgressRow) && live != null && live.trim().isNotEmpty) {
      rows.add(LiveRow(live.trim()));
    }
    return ChatLayout(rows);
  }

  static ChatRow? _progressRow(String turnId, TurnProgress? p, {required bool working}) {
    if (p == null) return null;
    if (p.took == null && p.steps.isNotEmpty) return working ? ProgressRow(turnId, p) : null;
    return p.took != null && p.count > 0 ? SummaryRow(turnId, p) : null;
  }

  /// A reply is its turn's answer when no later reply of the same turn follows it before
  /// the next prompt or turn. One pass from the end: [seen] is the turn whose later reply
  /// has already been met, and anything that ends a turn clears it.
  static void _markAnswers(List<ChatRow> rows) {
    String? seen;
    var met = false;
    for (var i = rows.length - 1; i >= 0; i--) {
      final row = rows[i];
      if (row is TurnBreakRow || row is DayBreakRow) {
        met = false;
        continue;
      }
      if (row is! LineRow) continue;
      final item = row.item;
      if (item.kind == ChatLine.prompt) {
        met = false;
        continue;
      }
      if (met && item.turnId != seen) met = false;
      if (item.kind != ChatLine.prose) continue;
      if (!met) rows[i] = LineRow(item, answer: true);
      met = true;
      seen = item.turnId;
    }
  }

  static List<String> _keysOf(List<ChatRow> rows) {
    final out = List<String>.filled(rows.length, '');
    final used = <String, int>{};
    String unique(String k) {
      final n = used[k] = (used[k] ?? 0) + 1;
      return n == 1 ? k : '$k#$n';
    }

    // From the end, so a break can borrow the id of the row it stands before.
    for (var i = rows.length - 1; i >= 0; i--) {
      final next = i + 1 < rows.length ? out[i + 1] : 'end';
      out[i] = unique(switch (rows[i]) {
        HistoryEdgeRow() => 'edge',
        TurnBreakRow() => 'gap>$next',
        DayBreakRow() => 'day>$next',
        LineRow(:final item) =>
          'line:${item.turnId}:${item.timestamp.microsecondsSinceEpoch}:${item.kind.name}',
        PendingRow(:final pending) => 'pending:${pending.text.hashCode}',
        LiveRow() => 'live',
        ProgressRow(:final turnId) => 'progress:$turnId',
        SummaryRow(:final turnId) => 'summary:$turnId',
        ResultRow() => 'result',
      });
    }
    return out;
  }

  /// Chat is what was said; how the agent got there stays in Terminal.
  static bool _shown(ChatItem item) => item.kind != ChatLine.step && item.kind != ChatLine.thinking;

  static bool _sameDay(DateTime a, DateTime b) =>
      a.year == b.year && a.month == b.month && a.day == b.day;
}
