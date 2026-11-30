import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:xterm/xterm.dart';

import '../../../app/theme/theme.dart';
import 'terminal_metrics.dart';

/// The emulator drawn at the phone's own width, scrolled like any other text.
///
/// `autoResize: true` reflows into the viewport: right for line-based output, forbidden
/// for a TUI.
class FlowSurface extends StatefulWidget {
  const FlowSurface({
    required this.terminal,
    required this.controller,
    required this.theme,
    required this.textStyle,
    this.focusLine,
    this.readOnly = true,
    this.focusNode,
    super.key,
  });

  final Terminal terminal;

  /// Passed rather than left to the library's own. Without it a selection still
  /// happens on a long press and **nothing can read it** — which is how this screen
  /// spent months with copy looking impossible (measured 2026-08-10).
  final TerminalController controller;

  /// An absolute buffer row to bring into view — a search hit. Null leaves the view
  /// where `TerminalView` puts it, which is stuck to the bottom.
  final int? focusLine;

  /// Read-first is the posture this screen opens in (ADR-6), not a ceiling — the
  /// operator turns keys on deliberately.
  final bool readOnly;

  /// Held by the owner so turning keys on can take the keyboard without the operator
  /// having to tap the surface as well.
  final FocusNode? focusNode;

  final TerminalTheme theme;
  final TerminalStyle textStyle;

  @override
  State<FlowSurface> createState() => _FlowSurfaceState();
}

class _FlowSurfaceState extends State<FlowSurface> {
  late final _scroll = ScrollController()..addListener(_noteScroll);

  /// The last line of the buffer when the view left the bottom; null while it follows.
  /// The pill counts the lines after it.
  ///
  /// A line, not a count: `buffer.lines.length` stops at `Terminal.maxLines` (4000), but a
  /// line's `index` keeps moving as old lines are trimmed.
  ({Buffer buffer, BufferLine line, int base})? _left;
  int _unread = 0;

  @override
  void initState() {
    super.initState();
    widget.terminal.addListener(_noteOutput);
  }

  @override
  void didUpdateWidget(FlowSurface old) {
    super.didUpdateWidget(old);
    if (old.terminal != widget.terminal) {
      old.terminal.removeListener(_noteOutput);
      widget.terminal.addListener(_noteOutput);
      _left = null;
      _unread = 0;
    }
    if (old.focusLine != widget.focusLine) _follow();
  }

  @override
  void dispose() {
    widget.terminal.removeListener(_noteOutput);
    _scroll.dispose();
    super.dispose();
  }

  /// The same test `RenderTerminal` makes to decide whether it sticks to the bottom, so
  /// the pill and the emulator never disagree about what "following" means.
  void _noteScroll() {
    final p = _scroll.position;
    final following = p.pixels >= p.maxScrollExtent;
    if (following) {
      if (_left == null) return;
      setState(() {
        _left = null;
        _unread = 0;
      });
    } else {
      _left ??= _lastLine();
    }
  }

  /// [base] is what was already counted, carried over when a reflow re-anchors.
  ({Buffer buffer, BufferLine line, int base})? _lastLine([int base = 0]) {
    final buffer = widget.terminal.buffer;
    final lines = buffer.lines;
    return lines.length == 0
        ? null
        : (buffer: buffer, line: lines[lines.length - 1], base: base);
  }

  void _noteOutput() {
    var left = _left;
    if (left == null || !mounted) return;
    final buffer = widget.terminal.buffer;
    if (!left.line.attached && buffer == left.buffer) {
      left = _left = _lastLine(_unread);
      if (left == null) return;
    }
    final unread = buffer != left.buffer
        ? 0
        : left.base + buffer.lines.length - 1 - left.line.index;
    if (unread == _unread) return;
    // `autoResize` resizes the emulator from inside layout, and a resize notifies too —
    // a rebuild asked for then is an assertion, so it waits for the frame to end.
    if (SchedulerBinding.instance.schedulerPhase == SchedulerPhase.persistentCallbacks) {
      SchedulerBinding.instance.addPostFrameCallback((_) => _noteOutput());
      return;
    }
    setState(() => _unread = unread);
  }

