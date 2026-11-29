import 'package:flutter/material.dart';

/// Two steps of one sheet swapped on a shared horizontal axis while its height glides.
/// Not an `AnimatedSwitcher`: its `Stack` snaps to the larger height and cross-fades both steps
/// legibly. Here the leaving step leaves layout; reduce-motion collapses it to a cut.
class SheetSteps extends StatefulWidget {
  const SheetSteps({required this.depth, required this.child, super.key});

  /// How deep into the sheet this step is: `0` is the list, `1` is what it opened.
  ///
  /// The number, not a boolean, because it is also the direction: deeper means the
  /// arriving step comes from the right, shallower means it comes from the left, and a
  /// sheet that ever grows a third step needs no new argument to keep reading correctly.
  final int depth;

  /// The step to draw at [depth]. Rebuilt freely — only a change of [depth] animates.
  final Widget child;

  @override
  State<SheetSteps> createState() => _SheetStepsState();
}

/// Long enough for ~300px of height to read as travel; short enough to stay a gesture.
const Duration _kDeeper = Duration(milliseconds: 300);
const Duration _kBack = Duration(milliseconds: 250);

/// Material's emphasized-decelerate: leaves fast, lands soft. Used for the height and
/// the arriving step alike, so nothing settles ahead of anything else.
const Curve _kArrive = Cubic(0.05, 0.7, 0.1, 1.0);

/// The leaving step's opacity, spent in the first third and then out of the way.
const Interval _kLeaveFade = Interval(0.0, 0.35, curve: Curves.easeIn);

/// The arriving step's opacity, starting just before the other has finished.
const Interval _kArriveFade = Interval(0.25, 0.9, curve: Curves.easeOut);

const double _kTravel = 28;

class _SheetStepsState extends State<SheetSteps> with SingleTickerProviderStateMixin {
  /// One controller, one meaning: 0 is *the swap has just begun*, 1 is *settled*. It
  /// rests at 1, so the first build draws the step plainly with no animation to undo.
  late final AnimationController _swap = AnimationController(
    vsync: this,
    duration: _kDeeper,
    value: 1,
  )..addStatusListener(_onSettled);

  /// The step being left: painted, but no longer part of layout.
  Widget? _leaving;

  /// The height that step had while it was the one on screen. Measured rather than
  /// assumed, because it is the whole point — see the class comment.
  double? _leavingHeight;

  bool _deeper = true;

  /// Two alternating anchors, as global keys: a swap reparents the leaving step into a positioned
  /// slot, and a `GlobalKey` keeps its `State` and scroll offset instead of rebuilding it.
  final List<GlobalKey> _slots = [
    GlobalKey(debugLabel: 'sheet-step-a'),
    GlobalKey(debugLabel: 'sheet-step-b'),
  ];
  int _slot = 0;
  int _leavingSlot = 1;

  void _onSettled(AnimationStatus status) {
    if (!mounted || status != AnimationStatus.completed || _leaving == null) return;
    // Dropped only once it is invisible *and* the height has arrived; keeping it a frame
    // longer costs nothing, dropping it early would show the sheet without its floor.
    setState(() {
      _leaving = null;
      _leavingHeight = null;
    });
  }

  @override
  void didUpdateWidget(SheetSteps old) {
    super.didUpdateWidget(old);
    if (old.depth == widget.depth) return;

    _deeper = widget.depth > old.depth;

    if (_cut) {
      // A cut has nothing travelling, so there is no leaving step to keep on screen —
      // and clearing it here rather than from the controller's status is what stops a
      // zero-duration swap from calling `setState` inside this very build.
      _leaving = null;
      _leavingHeight = null;
      _swap.value = 1;
      return;
    }

    final box = _slots[_slot].currentContext?.findRenderObject() as RenderBox?;
    _leaving = old.child;
    // `hasSize` is the honest guard: an unlaid-out box has no size to keep, and a
    // guessed one would put the leaving step at a height it never had.
    _leavingHeight = box != null && box.hasSize ? box.size.height : null;
    _leavingSlot = _slot;
    _slot = 1 - _slot;
    _swap
      ..duration = _duration
      ..forward(from: 0);
  }

  /// Whether the OS has asked for no motion. Read per swap rather than cached: the
  /// setting can change while a sheet is open.
  bool get _cut => MediaQuery.disableAnimationsOf(context);

  Duration get _duration => _deeper ? _kDeeper : _kBack;

  @override
  void dispose() {
    _swap.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final leaving = _leaving;
    final leavingHeight = _leavingHeight;

    final steps = Stack(
        alignment: Alignment.topCenter,
        children: [
          // Positioned, so it no longer votes on the sheet's height — and dropped
          // entirely when it could not be measured, which is safer than handing a
          // scrolling step an unbounded box.
          if (leaving != null && leavingHeight != null)
            Positioned(
              top: 0,
              left: 0,
              right: 0,
              height: leavingHeight,
              child: IgnorePointer(
              child: _leave(KeyedSubtree(key: _slots[_leavingSlot], child: leaving)),
            ),
            ),
        _arrive(KeyedSubtree(key: _slots[_slot], child: widget.child)),
      ],
    );

    // No `AnimatedSize` at all under reduce-motion, rather than one with a zero duration:
    // `RenderAnimatedSize` restarts its own controller from inside `performLayout`, and a
    // zero duration completes there and then — re-dirtying the render object mid-layout,
    // which the framework asserts on. A cut needs no animator anyway.
    if (_cut) return steps;

    return AnimatedSize(
      duration: _duration,
      curve: _kArrive,
      // Top-aligned so the grip and the first line stay put while the floor moves. The
      // clip is what turns the leaving step's extra height into something the sheet
      // closes over, rather than overflow.
      alignment: Alignment.topCenter,
      child: steps,
    );
  }

  /// Fades out early and drifts *against* the arrival, so the pair reads as one shove.
  Widget _leave(Widget child) => AnimatedBuilder(
        animation: _swap,
        builder: (context, _) {
          final t = _kLeaveFade.transform(_swap.value);
          return Opacity(
            opacity: 1 - t,
            child: Transform.translate(
              // Shorter travel than the arrival: the step that is going has less to say
              // about where the operator is heading.
              offset: Offset(t * (_deeper ? -_kTravel * 0.7 : _kTravel * 0.7), 0),
              child: child,
            ),
          );
        },
      );

  Widget _arrive(Widget child) => AnimatedBuilder(
        animation: _swap,
        builder: (context, _) {
          final slide = _kArrive.transform(_swap.value);
          return Opacity(
            opacity: _kArriveFade.transform(_swap.value),
            child: Transform.translate(
              offset: Offset((1 - slide) * (_deeper ? _kTravel : -_kTravel), 0),
              child: child,
            ),
          );
        },
      );
}
