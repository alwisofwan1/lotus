import 'dart:async';

import '../../data/live_conversation.dart';
import '../../models/host_id.dart';

/// Re-reads a cell once when the host says its live lane lost frames for it.
///
/// Only on the edge into a gap: a read that could not clear it must not loop.
class GapRepair {
  GapRepair({required this._live, required this.ref, required this.reload}) {
    _live.addListener(_check);
    _check();
  }

  final LiveConversation _live;
  final CellRef ref;
  final Future<void> Function() reload;
  bool _gap = false;

  void dispose() => _live.removeListener(_check);

  void _check() {
    final rising = _live.hasGap(ref) && !_gap;
    // Set first: a reload that seeds at once re-enters here before it returns.
    _gap = _live.hasGap(ref);
    if (rising) unawaited(reload());
  }
}
