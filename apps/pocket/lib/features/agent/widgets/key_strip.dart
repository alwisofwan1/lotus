import 'dart:async';

import 'package:flutter/material.dart';
import 'package:xterm/xterm.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';

/// The arrows as one strip in the key row: `← drag →` (#342).
///
/// Slide sideways: one ← or → per [step]. Slide up or down: ↑ ↓; the first move picks
/// the axis for the gesture. Tap an end for one press; hold it to repeat, up to [maxRate].
class KeyStrip extends StatefulWidget {
  const KeyStrip({required this.onArrow, this.height = 40, super.key});

  /// One arrow key, for the emulator to encode — it knows the pane's cursor-key mode.
  final ValueChanged<TerminalKey> onArrow;

  final double height;

  /// Thumb travel per arrow.
  static const double step = 14;

  /// The width at each end that means "the arrow on this side" for a tap or a hold.
  static const double end = 36;

  /// The fastest repeat: 20 a second, as the round pad had.
  static const double maxRate = 20;
  static const double _minRate = 6;

  /// Movement before a drag picks its axis.
  static const double _slop = 6;

  @override
  State<KeyStrip> createState() => _KeyStripState();
}

enum _Axis { across, upDown }

class _KeyStripState extends State<KeyStrip> {
  Offset? _start;
  _Axis? _axis;
  double _spent = 0;
  double? _thumb;
  double _width = 0;
  Timer? _repeat;
  TerminalKey? _repeating;
  double _rate = KeyStrip._minRate;

  void _send(TerminalKey key) {
    Tactile.chose();
    widget.onArrow(key);
  }

  void _begin(Offset local) {
    _start ??= local;
    _axis = null;
    _spent = 0;
    _move(local);
  }

  void _move(Offset local) {
    final start = _start;
    if (start == null) return;
    final d = local - start;
    _axis ??= d.distance < KeyStrip._slop
        ? null
        : (d.dx.abs() >= d.dy.abs() ? _Axis.across : _Axis.upDown);
    setState(() => _thumb = local.dx.clamp(0, _width));
    switch (_axis) {
      case null:
        return;
      case _Axis.across:
        _stepAlong(d.dx, TerminalKey.arrowRight, TerminalKey.arrowLeft);
        _holdAtEnd(local.dx);
      case _Axis.upDown:
        _stepAlong(d.dy, TerminalKey.arrowDown, TerminalKey.arrowUp);
    }
  }

  /// One arrow per [KeyStrip.step] of travel since the drag began, in either direction.
  void _stepAlong(double travel, TerminalKey forward, TerminalKey back) {
    while (travel - _spent >= KeyStrip.step) {
      _spent += KeyStrip.step;
      _send(forward);
    }
    while (_spent - travel >= KeyStrip.step) {
      _spent -= KeyStrip.step;
      _send(back);
    }
  }

  /// Held in an end zone, the arrow of that side repeats; leaving the zone stops it.
  void _holdAtEnd(double x) {
    final key = x <= KeyStrip.end
        ? TerminalKey.arrowLeft
        : x >= _width - KeyStrip.end
            ? TerminalKey.arrowRight
            : null;
    if (key == null) return _stopRepeat();
    // Deeper into the end is faster: the outer edge is [KeyStrip.maxRate].
    final depth = key == TerminalKey.arrowLeft ? KeyStrip.end - x : x - (_width - KeyStrip.end);
    final rate = KeyStrip._minRate +
        (KeyStrip.maxRate - KeyStrip._minRate) * (depth / KeyStrip.end).clamp(0.0, 1.0);
    _repeating = key;
    _rate = rate;
    _repeat ??= Timer(Duration(microseconds: (1e6 / rate).round()), _tick);
  }

  void _tick() {
    final key = _repeating;
    if (key == null) {
      _repeat = null;
      return;
    }
    _send(key);
    _repeat = Timer(Duration(microseconds: (1e6 / _rate).round()), _tick);
  }

  void _stopRepeat() {
    _repeat?.cancel();
    _repeat = null;
    _repeating = null;
  }

  void _up() {
    _stopRepeat();
    _start = null;
    _axis = null;
    if (_thumb != null) setState(() => _thumb = null);
  }

  void _tap(Offset local) {
    if (local.dx <= KeyStrip.end) {
      _send(TerminalKey.arrowLeft);
    } else if (local.dx >= _width - KeyStrip.end) {
      _send(TerminalKey.arrowRight);
    }
  }

  @override
  void dispose() {
    _repeat?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final active = _thumb != null;
    final arrow = t.mono.copyWith(fontSize: 13, color: active ? t.text : t.dim);

    return Semantics(
      label: 'Arrow keys, drag to move',
      child: LayoutBuilder(builder: (context, box) {
        _width = box.maxWidth;
        return GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTapUp: (d) => _tap(d.localPosition),
          // Travel counts from where the finger landed: a pan is only recognised past the
          // touch slop, and starting there would swallow the first step.
          onPanDown: (d) => _start = d.localPosition,
          onPanStart: (d) => _begin(d.localPosition),
          onPanUpdate: (d) => _move(d.localPosition),
          onPanEnd: (_) => _up(),
          onPanCancel: _up,
          child: Padding(
            // 2px above and below make the 44 hit box around a 40 cap, as the keys do.
            padding: const EdgeInsets.symmetric(horizontal: 3, vertical: 2),
            child: Container(
              key: const ValueKey('key-strip'),
              height: widget.height,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              decoration: BoxDecoration(
                color: active ? t.keyHi : t.key,
                borderRadius: context.shape.radius(ShapeRole.key),
              ),
              child: Stack(
                alignment: Alignment.center,
                children: [
                  if (!active)
                    Text('drag', style: t.ui.copyWith(fontSize: 11, color: t.muted, letterSpacing: 0.4)),
                  if (_thumb case final x?)
                    Positioned(
                      left: (x - 12 - 11).clamp(0, (_width - 6 - 24 - 22).clamp(0, double.infinity)),
                      child: Container(
                        width: 22,
                        height: 22,
                        decoration: BoxDecoration(shape: BoxShape.circle, color: t.text),
                      ),
                    ),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [Text('←', style: arrow), Text('→', style: arrow)],
                  ),
                ],
              ),
            ),
          ),
        );
      }),
    );
  }
}
