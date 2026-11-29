import 'package:flutter/material.dart';

import '../../app/theme/theme.dart';
import '../shared/lotus_mark.dart';

/// The first frame Flutter draws, on the colour the OS launch window already holds, so the
/// handover is invisible. Draws three things and decides nothing: duration and [line] belong to
/// `SplashGate`. The mark blooms and then stops, because stillness cues that the next screen is
/// about to arrive.
class SplashScreen extends StatefulWidget {
  const SplashScreen({required this.line, super.key});

  /// One short, lower-case, true sentence about what is happening — `reading
  /// keychain`, `2 machines · dialing`. Never a percentage and never `Loading…`: this
  /// app has a Diagnostics screen because it refuses to hide state, and a splash that
  /// invented progress would contradict the whole discipline.
  final String line;

  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen> with SingleTickerProviderStateMixin {
  /// 760 ms covers the eight staggered petals (610 ms) plus the core.
  static const Duration _bloom = Duration(milliseconds: 760);

  /// The mark starts half open and at the size the system just drew it: Android's platform splash
  /// holds the same icon at roughly 116 dp, and blooming from nothing at 74 dp reads as the logo
  /// collapsing and reopening. Starting at 0.55 keeps a gesture without restarting one.
  static const double _handover = 0.55;

  /// Matches what the platform splash draws, so the mark does not change size across
  /// the handover. Measured off the recording, not taken from a spec.
  static const double _markSize = 116;

  /// How far below the screen's centre the wordmark sits: half the mark, a 22 dp gap,
  /// and half the wordmark's own line. Written as a number because the mark's position
  /// is now fixed to the centre and must not depend on what is drawn beneath it.
  static const double _wordmarkDrop = _markSize / 2 + 22 + 14;

  late final AnimationController _c = AnimationController(vsync: this, duration: _bloom);

  @override
  void initState() {
    super.initState();
    // Drawn already open when the OS says animations are off. There is no slow
    // variant: half a gesture on a screen whose job is to cover a gap makes the gap
    // feel longer, not shorter.
    if (WidgetsBinding.instance.platformDispatcher.accessibilityFeatures.disableAnimations) {
      _c.value = 1;
    } else {
      _c.forward(from: _handover);
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Scaffold(
      backgroundColor: t.bg,
      body: Stack(
        children: [
          // The mark is centred on the screen and the wordmark hung off that centre. A `Column` would
          // push the mark up ~22 dp and double-expose against the platform splash icon, which is dead centre.
          Center(
            child: AnimatedBuilder(
              animation: _c,
              builder: (_, _) => LotusMark(
                color: t.text.withValues(alpha: 0.82),
                size: _markSize,
                bloom: _c.value,
              ),
            ),
          ),
          Center(
            child: Transform.translate(
              offset: const Offset(0, _wordmarkDrop),
              child: _wordmark(t),
            ),
          ),
          Positioned(
            left: 0,
            right: 0,
            bottom: 52,
            child: Text(
              widget.line,
              textAlign: TextAlign.center,
              style: t.mono.copyWith(
                fontSize: 10,
                letterSpacing: 1.3,
                // `faint` is ornament-only for text, but this is the one place the
                // rule is met from the other side: the line is a whisper by intent,
                // and `muted` is the floor for anything genuinely readable.
                color: t.muted,
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Arrives last, and is the only thing on this screen that moves in a straight
  /// line — 6 px up as it fades in, once the petals have settled.
  Widget _wordmark(AppTokens t) {
    final entry = CurvedAnimation(
      parent: _c,
      curve: const Interval(0.82, 1, curve: Curves.easeOut),
    );

    return AnimatedBuilder(
      animation: entry,
      builder: (_, child) => Opacity(
        opacity: entry.value,
        child: Transform.translate(offset: Offset(0, 6 * (1 - entry.value)), child: child),
      ),
      child: Text(
        'LOTUS',
        style: t.serif.copyWith(
          fontSize: 21,
          fontWeight: FontWeight.w500,
          letterSpacing: 6.3,
          color: t.text.withValues(alpha: 0.92),
        ),
      ),
    );
  }
}
