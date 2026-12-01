part of 'prompt_box.dart';

/// The words on the box's top border: who and what on the left, what waits on the right.
extension _Legend on _PromptBoxState {
  Widget _legend(AppTokens t, Color tone) {
    final status = _status;
    final style = t.mono.copyWith(fontSize: 12, height: 1.5, color: t.dim);
    return ColoredBox(
      color: t.termBg,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 6),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: widget.state == PromptState.unknown && !widget.failed ? t.faint : tone,
              ),
            ),
            const SizedBox(width: 6),
            Text(widget.title, style: style.copyWith(color: t.text)),
            if (widget.agent != null) Text(' · ${widget.agent}', style: style),
            if (status.isNotEmpty) Text(' · $status', style: style.copyWith(color: widget.failed ? t.error : t.dim)),
            if (_shell) Text(' · shell', style: style.copyWith(color: context.terminalPalette[TermRole.magenta])),
          ],
        ),
      ),
    );
  }

  /// The right side of the border: what waits, how big the draft is, how much history is open.
  Widget? _aside(AppTokens t) {
    final lines = '\n'.allMatches(widget.controller.text).length + 1;
    final parts = [
      if (widget.queued > 0) '${widget.queued} queued',
      if (_earlier case final e? when !widget.closed && widget.controller.text.isEmpty) '${e.length} earlier',
      if (!widget.closed && lines > 1) '$lines lines',
    ];
    if (parts.isEmpty) return null;
    return ColoredBox(
      key: const ValueKey('prompt-aside'),
      color: t.termBg,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 6),
        child: Text(parts.join(' · '), style: t.mono.copyWith(fontSize: 12, height: 1.5, color: t.dim)),
      ),
    );
  }
}

/// A hardware keyboard (#345): Enter sends, Shift+Enter keeps the newline. Always the same
/// Focus around the field, so the field is never built anew and the keyboard stays open.
extension _HardwareEnter on _PromptBoxState {
  Widget _hardwareEnter(Widget field) => Focus(
    canRequestFocus: false,
    skipTraversal: true,
    onKeyEvent: (node, event) {
      final enter = event.logicalKey == LogicalKeyboardKey.enter || event.logicalKey == LogicalKeyboardKey.numpadEnter;
      if (!enter || HardwareKeyboard.instance.isShiftPressed) return KeyEventResult.ignored;
      // Up and repeat too, so no half of the press reaches the field as a newline.
      if (event is! KeyDownEvent) return KeyEventResult.handled;
      if (_canSend) {
        Tactile.sent();
        widget.onSend();
      }
      return KeyEventResult.handled;
    },
    child: field,
  );
}

/// The history button (#344): only in an empty box, only when this phone sent here before.
/// A hairline tick after it splits it from the tools that insert.
extension _Earlier on _PromptBoxState {
  List<Widget>? _earlierButton(AppTokens t) {
    final load = widget.loadEarlier;
    if (load == null || widget.controller.text.isNotEmpty || load().isEmpty) return null;
    final open = _earlier != null;
    return [
      _button(
        label: open ? 'Hide earlier messages' : 'Earlier messages',
        onTap: () {
          Tactile.toggled();
          _setEarlier(open ? null : load());
        },
        child: _tile(t, on: open, child: ToolGlyph(ToolGlyphShape.history, color: open ? t.text : t.muted)),
      ),
      Container(width: 1, height: 16, margin: const EdgeInsets.symmetric(horizontal: 2), color: t.lineStrong),
    ];
  }

