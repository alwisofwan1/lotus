import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// Why a pager page has no agent behind it any more.
enum GoneReason {
  /// The host still answers; the agent is not in its list.
  closedElsewhere,

  /// This phone was unpaired from the host, so all of its agents left.
  unpaired,
}

/// Stands in for an agent that left the fleet while the pager was open.
///
/// Kept as a page rather than skipped, so the pager never slides to another agent under
/// the thumb. When it was the page in front, it goes back on its own unless touched.
class GonePage extends StatefulWidget {
  const GonePage({
    required this.agent,
    required this.agentType,
    required this.machine,
    required this.reason,
    required this.countdown,
    required this.canSwipe,
    required this.onBack,
    super.key,
  });

  static const Duration countdownFor = Duration(milliseconds: 2500);

  /// Null when the pager opened with nothing to show.
  final String? agent;
  final String? agentType;
  final String machine;
  final GoneReason reason;

  /// Go back on its own after [countdownFor].
  final bool countdown;

  /// Other pages remain, so a touch offers the swipe instead.
  final bool canSwipe;
  final VoidCallback onBack;

  @override
  State<GonePage> createState() => _GonePageState();
}

class _GonePageState extends State<GonePage> with SingleTickerProviderStateMixin {
  late final AnimationController _clock;
  bool _held = false;

  @override
  void initState() {
    super.initState();
    _clock = AnimationController(vsync: this, duration: GonePage.countdownFor)
      ..addStatusListener((status) {
        if (status == AnimationStatus.completed) widget.onBack();
      });
    if (widget.countdown) _clock.forward();
  }

  @override
  void dispose() {
    _clock.dispose();
    super.dispose();
  }

  void _hold() {
    if (_held) return;
    _clock.stop();
    setState(() => _held = true);
  }

  bool get _counting => widget.countdown && !_held;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final agent = widget.agent;
    final who = [?widget.agentType, ?agent].map((s) => s.toUpperCase()).join(' · ');
    final (headline, why) = switch (widget.reason) {
      GoneReason.closedElsewhere => (
          agent == null ? 'This agent was closed' : '$agent was closed',
          'It was closed on ${widget.machine}. Its transcript stays on the machine.',
        ),
      GoneReason.unpaired => (
          '${widget.machine} is not on this phone',
          'This phone was unpaired from ${widget.machine}, so its agents are hidden here.',
        ),
    };

    return Listener(
      behavior: HitTestBehavior.opaque,
      onPointerDown: (_) => _hold(),
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (who.isNotEmpty)
                Text(who, style: t.mono.copyWith(fontSize: 11, letterSpacing: 1.54, color: t.muted)),
              const SizedBox(height: 10),
              Text(
                headline,
                textAlign: TextAlign.center,
                style: t.ui.copyWith(fontSize: 19, fontWeight: FontWeight.w500, color: t.text),
              ),
              const SizedBox(height: 8),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 260),
                child: Text(
                  why,
                  textAlign: TextAlign.center,
                  style: t.ui.copyWith(fontSize: 13.5, height: 1.45, color: t.dim),
                ),
              ),
              const SizedBox(height: 22),
              OutlinedButton(
                onPressed: widget.onBack,
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(0, 44),
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                  backgroundColor: t.raise,
                  side: BorderSide(color: t.lineStrong),
                  shape: const StadiumBorder(),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (_counting) ...[
                      SizedBox.square(
                        dimension: 16,
                        child: AnimatedBuilder(
                          animation: _clock,
                          builder: (context, _) => CircularProgressIndicator(
                            value: 1 - _clock.value,
                            strokeWidth: 2,
                            color: t.dim,
                            backgroundColor: t.line,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                    ],
                    Text('Back to agents', style: t.ui.copyWith(fontSize: 14, color: t.text)),
                  ],
                ),
              ),
              const SizedBox(height: 12),
              SizedBox(
                height: 16,
                child: _held && widget.canSwipe
                    ? Text('Swipe to see the other agents.', style: t.ui.copyWith(fontSize: 12, color: t.muted))
                    : null,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
