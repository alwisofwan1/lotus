import 'dart:async';

import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/glyphs.dart';
import '../../shared/tactile.dart';

/// The box's clock for `working 0:14`; a test sets it, since fake time leaves `now` alone.
@visibleForTesting
DateTime Function() promptClock = DateTime.now;

/// What the agent is doing, as the box's title says it.
enum PromptState { unknown, idle, working, asking }

/// What the page lends the terminal to show a prompt box while keys are on. Null keeps
/// the raw key bar, as before.
@immutable
class PromptLink {
  const PromptLink({
    required this.draft,
    required this.title,
    required this.state,
    required this.send,
    required this.rawKeys,
    required this.onRawKeys,
    this.agent,
    this.rows = 0,
  });

  /// Owned by the page, so a draft outlives a switch to raw keys or to Chat.
  final TextEditingController draft;
  final String title;
  final String? agent;
  final PromptState state;

  /// Sends the writes in order; false when one did not reach the pane.
  final Future<bool> Function(List<String> writes) send;

  /// The operator picked raw keys: the key bar shows instead of the box.
  final bool rawKeys;
  final VoidCallback onRawKeys;

  /// The pane's bottom rows the box may cover (`promptRows`).
  final int rows;
}

/// A tool in the box's bottom row: text put into the field, or bytes sent to the pane.
@immutable
class PromptTool {
  const PromptTool(
    this.label, {
    this.hint,
    this.insert,
    this.bytes,
    this.resend = false,
    this.urgent = false,
    required this.semantics,
  });

  final String label;
  final String? hint;

  /// Typed into the field at the caret; the operator still sends it.
  final String? insert;

  /// Sent to the pane at once, as a key would be.
  final String? bytes;

  /// Sends the field again, after a send that did not reach the pane.
  final bool resend;

  /// Stops the agent: drawn in the error tone.
  final bool urgent;
  final String semantics;
}

/// The prompt, drawn as a TUI box: its title on the border, `❯` at the start of the line,
/// the tools inside. A native field, so the phone's keyboard keeps suggestions, glide and
/// voice; nothing reaches the pane until ↑.
class PromptBox extends StatefulWidget {
  const PromptBox({
    required this.controller,
    required this.focusNode,
    required this.title,
    required this.state,
    required this.tools,
    required this.sending,
    required this.onSend,
    required this.onKey,
    required this.onRawKeys,
    required this.onHide,
    this.agent,
    this.failed = false,
    super.key,
  });

  final TextEditingController controller;
  final FocusNode focusNode;

  /// The pane's name; the header steps away while the box is up, so it is said here.
  final String title;
  final String? agent;
  final PromptState state;
  final List<PromptTool> tools;
  final bool sending;

  /// The last send did not reach the pane; the text is still in the field.
  final bool failed;
  final VoidCallback onSend;
  final ValueChanged<String> onKey;
  final VoidCallback onRawKeys;
  final VoidCallback onHide;

  /// The height the box takes with one line of text, margins included. The terminal is
  /// laid out against this; a taller box (more lines) floats over the output instead.
  static const double restHeight = 108;

  @override
  State<PromptBox> createState() => _PromptBoxState();
}

