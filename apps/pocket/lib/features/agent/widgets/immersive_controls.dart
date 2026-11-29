import 'dart:async';

import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/field_glyphs.dart';
import '../../shared/glyphs.dart';
import '../../shared/tactile.dart';
import '../page_mode.dart';
import 'view_switch.dart';

/// Landscape Terminal's controls: `💬 · ⌨ · ⌕ · Sessions · ⤡`, floating top right.
///
/// They fade after [idle] and return on any touch, which is heard, never taken (a [Listener]
/// passes it on). Faded, they ignore pointers. ⌨ stays even with keys live, crossed, to
/// lower the keyboard. [ImmersiveExit] is what the page does when controls leave immersion.
class ImmersiveExits {
  const ImmersiveExits({required this.onChat, required this.onExit});

  final VoidCallback onChat;
  final VoidCallback onExit;
}

class ImmersiveControls extends StatefulWidget {
  const ImmersiveControls({
    required this.child,
    required this.live,
    required this.onChat,
    required this.onFind,
    required this.onExit,
    this.onKeys,
    this.onSessions,
    this.idle = const Duration(seconds: 3),
    super.key,
  });

  /// The terminal, under the controls.
  final Widget child;

  /// Whether keys reach the pane, so ⌨ is drawn crossed.
  final bool live;

  final VoidCallback onChat;
  final VoidCallback onFind;

  /// Leaves immersion; the phone stays turned, and the header comes back.
  final VoidCallback onExit;

  /// Null on a host with nowhere to send keys, which draws no ⌨.
  final VoidCallback? onKeys;

  /// Null when nothing handed the page a Sessions sheet.
  final VoidCallback? onSessions;

  final Duration idle;

  static const double button = 44;

  @override
  State<ImmersiveControls> createState() => _ImmersiveControlsState();
}

class _ImmersiveControlsState extends State<ImmersiveControls> {
  bool _shown = true;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _wake();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _wake() {
    _timer?.cancel();
    _timer = Timer(widget.idle, () {
      if (mounted) setState(() => _shown = false);
    });
    if (!_shown) setState(() => _shown = true);
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final on = t.text;

    return Listener(
      behavior: HitTestBehavior.translucent,
      onPointerDown: (_) => _wake(),
      child: Stack(
        children: [
          Positioned.fill(child: widget.child),
          Positioned(
            top: 10,
            right: 10,
            child: IgnorePointer(
              ignoring: !_shown,
              child: AnimatedOpacity(
                opacity: _shown ? 1 : 0,
                duration: const Duration(milliseconds: 220),
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: t.raise2.withValues(alpha: 0.92),
                    borderRadius: context.shape.radius(ShapeRole.field),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(4),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        // The header's flip key, so Chat is reached the same way turned.
                        ViewSwitch(shown: AgentSurface.terminal, onShow: (_) => widget.onChat()),
                        if (widget.onKeys case final onKeys?)
                          _button(t, widget.live ? 'Lower keyboard' : 'Type to session', onKeys,
                              KeyboardGlyph(color: on, size: 17, crossed: widget.live),
                              on: widget.live),
                        _button(t, 'Find in output', widget.onFind, SearchGlyph(color: on, size: 17)),
                        if (widget.onSessions case final onSessions?)
                          _button(t, 'Sessions', onSessions, SessionsGlyph(color: on, size: 17)),
                        _button(t, 'Leave full screen', widget.onExit,
                            ExpandGlyph(color: on, direction: ExpandDirection.into, size: 16)),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _button(AppTokens t, String label, VoidCallback onTap, Widget child, {bool on = false}) =>
      Semantics(
        button: true,
        toggled: on ? true : null,
        label: label,
        excludeSemantics: true,
        child: Material(
          color: on ? t.keyHi : Colors.transparent,
          borderRadius: context.shape.radius(ShapeRole.chip),
          child: InkWell(
            borderRadius: context.shape.radius(ShapeRole.chip),
            onTap: () {
              Tactile.chose();
              onTap();
            },
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                minWidth: ImmersiveControls.button,
                minHeight: ImmersiveControls.button,
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: Center(widthFactor: 1, child: child),
              ),
            ),
          ),
        ),
      );
}
