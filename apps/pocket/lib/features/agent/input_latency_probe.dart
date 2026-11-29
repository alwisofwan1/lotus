import 'dart:async';

import '../../data/output_buffer.dart';
import '../../models/host_id.dart';

/// How long typing takes to come back — counting, not fixing.
///
/// `input.post` is one `POST /m/cell/:id/input`, send to answer; `input.echo` is the first
/// unanswered key to the first bytes printed after it. Read on a quiet pane, and the
/// emulator's own replies (cursor reports, focus) start no clock.
class InputLatencyProbe {
  InputLatencyProbe(this.buffer, this.cell) {
    _chunks = buffer.writes.listen((_) => _echoed());
  }

  final OutputBuffer buffer;
  final CellRef cell;

  final Stopwatch _clock = Stopwatch()..start();
  late final StreamSubscription<String> _chunks;

  /// When the oldest key without an echo was pressed. Null when nothing is waiting.
  int? _pressedAt;

  static final RegExp _report = RegExp(r'^\x1b(\[[\d;?>$]*[RcyIO]|[\]P])');

  /// A key left for the pane. Answers [data] so it reads inline at the call site.
  String pressed(String data) {
    if (_pressedAt == null && !_report.hasMatch(data)) {
      _pressedAt = _clock.elapsedMilliseconds;
    }
    return data;
  }

  /// [send], timed.
  Future<void> Function(String) timed(Future<void> Function(String) send) =>
      (data) async {
        final start = _clock.elapsedMilliseconds;
        await send(data);
        _record('input.post', _clock.elapsedMilliseconds - start, data.length);
      };

  void _echoed() {
    final at = _pressedAt;
    if (at == null || buffer.watching != cell) return;
    _pressedAt = null;
    _record('input.echo', _clock.elapsedMilliseconds - at, null);
  }

  void _record(String metric, int ms, int? bytes) => buffer.measurements.record(
    metric,
    ms,
    labels: {'paneId': cell.paneId, 'bytes': ?bytes?.toString()},
  );

  void dispose() => _chunks.cancel();
}
