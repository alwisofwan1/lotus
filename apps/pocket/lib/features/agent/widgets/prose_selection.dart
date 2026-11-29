import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';
import '../chat_transcript.dart';
import 'agent_prose.dart';
import 'prose_links.dart';

/// The agent's words, selectable, with one extra item in the menu.
///
/// Pocket draws the toolbar itself: the OEM system toolbar can have no slot left for
/// `Add to chat`. One [SelectionArea] per message, so a drag cannot run into the next
/// turn's bubble or keep a stale selection while rows recycle.
class SelectableProse extends StatefulWidget {
  const SelectableProse({required this.item, this.onQuote, super.key});

  final ChatItem item;

  /// Quotes the selected run into the composer. Null removes the menu item — never an
  /// item that does nothing.
  final void Function(String text)? onQuote;

  @override
  State<SelectableProse> createState() => _SelectableProseState();
}

class _SelectableProseState extends State<SelectableProse> {
  /// What is under the handles right now, as the region last reported it.
  ///
  /// A notifier, not a field: `contextMenuBuilder` can run before `onSelectionChanged`, so
  /// the pill is built unconditionally and reads the text when a finger lands on it.
  final ValueNotifier<String> _selected = ValueNotifier<String>('');

  @override
  void dispose() {
    _selected.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return SelectionArea(
      onSelectionChanged: (content) =>
          _selected.value = content?.plainText.trim() ?? '',
      contextMenuBuilder: (context, state) => SelectionPill(
        anchors: state.contextMenuAnchors,
        selected: _selected,
        onQuote: widget.onQuote,
        onDone: () {
          state.hideToolbar();
          state.clearSelection();
        },
      ),
      child: AgentProse(
        text: widget.item.text,
        // The sheet is opened from here rather than from inside the renderer so the
        // quote action it offers is the same one this message's row offers.
        onLink: (context, target) => showLinkActions(
          context,
          target: target,
          onQuote: widget.onQuote,
        ),
      ),
    );
  }
}

/// The two things worth doing with a run of text the operator just held.
///
/// Drawn by this app (see [SelectableProse]) on `contextMenuAnchors`, so it lands where the
/// system toolbar would. Two actions only: dismiss is tapping elsewhere.
class SelectionPill extends StatelessWidget {
  const SelectionPill({
    required this.anchors,
    required this.selected,
    required this.onDone,
    this.onQuote,
    super.key,
  });

  /// Where the platform says a toolbar belongs: above the selection when there is room,
  /// below it otherwise.
  final TextSelectionToolbarAnchors anchors;

  /// What is under the handles, read when an action is pressed rather than when the pill
  /// is built — see [SelectableProse] for the frame-ordering this survives.
  final ValueListenable<String> selected;

  /// Clears the selection and takes the pill down, after either action.
  final VoidCallback onDone;

  final void Function(String text)? onQuote;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final quote = onQuote;

    return CustomSingleChildLayout(
      delegate: TextSelectionToolbarLayoutDelegate(
        anchorAbove: anchors.primaryAnchor,
        anchorBelow: anchors.secondaryAnchor ?? anchors.primaryAnchor,
      ),
      child: Material(
        color: Color.alphaBlend(t.raise, Color.alphaBlend(t.raise, t.bg)),
        borderRadius: context.shape.radius(ShapeRole.block),
        clipBehavior: Clip.antiAlias,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            _PillAction(
              label: 'COPY',
              onTap: () {
                final text = selected.value;
                if (text.isEmpty) return;
                // Down on the tap, not on the clipboard's answer — `Composer._send`
                // settled this for the whole app: a control that waits for a platform
                // channel before it reacts reads as laggy, and the copy is not in doubt.
                Tactile.sent();
                onDone();
                unawaited(Clipboard.setData(ClipboardData(text: text)));
              },
            ),
            if (quote != null)
              _PillAction(
                label: 'ADD TO CHAT',
                onTap: () {
                  final text = selected.value;
                  if (text.isEmpty) return;
                  Tactile.chose();
                  quote(text);
                  onDone();
                },
              ),
          ],
        ),
      ),
    );
  }
}

class _PillAction extends StatelessWidget {
  const _PillAction({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Semantics(
      button: true,
      label: label,
      child: InkWell(
        onTap: onTap,
        child: Container(
          height: kMinHitTarget,
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Text(
            label,
            style: t.mono.copyWith(
              fontSize: 11,
              letterSpacing: 0.12 * 11,
              color: t.text,
            ),
          ),
        ),
      ),
    );
  }
}

/// What can be done with the whole reply, said once under it.
///
/// Labels, not icons (no icon set on this screen, see `glyphs.dart`). Quiet on purpose:
/// `faint` is the ornament tier.
class ProseActions extends StatelessWidget {
  const ProseActions({required this.text, this.onQuote, super.key});

