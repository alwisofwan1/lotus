import 'dart:async';

import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/cell.dart';
import '../../../models/runner_family.dart';
import '../../shared/refreshable.dart';
import 'chat_empty.dart';

/// Whether this agent has no terminal session yet: the pane exists, but nothing runs in it.
///
/// Every current host reports `sessionId` as soon as the process starts (measured 0.5 s
/// after spawn), so its absence on a cell that has not exited means "still starting" (#359).
bool startingUp(Cell cell) => !cell.stopped && (cell.sessionId ?? '').isEmpty;

/// What an agent with nothing in Chat yet is doing.
enum StartPhase { starting, slow, ready, working }

/// The phase for [cell]. [slow] is the page's own clock: the host has no start time to give.
StartPhase phaseOf(Cell cell, {required bool slow}) {
  if (startingUp(cell)) return slow ? StartPhase.slow : StartPhase.starting;
  return cell.isIdle || !cell.turnKnown ? StartPhase.ready : StartPhase.working;
}

/// Chat before its first line: says whether the agent is starting, stuck, ready or busy,
/// instead of one note for all four.
class ChatStart extends StatefulWidget {
  const ChatStart({
    required this.cell,
    required this.onRefresh,
    required this.onOpenTerminal,
    this.slowAfter = const Duration(seconds: 20),
    super.key,
  });

  final Cell cell;
  final Future<void> Function() onRefresh;
  /// Null for a Chat agent the host runs with no terminal: then no way in is drawn (#359).
  final VoidCallback? onOpenTerminal;

  /// How long a start may take before the page says it is slow.
  final Duration slowAfter;

  @override
  State<ChatStart> createState() => _ChatStartState();
}

class _ChatStartState extends State<ChatStart> {
  Timer? _clock;
  bool _slow = false;

  @override
  void initState() {
    super.initState();
    _watch();
  }

  @override
  void didUpdateWidget(ChatStart old) {
    super.didUpdateWidget(old);
    _watch();
  }

  void _watch() {
    if (!startingUp(widget.cell)) {
      _clock?.cancel();
      _clock = null;
      _slow = false;
      return;
    }
    _clock ??= Timer(widget.slowAfter, () {
      if (mounted) setState(() => _slow = true);
    });
  }

  @override
  void dispose() {
    _clock?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final cell = widget.cell;
    final name = cell.title;
    final runner = RunnerFamily.of(cell.agentType).displayName ?? cell.runner;
    final phase = phaseOf(cell, slow: _slow);
    final open = widget.onOpenTerminal;
    final terminal = open != null;

    final (headline, why) = switch (phase) {
      StartPhase.starting => ('Starting $name', '$runner is opening. This takes a few seconds.'),
      StartPhase.slow => ('$name is slow to start', terminal
          ? '$runner may be asking something in its terminal, or the computer is asleep.'
          : '$runner may still be loading, or the computer is asleep. Pull down to check again.'),
      StartPhase.ready => ('$name is ready', 'Send a message to start. Steps and replies show here.'),
      StartPhase.working => ('$name is working', terminal
          ? 'Steps show here as they happen. Earlier ones are in the terminal.'
          : 'Steps show here as they happen.'),
    };

    return Refreshable.fill(
      onRefresh: widget.onRefresh,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  _mark(t, phase),
                  const SizedBox(width: 8),
                  Text(
                    runner.toUpperCase(),
                    style: t.mono.copyWith(fontSize: 10.5, letterSpacing: 0.14 * 10.5, color: t.muted),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Text(
                headline,
                textAlign: TextAlign.center,
                style: t.ui.copyWith(fontSize: 18, fontWeight: FontWeight.w500, color: t.text),
              ),
              const SizedBox(height: 8),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 260),
                child: Text(
                  why,
                  textAlign: TextAlign.center,
                  style: t.ui.copyWith(fontSize: 13.5, height: 1.45, color: t.dim),
                ),
              ),
              if (phase == StartPhase.starting) ...[
                const SizedBox(height: 18),
                _step(t, 'Agent made', done: true),
                _step(t, 'Opening $runner', done: false),
              ],
              if (open != null) ...[
                const SizedBox(height: 14),
                if (phase == StartPhase.slow) _OpenTerminal(onTap: open) else RawTerminalRow(onTap: open),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _mark(AppTokens t, StartPhase phase) => switch (phase) {
        StartPhase.starting || StartPhase.working => SizedBox.square(
            dimension: 11,
            child: CircularProgressIndicator(strokeWidth: 1.5, color: t.dim),
          ),
        StartPhase.slow => _dot(t.waitingRule),
        StartPhase.ready => _dot(t.live),
      };

  Widget _step(AppTokens t, String label, {required bool done}) => SizedBox(
        height: 26,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox.square(
              dimension: 14,
              child: Center(
                child: done
                    ? _dot(t.live)
                    : SizedBox.square(
                        dimension: 10,
                        child: CircularProgressIndicator(strokeWidth: 1.5, color: t.dim),
                      ),
              ),
            ),
            const SizedBox(width: 10),
            Text(label, style: t.ui.copyWith(fontSize: 12.5, color: done ? t.dim : t.text)),
          ],
        ),
      );

  Widget _dot(Color color) => Container(
        width: 7,
        height: 7,
        decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      );
}

/// The way out of a stuck start: the terminal is where its question, if any, is waiting.
class _OpenTerminal extends StatelessWidget {
  const _OpenTerminal({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Semantics(
      button: true,
      label: 'Open terminal',
      child: GestureDetector(
        onTap: onTap,
        behavior: HitTestBehavior.opaque,
        child: Container(
          margin: const EdgeInsets.only(top: 4),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 11),
          decoration: BoxDecoration(
            color: t.raise,
            border: Border.all(color: t.lineStrong),
            borderRadius: BorderRadius.circular(context.shape[ShapeRole.button]),
          ),
          child: Text(
            'OPEN TERMINAL',
            style: t.mono.copyWith(fontSize: 11, letterSpacing: 0.12 * 11, color: t.text),
          ),
        ),
      ),
    );
  }
}
