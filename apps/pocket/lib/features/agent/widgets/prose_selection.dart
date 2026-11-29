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

    return Padding(
      padding: const EdgeInsets.only(top: 2),
      child: Row(
        children: [
          _Action(
            label: 'COPY',
            onTap: () async {
              Tactile.sent();
              await Clipboard.setData(ClipboardData(text: text.trimRight()));
            },
          ),
          if (quote != null)
            _Action(
              label: 'ADD TO CHAT',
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

class _Action extends StatelessWidget {
  const _Action({required this.label, required this.onTap});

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
        borderRadius: context.shape.radius(ShapeRole.thumb),
        child: Container(
          height: kMinHitTarget,
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          margin: const EdgeInsets.only(right: 2),
          child: Text(
            label,
            style: t.mono.copyWith(
              fontSize: 10.5,
              letterSpacing: 0.12 * 10.5,
              color: t.faint,
            ),
          ),
        ),
      ),
    );
  }
}
