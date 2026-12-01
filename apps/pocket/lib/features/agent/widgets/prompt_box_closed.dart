part of 'prompt_box.dart';

/// The box with the keyboard down: one line, `❯ draft · ⌕ · Aa · esc stop`. No field, so
/// nothing can take focus by accident; a tap on the line opens the box and the keyboard.
extension _ClosedLine on _PromptBoxState {
  Widget _closedLine(AppTokens t, Color tone) {
    final text = widget.controller.text.split('\n').first;
    final shell = _shell;
    final preview = text.isEmpty
        ? TextSpan(text: _placeholder, style: _fieldStyle(t).copyWith(color: t.muted))
        : shell
            ? PromptDraft.shellSpan(context, text, _fieldStyle(t).copyWith(color: t.dim))
            : TextSpan(text: text, style: _fieldStyle(t).copyWith(color: t.dim));
    return SizedBox(
      height: PromptBox.closedRow,
      child: Row(
        children: [
          Expanded(
            child: Semantics(
              button: true,
              label: 'Type to ${widget.title}',
              excludeSemantics: true,
              child: InkWell(
                key: const ValueKey('prompt-line'),
                onTap: () {
                  Tactile.chose();
                  widget.onOpen?.call();
                },
                borderRadius: context.shape.radius(ShapeRole.block),
                child: Padding(
                  padding: const EdgeInsets.only(left: 14, right: 6),
                  child: Row(
                    children: [
                      if (!shell) ...[
                        Text('❯', style: t.mono.copyWith(fontSize: 15, height: 22 / 15, fontWeight: FontWeight.w600, color: tone)),
                        const SizedBox(width: 8),
                      ],
                      Expanded(child: Text.rich(preview, maxLines: 1, overflow: TextOverflow.ellipsis)),
                    ],
                  ),
                ),
              ),
            ),
          ),
          if (widget.onFind case final onFind?)
            _button(
              label: 'Find in output',
              onTap: () {
                Tactile.chose();
                onFind();
              },
              child: SearchGlyph(color: t.dim, size: 17),
            ),
          if (widget.onLook case final onLook?) _lookButton(t, onLook),
          for (final tool in widget.tools) _closedTool(t, tool),
          const SizedBox(width: 6),
        ],
      ),
    );
  }

  Widget _lookButton(AppTokens t, VoidCallback onLook) => Semantics(
        toggled: widget.lookOn,
        child: _button(
          label: 'Text size and zoom',
          onTap: () {
            Tactile.toggled();
            onLook();
          },
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            width: 40,
            height: 40,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: widget.lookOn ? t.raise2 : null,
              borderRadius: context.shape.radius(ShapeRole.key),
            ),
            child: Text('Aa', style: t.ui.copyWith(fontSize: 15, color: widget.lookOn ? t.text : t.dim)),
          ),
        ),
      );

  /// Stop is the one red thing on the line, tinted so it reads as a button at a glance.
  Widget _closedTool(AppTokens t, PromptTool tool) {
    final button = _tool(t, tool, hints: true);
    if (!tool.urgent) return button;
    return Padding(
      padding: const EdgeInsets.only(left: 2),
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: t.error.withValues(alpha: 0.08),
          borderRadius: context.shape.radius(ShapeRole.key),
        ),
        child: button,
      ),
    );
  }
}
