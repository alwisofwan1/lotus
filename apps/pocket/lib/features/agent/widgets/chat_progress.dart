import 'dart:async';

import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';
import '../turn_progress.dart';

/// `3m 10s`: whole seconds under an hour, whole minutes above it.
String tookLabel(Duration d) {
  final s = d.inSeconds;
  if (s < 60) return '${s}s';
  if (s < 3600) return s % 60 == 0 ? '${s ~/ 60}m' : '${s ~/ 60}m ${s % 60}s';
  return '${s ~/ 3600}h ${(s % 3600) ~/ 60}m';
}

/// `0:42`, `12:05`, `1:02:09`: a running clock, not a duration to read back.
String clockOf(Duration d) {
  final s = d.inSeconds.clamp(0, 359999);
  String two(int n) => n.toString().padLeft(2, '0');
  if (s < 3600) return '${s ~/ 60}:${two(s % 60)}';
  return '${s ~/ 3600}:${two((s % 3600) ~/ 60)}:${two(s % 60)}';
}

/// The quiet type Chat uses for its own words about work, scaled with the operator's reading size.
TextStyle _quiet(BuildContext context, {double size = 13}) {
  final t = context.tokens;
  return t.ui.copyWith(
    fontSize: size * ReadingScope.of(context).scale,
    height: 1.45,
    color: t.muted,
    fontFeatures: const [FontFeature.tabularFigures()],
  );
}

/// While a turn runs: one line, `Running flutter test · 0:42`, with a slow sheen across the
/// words. No step list and no command output: what the agent is doing, and for how long.
class WorkingLine extends StatefulWidget {
  const WorkingLine({required this.progress, super.key});

  final TurnProgress progress;

  @override
  State<WorkingLine> createState() => _WorkingLineState();
}

class _WorkingLineState extends State<WorkingLine> {
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final style = _quiet(context);
    final elapsed = DateTime.now().difference(widget.progress.startedAt);
    return Semantics(
      liveRegion: true,
      label: '${widget.progress.doing}, ${tookLabel(elapsed.isNegative ? Duration.zero : elapsed)}',
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.only(top: 2, bottom: 14),
          child: Row(
            children: [
              Flexible(
                child: _Sheen(
                  child: Text(
                    widget.progress.doing,
                    key: const ValueKey('working-doing'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: style.copyWith(color: t.text),
                  ),
                ),
              ),
              Text('  ·  ', style: style.copyWith(color: t.faint)),
              Text(clockOf(elapsed), style: style),
            ],
          ),
        ),
      ),
    );
  }
}

/// A band of light that passes over its child every 2.4 s; still when the system asks for no motion.
class _Sheen extends StatefulWidget {
  const _Sheen({required this.child});

  final Widget child;

  @override
  State<_Sheen> createState() => _SheenState();
}

class _SheenState extends State<_Sheen> with SingleTickerProviderStateMixin {
  late final AnimationController _run =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 2400));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _run.stop();
    } else if (!_run.isAnimating) {
      _run.repeat();
    }
  }

  @override
  void dispose() {
    _run.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return AnimatedBuilder(
      animation: _run,
      child: widget.child,
      builder: (context, child) => ShaderMask(
        blendMode: BlendMode.srcIn,
        shaderCallback: (rect) {
          final x = 1.5 - 3 * _run.value;
          return LinearGradient(
            begin: Alignment(x - 1, 0),
            end: Alignment(x + 1, 0),
            colors: [t.dim, t.text, t.dim],
          ).createShader(rect);
        },
        child: child,
      ),
    );
  }
}

/// A finished turn's work: `Worked for 1m 12s ›`. A tap hangs the steps on a hairline under it.
class WorkedLine extends StatelessWidget {
  const WorkedLine({required this.progress, required this.open, required this.onToggle, super.key});

  final TurnProgress progress;
  final bool open;
  final VoidCallback onToggle;

  String get label {
    final took = progress.took;
    return took == null ? 'Worked' : 'Worked for ${tookLabel(took)}';
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final style = _quiet(context);
    return Padding(
      padding: EdgeInsets.only(bottom: open ? 14 : 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            button: true,
            expanded: open,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () {
                Tactile.chose();
                onToggle();
              },
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: kMinHitTarget),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(label, style: style),
                    const SizedBox(width: 6),
                    AnimatedRotation(
                      turns: open ? 0.25 : 0,
                      duration: AppMotion.of(context, AppMotion.swap),
                      curve: AppMotion.curve,
                      child: Text('›', style: style.copyWith(color: t.faint)),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (open) WorkSteps(progress: progress),
        ],
      ),
    );
  }
}

/// The steps of a turn on a 1 px hairline: tool calls when there are any, else the plan.
class WorkSteps extends StatelessWidget {
  const WorkSteps({required this.progress, super.key});

  final TurnProgress progress;

  /// Steps shown before the rest is summarised as `N earlier`.
  static const int shown = 12;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final style = _quiet(context, size: 12.5);
    final work = progress.work;
    final hidden = work.length > shown ? work.length - shown : 0;
    final rows = <Widget>[
      if (hidden > 0) Text('$hidden earlier', style: style.copyWith(fontSize: style.fontSize! * 0.92)),
      if (work.isEmpty)
        for (final step in progress.steps) Text(step.label, style: style)
      else
        for (final step in work.skip(hidden)) _WorkRow(step: step, style: style),
    ];
    return Container(
      margin: const EdgeInsetsDirectional.only(start: 3),
      padding: const EdgeInsetsDirectional.fromSTEB(14, 2, 0, 2),
      decoration: BoxDecoration(border: BorderDirectional(start: BorderSide(color: t.lineStrong))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [for (final row in rows) Padding(padding: const EdgeInsets.symmetric(vertical: 2), child: row)],
      ),
    );
  }
}

class _WorkRow extends StatelessWidget {
  const _WorkRow({required this.step, required this.style});

  final WorkStep step;
  final TextStyle style;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final meta = t.mono.copyWith(fontSize: style.fontSize! * 0.88, color: t.faint);
    final add = step.additions;
    final del = step.deletions;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.baseline,
      textBaseline: TextBaseline.alphabetic,
      children: [
        Text(step.verb, style: style.copyWith(color: step.failed ? t.error : t.muted)),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            step.target,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: t.mono.copyWith(fontSize: style.fontSize! * 0.92, fontWeight: FontWeight.w500, color: t.dim),
          ),
        ),
        if (add != null || del != null) ...[
          const SizedBox(width: 8),
          Text.rich(TextSpan(style: meta, children: [
            if (add != null) TextSpan(text: '+$add', style: TextStyle(color: t.live)),
            if (add != null && del != null) const TextSpan(text: ' '),
            if (del != null) TextSpan(text: '−$del', style: TextStyle(color: t.error)),
          ])),
        ],
      ],
    );
  }
}