  /// Open: a soft tile behind the mark and one green dot under it.
  Widget _tile(AppTokens t, {required bool on, required Widget child}) => SizedBox(
    width: 32,
    height: 36,
    child: Stack(
      alignment: Alignment.center,
      children: [
        AnimatedContainer(
          duration: const Duration(milliseconds: 180),
          width: 32,
          height: 32,
          decoration: BoxDecoration(
            color: on ? t.raise2 : t.raise2.withValues(alpha: 0),
            borderRadius: context.shape.radius(ShapeRole.key),
            border: Border.all(color: on ? t.line : t.line.withValues(alpha: 0)),
          ),
        ),
        child,
        if (on)
          Positioned(
            bottom: 0,
            child: Container(width: 3, height: 3, decoration: BoxDecoration(shape: BoxShape.circle, color: t.live)),
          ),
      ],
    ),
  );

  /// Raw keys as a small outlined key cap, so it reads apart from the tools that insert.
  Widget _keysButton(AppTokens t, {required bool word}) => _button(
    label: 'Raw keys',
    onTap: () {
      Tactile.toggled();
      widget.onRawKeys();
    },
    child: Container(
      height: 32,
      padding: EdgeInsets.symmetric(horizontal: word ? 9 : 8),
      decoration: BoxDecoration(
        borderRadius: context.shape.radius(ShapeRole.key),
        border: Border.all(color: t.lineStrong),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          ToolGlyph(ToolGlyphShape.keys, color: t.muted, size: 15, stroke: 1.5),
          if (word) ...[
            const SizedBox(width: 7),
            Text('keys', style: t.ui.copyWith(fontSize: 12, fontWeight: FontWeight.w500, color: t.muted)),
          ],
        ],
      ),
    ),
  );

  void _pickEarlier(String text) {
    Tactile.chose();
    _setEarlier(null);
    widget.controller.value = TextEditingValue(text: text, selection: TextSelection.collapsed(offset: text.length));
    widget.focusNode.requestFocus();
  }
}

/// A send on its way: the text, dim, with a spinner, until the pane draws it (#343).
class PendingEcho extends StatelessWidget {
  const PendingEcho({required this.text, super.key});

  final String text;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    // On the terminal's own colour, so the output under it does not show through.
    return Container(
      key: const ValueKey('pending-echo'),
      color: t.termBg,
      padding: const EdgeInsets.fromLTRB(22, 4, 22, 4),
      child: Row(
        children: [
          SizedBox(width: 10, height: 10, child: CircularProgressIndicator(strokeWidth: 1.4, color: t.faint)),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text.split('\n').first,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: t.mono.copyWith(fontSize: 12.5, height: 1.4, color: t.muted),
            ),
          ),
        ],
      ),
    );
  }
}

/// The pane's own input row holds text nobody sent: say so, and offer to clear or take it.
class PaneNote extends StatelessWidget {
  const PaneNote({required this.text, this.onClear, this.onUse, super.key});

  final String text;
  final VoidCallback? onClear;
  final VoidCallback? onUse;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final style = t.mono.copyWith(fontSize: 12, height: 1.4, color: t.muted);
    return Container(
      key: const ValueKey('pane-note'),
      color: t.termBg,
      padding: const EdgeInsets.only(left: 22, right: 10),
      child: Row(
        children: [
          Text('Pane has ', style: style),
          Flexible(
            child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, style: style.copyWith(color: t.text)),
          ),
          _action(context, 'Clear', 'Clear the pane\'s input', onClear),
          _action(context, 'Use', 'Move the pane\'s input into the box', onUse),
        ],
      ),
    );
  }

  Widget _action(BuildContext context, String word, String label, VoidCallback? onTap) {
    final t = context.tokens;
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      child: InkWell(
        key: ValueKey('pane-note-${word.toLowerCase()}'),
        onTap: onTap == null
            ? null
            : () {
                Tactile.chose();
                onTap();
              },
        borderRadius: context.shape.radius(ShapeRole.key),
        child: SizedBox(
          width: kMinHitTarget,
          height: kMinHitTarget,
          child: Center(
            child: Text(word, style: t.ui.copyWith(fontSize: 12.5, fontWeight: FontWeight.w500, color: t.text)),
          ),
        ),
      ),
    );
  }
}
