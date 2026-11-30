import 'package:flutter/widgets.dart';

/// A pinch steps the text size: re-laid out, so it stays sharp, and the grid follows.
/// A [Listener], not a recognizer, so it joins no gesture arena and steals no drag.
class PinchToSize extends StatefulWidget {
  const PinchToSize({required this.onStep, required this.child, super.key});

  /// +1 for bigger, -1 for smaller.
  final ValueChanged<int> onStep;
  final Widget child;

  @override
  State<PinchToSize> createState() => _PinchToSizeState();
}

class _PinchToSizeState extends State<PinchToSize> {
  /// How far the fingers must spread (or close) for one step.
  static const _ratio = 1.25;

  final Map<int, Offset> _down = {};
  double? _base;

  double? get _span {
    if (_down.length != 2) return null;
    final points = _down.values.toList();
    return (points[0] - points[1]).distance;
  }

  void _move(PointerEvent e) {
    if (!_down.containsKey(e.pointer)) return;
    _down[e.pointer] = e.position;
    final span = _span;
    final base = _base;
    if (span == null || base == null || base <= 0) return;
    if (span / base >= _ratio) {
      widget.onStep(1);
      _base = span;
    } else if (span / base <= 1 / _ratio) {
      widget.onStep(-1);
      _base = span;
    }
  }

  void _up(PointerEvent e) {
    _down.remove(e.pointer);
    _base = _span;
  }

  @override
  Widget build(BuildContext context) => Listener(
    onPointerDown: (e) {
      _down[e.pointer] = e.position;
      _base = _span;
    },
    onPointerMove: _move,
    onPointerUp: _up,
    onPointerCancel: _up,
    child: widget.child,
  );
}
