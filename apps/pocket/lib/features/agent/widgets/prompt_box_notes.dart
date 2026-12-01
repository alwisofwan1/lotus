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

  /// The right side of the border: what waits and how big the draft is.
  Widget? _aside(AppTokens t) {
    final lines = '\n'.allMatches(widget.controller.text).length + 1;
    final parts = [
      if (widget.queued > 0) '${widget.queued} queued',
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
