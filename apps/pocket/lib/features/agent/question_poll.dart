import 'dart:async';

import '../../data/live_conversation.dart';
import '../../models/conversation.dart';
import '../../models/host_id.dart';

/// Reads a cell again while it is holding a question nobody has answered yet.
///
/// Nothing pushes when a question ends at the keyboard or with Esc, so the card would
/// stay until a pull to refresh. Narrow polling as the stand-in for a push: only while a
/// card is on screen, and it gives up after [_limit].
class QuestionPoll {
  QuestionPoll({
    required LiveConversation live,
    required this.ref,
    required this.reload,
    this.hostAwaiting,
    this.every = const Duration(seconds: 3),
  }) : _live = live {
    _live.addListener(_check);
    _check();
  }

  final LiveConversation _live;
  final CellRef ref;

  /// Re-reads the cell. Awaited, so a slow read cannot stack up behind itself.
  final Future<void> Function() reload;

    /// Whether the **host** still says this cell is holding a question.
    ///
    /// Local turns alone stop the poll one read before the host has written its own record,
    /// leaving `/permission` stuck `awaiting: true`. Both sides must agree before giving up;
    /// null means "no second opinion".
  final bool Function()? hostAwaiting;

  final Duration every;

  /// A question nobody answers is not a reason to keep asking the host all day. Two minutes
  /// is long enough to cover a person walking back to their desk; past that, pull to refresh.
  static const int _limit = 40;

  Timer? _timer;
  int _reads = 0;
  bool _reading = false;

  void dispose() {
    _live.removeListener(_check);
    _stop();
  }

  /// Whether anyone still thinks a question is open — this app, or the host.
  bool get _asking {
    final open = _live.turnsFor(ref).any(
          (t) => t.parts.any((p) => p is QuestionPart && p.isOpen),
        );
    return open || (hostAwaiting?.call() ?? false);
  }

  void syncHostState() => _check();

  void _check() {
    if (!_asking) return _stop();
    if (_timer != null || _reads >= _limit) return;
    _timer = Timer.periodic(every, (_) => _tick());
  }

  Future<void> _tick() async {
    if (_reading) return;
    // Checked on the tick and not only on a notification: nothing on the wire announces a
    // question ending, which is this class's reason for existing — so the host agreeing is
    // something only the next read can discover.
    if (!_asking) return _stop();
    if (_reads >= _limit) return _stop();
    _reads++;
    _reading = true;
    try {
      await reload();
    } finally {
      _reading = false;
    }
  }

  void _stop() {
    _timer?.cancel();
    _timer = null;
    // The count is not reset: it bounds this page's whole visit, so a question that keeps
    // being asked and refused cannot restart the clock each time.
  }
}
