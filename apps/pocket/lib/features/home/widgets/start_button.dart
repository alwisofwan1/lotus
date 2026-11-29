import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';

/// The one commit on the summon sheet: this is where an agent is born.
/// Primary-inverted like `send_button.dart`, one centred word. Never colour: warm ink means an
/// agent needs you. Haptic is [Tactile.chose]; the composer's send is what commits the words.
class StartButton extends StatefulWidget {
  const StartButton({
    required this.onStart,
    required this.semanticsLabel,
    this.label = 'Start',
    super.key,
  });

  /// Null when there is nothing to commit.
  /// A dead pill rather than a hidden one, only where the operator stands on something that cannot
  /// be taken (the browse screen's workspace root); the reason is printed under it. Elsewhere an
  /// action a machine cannot do is absent, not disabled.
  final VoidCallback? onStart;

  /// The whole choice, spoken: `Start claude · opus · medium`. The visible label is one
  /// verb, because the chip and the footer already print the rest — but a screen reader
  /// gets one chance to say what this button will do.
  final String semanticsLabel;

  final String label;

  @override
  State<StartButton> createState() => _StartButtonState();
}

const double _kHeight = 52;
const Duration _kPress = Duration(milliseconds: 130);
const Curve _kPressCurve = Curves.easeOutCubic;

/// How much of the app floor washes over the fill while the thumb is down. Deliberately
/// small: it has to read as *the surface answering*, not as a second colour appearing.
const double _kPressWash = 0.07;

class _StartButtonState extends State<StartButton> {
  bool _down = false;

  void _set(bool down) {
    if (_down == down) return;
    setState(() => _down = down);
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Semantics(
      button: true,
      label: widget.semanticsLabel,
      child: ExcludeSemantics(
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTapDown: (_) => widget.onStart == null ? null : _set(true),
          onTapUp: (_) => _set(false),
          onTapCancel: () => _set(false),
          onTap: () {
            final start = widget.onStart;
            if (start == null) return;
            Tactile.chose();
            start();
          },
          child: AnimatedScale(
            scale: _down ? 0.985 : 1,
            duration: _kPress,
            curve: _kPressCurve,
            child: AnimatedContainer(
              duration: _kPress,
              curve: _kPressCurve,
              height: _kHeight,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                // Opaque in both states rather than a translucent overlay: this pill sits
                // on a sheet that is itself translucent, and ink that lets the sheet
                // through would take its press response from whatever happened to be
                // scrolled behind it.
                color: widget.onStart == null
                    ? t.raise
                    : _down
                        ? Color.alphaBlend(t.bg.withValues(alpha: _kPressWash), t.text)
                        : t.text,
                borderRadius: context.shape.radius(ShapeRole.pill),
                // The edge that makes a light shape sit *in* the surface. A dead pill has no
                // edge to press out of anything, so it has none.
                border: Border.all(
                  color: widget.onStart == null ? Colors.transparent : t.bg.withValues(alpha: 0.10),
                ),
              ),
              child: Text(
                widget.label,
                style: t.serif.copyWith(
                  fontSize: 19,
                  fontWeight: FontWeight.w600,
                  color: widget.onStart == null ? t.faint : t.bg,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
