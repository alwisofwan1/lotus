import 'dart:async';

/// Scroll reports to the PTY, up to [inFlight] requests at once.
///
/// `KeyOutbox` waits for each answer, so a drag moved the screen once per round trip
/// (~100 ms to a VPS, measured 2026-11-30). Wheel reports do not need that order.
class WheelLane {
  WheelLane(this.send, {this.inFlight = 3});

  final Future<void> Function(String data) send;
  final int inFlight;

  final StringBuffer _pending = StringBuffer();
  int _running = 0;
  bool _disposed = false;

  void add(String data) {
    if (_disposed || data.isEmpty) return;
    _pending.write(data);
    _pump();
  }

  void _pump() {
    while (_running < inFlight && _pending.isNotEmpty && !_disposed) {
      final batch = _pending.toString();
      _pending.clear();
      _running++;
      unawaited(
        send(batch).catchError((_) {}).whenComplete(() {
          _running--;
          _pump();
        }),
      );
    }
  }

  void dispose() {
    _disposed = true;
    _pending.clear();
  }
}
