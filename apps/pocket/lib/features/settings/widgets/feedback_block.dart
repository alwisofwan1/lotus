import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';

/// The two switches and where a flip goes; `app/` builds it from the saved choice.
@immutable
class FeedbackSettings {
  const FeedbackSettings({
    required this.sound,
    required this.haptics,
    required this.onSound,
    required this.onHaptics,
  });

  final bool sound;
  final bool haptics;
  final ValueChanged<bool> onSound;
  final ValueChanged<bool> onHaptics;
}

/// Settings → Sound and haptics (`DESIGN.md` §7). Sounds also stay quiet in silent mode.
class FeedbackBlock extends StatefulWidget {
  const FeedbackBlock({required this.settings, super.key});

  final FeedbackSettings settings;

  @override
  State<FeedbackBlock> createState() => _FeedbackBlockState();
}

class _FeedbackBlockState extends State<FeedbackBlock> {
  // Held here, so the switch moves on the tap and not on the next rebuild from above.
  late bool _sound = widget.settings.sound;
  late bool _haptics = widget.settings.haptics;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Container(
      margin: const EdgeInsets.only(top: 8),
      padding: const EdgeInsets.only(top: 22, bottom: 14),
      decoration: BoxDecoration(border: Border(top: BorderSide(color: t.line))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Sound and haptics', style: t.ui.copyWith(fontSize: 13, fontWeight: FontWeight.w500, color: t.muted)),
          const SizedBox(height: 4),
          _row(t, 'Sounds', 'Quiet clicks. Off while the phone is on silent.', _sound, (on) {
            setState(() => _sound = on);
            widget.settings.onSound(on);
          }),
          _row(t, 'Haptics', 'A light buzz when you choose, send or answer.', _haptics, (on) {
            setState(() => _haptics = on);
            widget.settings.onHaptics(on);
          }),
        ],
      ),
    );
  }

  Widget _row(AppTokens t, String label, String note, bool on, ValueChanged<bool> flip) => MergeSemantics(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(label, style: t.ui.copyWith(fontSize: 15, fontWeight: FontWeight.w500, color: t.text)),
                    Text(note, style: t.ui.copyWith(fontSize: 13, height: 18 / 13, color: t.muted)),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              Switch(
                value: on,
                activeThumbColor: t.bg,
                activeTrackColor: t.text,
                inactiveThumbColor: t.dim,
                inactiveTrackColor: t.raise2,
                trackOutlineColor: WidgetStatePropertyAll(t.lineStrong),
                onChanged: (next) {
                  flip(next);
                  // After the flip, so turning sounds on is heard and turning them off is not.
                  Tactile.toggled();
                },
              ),
            ],
          ),
        ),
      );
}