  /// Back to the bottom; `RenderTerminal` sees the offset at the end and follows again.
  void _latest() {
    if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
  }

  /// Brings the current match into view.
  ///
  /// `TerminalView`'s scroll is linear in buffer lines: one line is
  /// `maxScrollExtent / (lines - viewHeight)`, read off a live view.
  void _follow() {
    final line = widget.focusLine;
    if (line == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_scroll.hasClients) return;
      final scrollable = widget.terminal.buffer.lines.length - widget.terminal.viewHeight;
      if (scrollable <= 0) return;
      final max = _scroll.position.maxScrollExtent;
      // A third of a screen above the hit, so the lines that led to it come with it.
      final target = (line - widget.terminal.viewHeight / 3) * (max / scrollable);
      _scroll.jumpTo(target.clamp(0.0, max));
    });
  }

  @override
  Widget build(BuildContext context) => Stack(
        children: [
          Positioned.fill(child: _view()),
          // No permanent button: the operator read `↓` in the dock as *download*. This
          // exists only while there is something below to go back to.
          if (_unread > 0)
            Positioned(right: 14, bottom: 14, child: NewLinesPill(count: _unread, onTap: _latest)),
        ],
      );

  Widget _view() => TerminalView(
        widget.terminal,
        controller: widget.controller,
        scrollController: _scroll,
        autoResize: true,
        readOnly: widget.readOnly,
        // `visiblePassword` over the library's `emailAddress` default: Android keyboards ignore
        // `enableSuggestions: false`, but honour this type (no suggestions or smart punctuation).
        // Backspace is dead without it: `CustomTextEdit` starts empty, so deleting from an
        // empty field sends no update. Set, the state starts as two spaces.
        deleteDetection: true,
        keyboardType: TextInputType.visiblePassword,
        // Measured unscaled, so drawn unscaled (`terminalTextScaler`).
        textScaler: terminalTextScaler,

        focusNode: widget.focusNode,
        backgroundOpacity: 0,
        theme: widget.theme,
        textStyle: widget.textStyle,
        padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
      );
}

/// `↓ 12` in the bottom-right corner — what arrived below while the operator read further up.
/// Small and wordless, so the text in the middle stays clear; it rises in once.
class NewLinesPill extends StatelessWidget {
  const NewLinesPill({required this.count, required this.onTap, super.key});

  final int count;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final shape = StadiumBorder(side: BorderSide(color: t.lineStrong));

    return Semantics(
      button: true,
      label: 'Jump to latest, $count new',
      excludeSemantics: true,
      child: TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOutQuint,
        builder: (context, v, child) => Opacity(
          opacity: v,
          child: Transform.translate(offset: Offset(0, 6 * (1 - v)), child: child),
        ),
        child: DecoratedBox(
          decoration: ShapeDecoration(
            shape: shape,
            shadows: [BoxShadow(color: t.shadow.withValues(alpha: 0.6), blurRadius: 18, offset: const Offset(0, 8), spreadRadius: -8)],
          ),
          child: Material(
            color: t.raise,
            shape: shape,
            child: InkWell(
              onTap: onTap,
              customBorder: shape,
              child: Container(
                height: 34,
                constraints: const BoxConstraints(minWidth: 34),
                padding: const EdgeInsets.fromLTRB(10, 0, 12, 0),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    CustomPaint(size: const Size.square(12), painter: _DownArrow(t.text)),
                    const SizedBox(width: 6),
                    Text('$count', style: t.mono.copyWith(fontSize: 12, fontWeight: FontWeight.w500, color: t.text)),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _DownArrow extends CustomPainter {
  const _DownArrow(this.color);

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final s = size.width / 12;
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.6
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    canvas
      ..drawLine(Offset(6 * s, 2 * s), Offset(6 * s, 10 * s), paint)
      ..drawPath(
        Path()
          ..moveTo(2.5 * s, 6.5 * s)
          ..lineTo(6 * s, 10 * s)
          ..lineTo(9.5 * s, 6.5 * s),
        paint,
      );
  }

  @override
  bool shouldRepaint(_DownArrow old) => old.color != color;
}
