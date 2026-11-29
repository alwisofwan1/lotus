import 'dart:async';

import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/cell.dart';

class PlanLimitCard extends StatefulWidget {
  const PlanLimitCard({
    required this.agent,
    required this.provider,
    required this.usage,
    this.now = DateTime.now,
    this.onSwitchModel,
    this.onNotify,
    super.key,
  });

  final String agent;
  final String provider;
  final PlanWindow usage;
  final DateTime Function() now;
  final VoidCallback? onSwitchModel;
  final Future<bool> Function(DateTime)? onNotify;

  @override
  State<PlanLimitCard> createState() => _PlanLimitCardState();
}

class _PlanLimitCardState extends State<PlanLimitCard> {
  Timer? _timer;
  DateTime? _reminder;
  bool _scheduling = false;

  @override
  void initState() {
    super.initState();
    _tickAtNextMinute();
  }

  @override
  void didUpdateWidget(PlanLimitCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.usage.resetsAt != widget.usage.resetsAt ||
        oldWidget.usage.status != widget.usage.status) {
      _tickAtNextMinute();
    }
  }

  void _tickAtNextMinute() {
    _timer?.cancel();
    final remaining = widget.usage.resetsAt?.difference(widget.now());
    if (widget.usage.status != 'rejected' ||
        remaining == null ||
        remaining <= Duration.zero) {
      return;
    }
    const minute = Duration(minutes: 1);
    final untilTick = Duration(
      milliseconds: remaining.inMilliseconds % minute.inMilliseconds,
    );
    _timer = Timer(untilTick == Duration.zero ? minute : untilTick, () {
      setState(() {});
      _tickAtNextMinute();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _schedule(DateTime reset) async {
    setState(() => _scheduling = true);
    final scheduled = await widget.onNotify!(reset);
    if (!mounted) return;
    setState(() {
      _scheduling = false;
      if (scheduled) _reminder = reset;
    });
  }

  @override
  Widget build(BuildContext context) {
    if (widget.usage.status != 'rejected') return const SizedBox.shrink();
    final reset = widget.usage.resetsAt;
    final remaining = reset?.difference(widget.now());
    if (remaining != null && remaining <= Duration.zero) {
      return const SizedBox.shrink();
    }
    final tokens = context.tokens;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 16),
      child: Column(
        children: [
          if (remaining != null)
            SizedBox.square(
              dimension: 72,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  CircularProgressIndicator(
                    value: _fraction(remaining),
                    color: tokens.text,
                    backgroundColor: tokens.raise2,
                    strokeWidth: 5,
                    strokeCap: StrokeCap.round,
                  ),
                  Center(
                    child: Text(
                      _countdown(remaining),
                      style: tokens.mono.copyWith(fontSize: 13),
                    ),
                  ),
                ],
              ),
            ),
          const SizedBox(height: 12),
          Text(
            '${widget.provider} limit reached',
            style: Theme.of(context).textTheme.titleSmall,
          ),
          const SizedBox(height: 4),
          Text(
            '${reset == null ? 'Reset time unavailable' : _resetLabel(context, reset)}. ${widget.agent} keeps its place.',
            textAlign: TextAlign.center,
            style: TextStyle(color: tokens.muted),
          ),
          Wrap(
            alignment: WrapAlignment.center,
            spacing: 8,
            children: [
              if (widget.onSwitchModel != null)
                OutlinedButton(
                  onPressed: widget.onSwitchModel,
                  child: const Text('Switch model'),
                ),
              if (reset != null && widget.onNotify != null)
                OutlinedButton(
                  onPressed: _scheduling || _reminder == reset
                      ? null
                      : () => _schedule(reset),
                  child: Text(
                    _reminder == reset ? 'Reminder set' : 'Notify me',
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }

  double _fraction(Duration remaining) {
    final minutes = widget.usage.windowMinutes;
    final span = minutes != null
        ? Duration(minutes: minutes)
        : switch (widget.usage.window) {
            'five_hour' => const Duration(hours: 5),
            final value
                when value == 'weekly' || value.startsWith('seven_day') =>
              const Duration(days: 7),
            _ => null,
          };
    return span == null
        ? 1
        : (remaining.inSeconds / span.inSeconds).clamp(0.0, 1.0);
  }

  String _resetLabel(BuildContext context, DateTime reset) {
    final local = reset.toLocal();
    final clock = TimeOfDay.fromDateTime(local).format(context);
    final today = widget.now().toLocal();
    if (DateUtils.isSameDay(today, local)) return 'Resets at $clock';
    final day = MaterialLocalizations.of(context).formatShortDate(local);
    return 'Resets $day at $clock';
  }
}

String _countdown(Duration remaining) {
  final minutes = (remaining.inSeconds + 59) ~/ 60;
  final days = minutes ~/ (24 * 60);
  final hours = (minutes ~/ 60) % 24;
  if (days > 0) return '${days}d ${hours}h';
  if (hours > 0) return '${hours}h ${minutes % 60}m';
  return minutes == 0 ? '<1m' : '${minutes}m';
}
