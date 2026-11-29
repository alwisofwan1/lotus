import 'dart:async';

import 'package:flutter/material.dart';

import '../features/splash/splash_screen.dart';

/// Holds [SplashScreen] up for one bounded moment, then hands over.
/// Takes a duration, not a `Future`: boot is already finished before `runApp`, and waiting on
/// the sockets would put the first frame behind the slowest machine (R-11).
/// [hold] is the bloom plus a beat. Lives in `app/` because it is timing and routing.
class SplashGate extends StatefulWidget {
  const SplashGate({
    required this.builder,
    required this.line,
    this.hold = defaultHold,
    super.key,
  });

  /// 820 ms: the eight staggered petals and the core finish at 760 ms, and the
  /// wordmark needs the rest. Below ~450 ms a splash reads as a flicker, which is
  /// worse than not having one.
  static const Duration defaultHold = Duration(milliseconds: 820);

  /// Built **once**, when the gate opens — not eagerly behind the splash. The index
  /// subscribes to the fleet when it mounts, and mounting it twice would open that
  /// subscription twice.
  final WidgetBuilder builder;

  /// One short, true, lower-case line — `2 machines · dialing`, `no machine paired`.
  /// Both are known synchronously; see [SplashScreen.line] for why it is never a
  /// percentage.
  final String line;

  final Duration hold;

  @override
  State<SplashGate> createState() => _SplashGateState();
}

class _SplashGateState extends State<SplashGate> {
  bool _open = false;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer(widget.hold, () {
      if (mounted) setState(() => _open = true);
    });
  }

  @override
  void dispose() {
    // A timer that outlives its widget calls `setState` on a dead element, and on the
    // launch path that lands as a crash on the only screen there is.
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedSwitcher(
        // A cross-fade, not a push. Both sides stand on the same `bg`, so only the ink
        // moves — which reads as one room rather than two pages.
        duration: const Duration(milliseconds: 220),
        switchInCurve: Curves.easeInOut,
        switchOutCurve: Curves.easeInOut,
        child: _open
            ? KeyedSubtree(key: const ValueKey('beyond'), child: widget.builder(context))
            : SplashScreen(key: const ValueKey('splash'), line: widget.line),
      );
}
