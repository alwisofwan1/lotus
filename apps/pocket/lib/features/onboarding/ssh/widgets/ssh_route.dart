import 'package:flutter/material.dart';

import '../../../../app/theme/theme.dart';
import '../ssh_type.dart';
import '../ssh_view.dart';

/// Phone → server → Lotus. Says where a connect got to, and where it stopped.
class SshRoute extends StatelessWidget {
  const SshRoute({required this.state, required this.server, super.key});

  final RouteState state;
  final String server;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Semantics(
      label: _spoken(),
      excludeSemantics: true,
      child: Column(
        children: [
          Row(
            children: [
              _Node(icon: Icons.smartphone_outlined, mark: state.phone),
              Expanded(child: _Link(mark: state.toServer)),
              _Node(icon: Icons.dns_outlined, mark: state.server),
              Expanded(child: _Link(mark: state.toLotus)),
              _Node(icon: Icons.local_florist_outlined, mark: state.lotus),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              SizedBox(width: 72, child: Text('This phone', style: t.meta.copyWith(fontSize: 12))),
              Expanded(
                child: Text(
                  server,
                  textAlign: TextAlign.center,
                  overflow: TextOverflow.ellipsis,
                  style: t.mono.copyWith(fontSize: 12, height: 16 / 12, color: t.dim),
                ),
              ),
              SizedBox(
                width: 72,
                child: Text('Lotus', textAlign: TextAlign.right, style: t.meta.copyWith(fontSize: 12)),
              ),
            ],
          ),
        ],
      ),
    );
  }

  String _spoken() {
    if (state.toServer == RouteMark.bad || state.server == RouteMark.bad) return 'Stopped at the server $server';
    if (state.toLotus == RouteMark.bad) return 'Reached $server, stopped before Lotus';
    if (state.lotus == RouteMark.ok) return 'Connected to Lotus on $server';
    return 'Route to Lotus on $server';
  }
}

class _Node extends StatelessWidget {
  const _Node({required this.icon, required this.mark});

  final IconData icon;
  final RouteMark mark;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final ring = switch (mark) {
      RouteMark.ok => t.live,
      RouteMark.bad => t.error,
      _ => t.lineStrong,
    };
    final ink = switch (mark) {
      RouteMark.ok => t.text,
      RouteMark.bad => t.error,
      _ => t.muted,
    };
    return SizedBox(
      width: 44,
      height: 44,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          AnimatedContainer(
            duration: AppMotion.of(context, AppMotion.settle),
            curve: AppMotion.curve,
            decoration: BoxDecoration(
              color: t.raise,
              shape: BoxShape.circle,
              border: Border.all(color: ring, width: mark == RouteMark.idle ? 1 : 1.5),
            ),
            alignment: Alignment.center,
            child: Icon(icon, size: 19, color: ink),
          ),
          if (mark == RouteMark.ok)
            Positioned(
              right: 0,
              bottom: 0,
              child: Container(
                width: 11,
                height: 11,
                decoration: BoxDecoration(
                  color: t.live,
                  shape: BoxShape.circle,
                  border: Border.all(color: t.bg, width: 2.5),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _Link extends StatefulWidget {
  const _Link({required this.mark});

  final RouteMark mark;

  @override
  State<_Link> createState() => _LinkState();
}

class _LinkState extends State<_Link> with SingleTickerProviderStateMixin {
  late final AnimationController _run = AnimationController(vsync: this, duration: const Duration(milliseconds: 1100));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  @override
  void didUpdateWidget(_Link old) {
    super.didUpdateWidget(old);
    _sync();
  }

  void _sync() {
    final moving = widget.mark == RouteMark.go && !MediaQuery.disableAnimationsOf(context);
    if (moving && !_run.isAnimating) _run.repeat();
    if (!moving && _run.isAnimating) _run.stop();
  }

  @override
  void dispose() {
    _run.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 6),
      child: SizedBox(
        height: 16,
        child: switch (widget.mark) {
          RouteMark.bad => _Broken(color: t.error, ground: t.bg),
          RouteMark.go => AnimatedBuilder(
              animation: _run,
              builder: (_, _) => CustomPaint(
                painter: _RunPainter(
                  base: t.lineStrong,
                  runner: t.live,
                  at: MediaQuery.disableAnimationsOf(context) ? null : AppMotion.curve.transform(_run.value),
                ),
              ),
            ),
          _ => Center(
              child: AnimatedContainer(
                duration: AppMotion.of(context, AppMotion.settle),
                height: 1.5,
                color: widget.mark == RouteMark.ok ? t.live : t.lineStrong,
              ),
            ),
        },
      ),
    );
  }
}

class _Broken extends StatelessWidget {
  const _Broken({required this.color, required this.ground});

  final Color color;
  final Color ground;

  @override
  Widget build(BuildContext context) {
    return Stack(
      alignment: Alignment.center,
      children: [
        CustomPaint(size: const Size(double.infinity, 16), painter: _DashPainter(color)),
        Container(
          color: ground,
          padding: const EdgeInsets.symmetric(horizontal: 3),
          child: Icon(Icons.close_rounded, size: 13, color: color),
        ),
      ],
    );
  }
}

class _DashPainter extends CustomPainter {
  const _DashPainter(this.color);

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..strokeWidth = 1.5;
    final y = size.height / 2;
    for (var x = 0.0; x < size.width; x += 8) {
      canvas.drawLine(Offset(x, y), Offset((x + 4).clamp(0, size.width), y), paint);
    }
  }

  @override
  bool shouldRepaint(_DashPainter old) => old.color != color;
}

/// A short live segment running along the link; a still half-line under reduced motion.
class _RunPainter extends CustomPainter {
  const _RunPainter({required this.base, required this.runner, required this.at});

  final Color base;
  final Color runner;
  final double? at;

  @override
  void paint(Canvas canvas, Size size) {
    final y = size.height / 2;
    final line = Paint()
      ..strokeWidth = 1.5
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(Offset(0, y), Offset(size.width, y), line..color = base);
    final length = size.width * 0.4;
    final progress = at;
    final start = progress == null ? 0.0 : -length + (size.width + length) * progress;
    final from = start.clamp(0.0, size.width);
    final to = (start + length).clamp(0.0, size.width);
    if (to > from) canvas.drawLine(Offset(from, y), Offset(to, y), line..color = runner);
  }

  @override
  bool shouldRepaint(_RunPainter old) => old.at != at || old.base != base || old.runner != runner;
}
