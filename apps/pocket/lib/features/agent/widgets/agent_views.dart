import 'package:flutter/material.dart';

import '../page_mode.dart';

/// Chat and Terminal as siblings: one shown, the other kept, the new one fading in on top.
///
/// An `IndexedStack` that can fade: the view left behind stays mounted (Offstage after the
/// fade) so scroll, zoom and emulator state survive. No slide; instant under reduce-motion.
class AgentViews extends StatefulWidget {
  const AgentViews({required this.shown, required this.chat, required this.terminal, super.key});

  final AgentSurface shown;
  final Widget chat;

  /// Built by the owner only once Terminal has been opened, so a page that never opens
  /// it never lays out an emulator.
  final Widget terminal;

  static const Duration fade = Duration(milliseconds: 180);

  @override
  State<AgentViews> createState() => _AgentViewsState();
}

class _AgentViewsState extends State<AgentViews> with SingleTickerProviderStateMixin {
  /// 0 is Chat, 1 is Terminal.
  late final AnimationController _toTerminal = AnimationController(
    vsync: this,
    duration: AgentViews.fade,
    value: widget.shown == AgentSurface.terminal ? 1 : 0,
  );

  late final Animation<double> _eased =
      CurvedAnimation(parent: _toTerminal, curve: Curves.easeOutQuart);

  @override
  void didUpdateWidget(AgentViews old) {
    super.didUpdateWidget(old);
    if (old.shown == widget.shown) return;
    final target = widget.shown == AgentSurface.terminal ? 1.0 : 0.0;
    if (MediaQuery.disableAnimationsOf(context)) {
      _toTerminal.value = target;
    } else {
      _toTerminal.animateTo(target);
    }
  }

  @override
  void dispose() {
    _toTerminal.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: _eased,
        builder: (context, _) {
          final v = _eased.value;
          final onTerminal = widget.shown == AgentSurface.terminal;
          // The incoming view fades in **over** the outgoing one, which stays opaque until
          // it is covered: two half-transparent pages blended paper and ink into grey.
          final chat = _layer(AgentSurface.chat, widget.chat,
              opacity: onTerminal ? (v >= 0.999 ? 0 : 1) : 1 - v, target: !onTerminal);
          final terminal = _layer(AgentSurface.terminal, widget.terminal,
              opacity: onTerminal ? v : (v <= 0.001 ? 0 : 1), target: onTerminal);
          return Stack(fit: StackFit.expand, children: onTerminal ? [chat, terminal] : [terminal, chat]);
        },
      );

  /// Keyed so the two layers keep their elements — and so their state — whichever one
  /// is on top. Only the view being shown takes touches or reaches the screen reader,
  /// even mid-fade.
  Widget _layer(AgentSurface which, Widget child, {required double opacity, required bool target}) =>
      Offstage(
        key: ValueKey(which),
        offstage: opacity <= 0.001,
        child: IgnorePointer(
          ignoring: !target,
          child: ExcludeSemantics(
            excluding: !target,
            child: Opacity(opacity: opacity.clamp(0.0, 1.0), child: child),
          ),
        ),
      );
}