class _PromptBoxState extends State<PromptBox> {
  /// When this box first saw the agent working; the phone's clock, not the host's.
  DateTime? _since;
  Timer? _clock;

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_changed);
    _watchClock();
  }

  @override
  void didUpdateWidget(PromptBox old) {
    super.didUpdateWidget(old);
    _watchClock();
    if (old.controller == widget.controller) return;
    old.controller.removeListener(_changed);
    widget.controller.addListener(_changed);
  }

  @override
  void dispose() {
    _clock?.cancel();
    widget.controller.removeListener(_changed);
    super.dispose();
  }

  /// The `0:14` after `working` is the only motion in the box: it moves once a second.
  void _watchClock() {
    if (widget.state != PromptState.working) {
      _clock?.cancel();
      _clock = null;
      _since = null;
      return;
    }
    _since ??= promptClock();
    _clock ??= Timer.periodic(const Duration(seconds: 1), (_) => _changed());
  }

  String get _elapsed {
    final since = _since;
    if (since == null) return '';
    final s = promptClock().difference(since).inSeconds;
    return ' ${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')}';
  }

  void _changed() => setState(() {});

  bool get _canSend => !widget.sending && widget.controller.text.trim().isNotEmpty;

  void _insert(String text) {
    Tactile.chose();
    final c = widget.controller;
    final sel = c.selection.isValid ? c.selection : TextSelection.collapsed(offset: c.text.length);
    c.value = TextEditingValue(
      text: c.text.replaceRange(sel.start, sel.end, text),
      selection: TextSelection.collapsed(offset: sel.start + text.length),
    );
    widget.focusNode.requestFocus();
  }

  Color _tone(AppTokens t) => switch (widget.state) {
    _ when widget.failed => t.error,
    PromptState.asking => t.waiting,
    _ => t.live,
  };

  String get _status => switch (widget.state) {
    _ when widget.failed => 'not sent',
    _ when widget.sending => 'sending',
    PromptState.idle => 'idle',
    PromptState.working => 'working$_elapsed',
    PromptState.asking => 'needs you',
    PromptState.unknown => '',
  };

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final tone = _tone(t);
    final border = widget.failed || widget.state == PromptState.asking
        ? tone.withValues(alpha: 0.55)
        : (widget.focusNode.hasFocus ? t.text.withValues(alpha: 0.26) : t.lineStrong);

    // No solid band behind the box: the glow below fades the output into it, as a TUI's
    // own frame would, and a taller draft covers lines without a hard cut.
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 12, 8, 8),
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          AnimatedContainer(
            duration: const Duration(milliseconds: 200),
            curve: Curves.easeOutQuint,
            decoration: BoxDecoration(
              color: t.bg,
              borderRadius: context.shape.radius(ShapeRole.block),
              border: Border.all(color: border),
              boxShadow: [BoxShadow(color: t.termBg, offset: const Offset(0, -14), blurRadius: 24, spreadRadius: 6)],
            ),
            child: Column(mainAxisSize: MainAxisSize.min, children: [_line(t, tone), _toolRow(t)]),
          ),
          Positioned(left: 12, top: -9, child: _legend(t, tone)),
        ],
      ),
    );
  }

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
          ],
        ),
      ),
    );
  }

  Widget _line(AppTokens t, Color tone) => Padding(
    padding: const EdgeInsets.fromLTRB(14, 14, 14, 4),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          '❯',
          style: t.mono.copyWith(fontSize: 15, height: 22 / 15, fontWeight: FontWeight.w600, color: tone),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: TextField(
            controller: widget.controller,
            focusNode: widget.focusNode,
            minLines: 1,
            maxLines: 5,
            keyboardType: TextInputType.multiline,
            textCapitalization: TextCapitalization.sentences,
            cursorColor: t.live,
            style: t.ui.copyWith(fontSize: 15, height: 22 / 15, color: t.text),
            decoration: InputDecoration.collapsed(
              hintText: switch (widget.state) {
                PromptState.working => 'Add to the queue',
                PromptState.asking => 'Or tell ${widget.title} what to do',
                _ => 'Message ${widget.title}',
              },
              hintStyle: t.ui.copyWith(fontSize: 15, height: 22 / 15, color: t.muted),
            ),
          ),
        ),
      ],
    ),
  );

  /// Under [_hintWidth] a row of three or more tools drops its words and keeps its marks.
  static const double _hintWidth = 420;

  Widget _toolRow(AppTokens t) => SizedBox(
    height: 48,
    child: Padding(
      padding: const EdgeInsets.fromLTRB(4, 0, 4, 4),
      child: LayoutBuilder(
        builder: (context, box) => Row(
          children: [
            for (final tool in widget.tools)
              _tool(t, tool, hints: widget.tools.length <= 2 || box.maxWidth >= _hintWidth),
            const Spacer(),
            _button(
              label: 'Raw keys',
              onTap: () {
                Tactile.toggled();
                widget.onRawKeys();
              },
              child: Text('keys', style: t.mono.copyWith(fontSize: 13, color: t.dim)),
            ),
            _button(
              label: 'Hide keyboard',
              onTap: () {
                Tactile.chose();
                widget.onHide();
              },
              child: Chevron(color: t.dim, direction: ChevronDirection.down, size: 11, stroke: 1.8),
            ),
            const SizedBox(width: 2),
            _send(t),
          ],
        ),
      ),
    ),
  );

  Widget _tool(AppTokens t, PromptTool tool, {required bool hints}) => _button(
    label: tool.semantics,
    onTap: () {
      if (tool.insert case final text?) _insert(text);
      if (tool.bytes case final bytes?) {
        Tactile.chose();
        widget.onKey(bytes);
      }
      if (tool.resend) {
        Tactile.sent();
        widget.onSend();
      }
    },
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(tool.label, style: t.mono.copyWith(fontSize: 13, color: tool.urgent ? t.error : t.text)),
        if (tool.hint case final hint? when hints) ...[
          const SizedBox(width: 5),
          Text(hint, style: t.ui.copyWith(fontSize: 12, color: tool.urgent ? t.error.withValues(alpha: 0.75) : t.muted)),
        ],
      ],
    ),
  );

  Widget _button({required String label, required VoidCallback onTap, required Widget child}) => Semantics(
    button: true,
    label: label,
    excludeSemantics: true,
    child: InkWell(
      onTap: onTap,
      borderRadius: context.shape.radius(ShapeRole.key),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minWidth: kMinHitTarget, minHeight: kMinHitTarget),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: Center(widthFactor: 1, child: child),
        ),
      ),
    ),
  );

  Widget _send(AppTokens t) {
    final on = _canSend;
    return Semantics(
      button: true,
      enabled: on,
      label: 'Send',
      excludeSemantics: true,
      child: GestureDetector(
        onTap: on
            ? () {
                Tactile.sent();
                widget.onSend();
              }
            : null,
        child: SizedBox(
          width: kMinHitTarget,
          height: kMinHitTarget,
          child: Center(
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              width: 38,
              height: 38,
              decoration: BoxDecoration(shape: BoxShape.circle, color: on ? t.text : t.raise2),
              alignment: Alignment.center,
              child: widget.sending
                  ? SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 1.6, color: t.dim))
                  : Chevron(color: on ? t.termBg : t.muted, direction: ChevronDirection.up, size: 12, stroke: 2.2),
            ),
          ),
        ),
      ),
    );
  }
}