  final String text;
  final void Function(String text)? onQuote;

  @override
  Widget build(BuildContext context) {
    final quote = onQuote;

    // Pulled left by the action's own lead, so its icon lines up with the prose.
    return Transform.translate(
      offset: const Offset(-8, 0),
      child: Row(
        children: [
          _Action(
            label: 'Copy',
            done: 'Copied',
            icon: _ActionIcon.copy,
            onTap: () async {
              Tactile.sent();
              await Clipboard.setData(ClipboardData(text: text.trimRight()));
            },
          ),
          if (quote != null)
            _Action(
              label: 'Quote',
              icon: _ActionIcon.quote,
              onTap: () {
                Tactile.chose();
                quote(text);
              },
            ),
        ],
      ),
    );
  }

  /// Unused today, kept as the one place that knows what this row is worth in height —
  /// `TurnGap` sizes itself against the blocks around it and this is one of them.
  static const double height = kMinHitTarget;
}

enum _ActionIcon { copy, quote, check }

/// `⧉ Copy` / `↩ Quote`: a quiet icon and word on a 44px target. [done] is said for a
/// moment after the tap, with a check, so a copy is seen to have happened.
class _Action extends StatefulWidget {
  const _Action({required this.label, required this.icon, required this.onTap, this.done});

  final String label;
  final String? done;
  final _ActionIcon icon;
  final VoidCallback onTap;

  @override
  State<_Action> createState() => _ActionState();
}

class _ActionState extends State<_Action> {
  Timer? _reset;
  bool _done = false;

  @override
  void dispose() {
    _reset?.cancel();
    super.dispose();
  }

  void _tap() {
    widget.onTap();
    if (widget.done == null) return;
    setState(() => _done = true);
    _reset?.cancel();
    _reset = Timer(const Duration(milliseconds: 1400), () {
      if (mounted) setState(() => _done = false);
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final color = _done ? t.text : t.muted;
    final label = _done ? widget.done! : widget.label;

    return Semantics(
      button: true,
      label: widget.label,
      excludeSemantics: true,
      child: InkWell(
        onTap: _tap,
        borderRadius: context.shape.radius(ShapeRole.pill),
        child: Container(
          height: kMinHitTarget,
          padding: const EdgeInsets.only(left: 8, right: 10),
          margin: const EdgeInsets.only(right: 2),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              CustomPaint(
                size: const Size.square(15),
                painter: _ActionIconPainter(_done ? _ActionIcon.check : widget.icon, color),
              ),
              const SizedBox(width: 6),
              Text(label, style: t.ui.copyWith(fontSize: 13, color: color)),
            ],
          ),
        ),
      ),
    );
  }
}

/// The mockup's glyphs on a 16-unit grid: two offset squares, a turn-back arrow, a check.
class _ActionIconPainter extends CustomPainter {
  const _ActionIconPainter(this.icon, this.color);

  final _ActionIcon icon;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 16);
    final pen = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.3
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    switch (icon) {
      case _ActionIcon.copy:
        canvas
          ..drawRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(5.25, 5.25, 8, 8), const Radius.circular(2)), pen)
          ..drawPath(
              Path()
                ..moveTo(10.75, 5.25)
                ..lineTo(10.75, 4)
                ..arcToPoint(const Offset(9.25, 2.5), radius: const Radius.circular(1.5), clockwise: false)
                ..lineTo(4, 2.5)
                ..arcToPoint(const Offset(2.5, 4), radius: const Radius.circular(1.5), clockwise: false)
                ..lineTo(2.5, 9.25)
                ..arcToPoint(const Offset(4, 10.75), radius: const Radius.circular(1.5), clockwise: false)
                ..lineTo(5.25, 10.75),
              pen);
      case _ActionIcon.quote:
        canvas.drawPath(
            Path()
              ..moveTo(6.5, 4.5)
              ..lineTo(3, 8)
              ..lineTo(6.5, 11.5)
              ..moveTo(3.5, 8)
              ..lineTo(10, 8)
              ..arcToPoint(const Offset(13, 11), radius: const Radius.circular(3))
              ..lineTo(13, 12),
            pen);
      case _ActionIcon.check:
        canvas.drawPath(
            Path()
              ..moveTo(3.5, 8.5)
              ..lineTo(6.5, 11.5)
              ..lineTo(12.5, 4.5),
            pen);
    }
  }

  @override
  bool shouldRepaint(_ActionIconPainter old) => old.icon != icon || old.color != color;
}
