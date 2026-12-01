import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';
import '../shell_run.dart';
import 'line_details.dart';

/// The violet of shell mode, pulled toward the page's ink so it reads on light and dark.
Color _bang(BuildContext context) =>
    Color.lerp(context.terminalPalette[TermRole.magenta], context.tokens.text, 0.35)!;

/// `! git status`, on your side: what you ran, in mono, close above its output.
class ShellCommandBubble extends StatelessWidget {
  const ShellCommandBubble({required this.command, this.at, super.key});

  final ShellCommand command;
  final DateTime? at;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final mono = t.mono.copyWith(fontSize: 13.5, height: 1.45, color: t.text);
    final at = this.at;
    return GestureDetector(
      onLongPress: at == null ? null : () => showLineDetails(context, text: '!${command.command}', at: at),
      child: Padding(
        padding: const EdgeInsets.only(top: 4, bottom: 6),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            const SizedBox(width: 48),
            Flexible(
              child: Container(
                key: const ValueKey('shell-command'),
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
                decoration: BoxDecoration(
                  color: Color.alphaBlend(t.raise, Color.alphaBlend(t.raise, t.bg)),
                  borderRadius: context.shape.radius(ShapeRole.block),
                ),
                child: Text.rich(
                  TextSpan(style: mono, children: [
                    TextSpan(text: '!', style: TextStyle(color: _bang(context), fontWeight: FontWeight.w600)),
                    const TextSpan(text: '  '),
                    TextSpan(text: command.command),
                  ]),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// What the command printed, in a quiet well under it: mono, five lines, then a fade.
class ShellOutputWell extends StatefulWidget {
  const ShellOutputWell({required this.output, super.key});

  final ShellOutput output;

  /// Lines shown before `Show all`.
  static const int folded = 5;

  @override
  State<ShellOutputWell> createState() => _ShellOutputWellState();
}

class _ShellOutputWellState extends State<ShellOutputWell> {
  bool _open = false;
  bool _copied = false;
  Timer? _copiedTimer;

  @override
  void dispose() {
    _copiedTimer?.cancel();
    super.dispose();
  }

  void _copy() {
    final o = widget.output;
    final all = [o.stdout, o.stderr].where((s) => s.trim().isNotEmpty).join('\n');
    unawaited(Clipboard.setData(ClipboardData(text: all)));
    Tactile.chose();
    setState(() => _copied = true);
    _copiedTimer?.cancel();
    _copiedTimer = Timer(const Duration(milliseconds: 1400), () {
      if (mounted) setState(() => _copied = false);
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final o = widget.output;
    final mono = t.mono.copyWith(fontSize: 12, height: 1.55, color: t.dim);
    final lines = o.stdout.isEmpty ? 0 : '\n'.allMatches(o.stdout).length + 1;
    final long = lines > ShellOutputWell.folded + 1;

    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Container(
        key: const ValueKey('shell-output'),
        width: double.infinity,
        padding: const EdgeInsets.fromLTRB(12, 4, 4, 8),
        decoration: BoxDecoration(
          color: Color.alphaBlend(t.raise2.withValues(alpha: 0.7), t.bg),
          borderRadius: context.shape.radius(ShapeRole.block),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(child: _body(t, mono, long)),
                if (!o.isEmpty) _copyButton(t),
              ],
            ),
            if (long)
              Semantics(
                button: true,
                child: InkWell(
                  onTap: () {
                    Tactile.chose();
                    setState(() => _open = !_open);
                  },
                  borderRadius: context.shape.radius(ShapeRole.key),
                  child: Padding(
                    padding: const EdgeInsets.only(top: 4, bottom: 2, right: 8),
                    child: Text(
                      _open ? 'Show less' : 'Show all $lines lines',
                      style: t.ui.copyWith(fontSize: 12.5, fontWeight: FontWeight.w500, color: t.text),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _body(AppTokens t, TextStyle mono, bool long) {
    final o = widget.output;
    if (o.isEmpty) {
      return Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Text('no output', style: mono.copyWith(color: t.muted)),
      );
    }
    final err = mono.copyWith(color: t.error);
    Widget out = Text(o.stdout, style: mono);
    if (long && !_open) {
      out = ShaderMask(
        blendMode: BlendMode.dstIn,
        // A mask: only the alpha counts, so any token will do.
        shaderCallback: (r) => LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          stops: const [0.55, 1],
          colors: [t.text, t.text.withValues(alpha: 0)],
        ).createShader(r),
        child: SizedBox(
          height: mono.fontSize! * mono.height! * ShellOutputWell.folded,
          child: ClipRect(child: OverflowBox(alignment: Alignment.topLeft, maxHeight: double.infinity, child: out)),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (o.stdout.isNotEmpty) out,
          if (o.stderr.trim().isNotEmpty) ...[
            if (o.stdout.isNotEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Container(height: 1, color: t.line),
              ),
            Text(o.stderr, style: err),
          ],
        ],
      ),
    );
  }

  Widget _copyButton(AppTokens t) => Semantics(
        button: true,
        label: _copied ? 'Copied' : 'Copy output',
        excludeSemantics: true,
        child: InkWell(
          onTap: _copy,
          borderRadius: context.shape.radius(ShapeRole.key),
          child: SizedBox(
            width: kMinHitTarget,
            height: 32,
            child: Center(
              child: Text(
                _copied ? 'copied' : 'copy',
                style: t.mono.copyWith(fontSize: 11, color: _copied ? t.live : t.faint),
              ),
            ),
          ),
        ),
      );
}
