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
    this.volume = 1,
    this.onVolume,
  });

  final bool sound;
  final bool haptics;
  final ValueChanged<bool> onSound;
  final ValueChanged<bool> onHaptics;

  /// Sound volume, 0..1; null [onVolume] hides the slider.
  final double volume;
  final ValueChanged<double>? onVolume;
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
  late double _volume = widget.settings.volume;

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
          if (widget.settings.onVolume case final onVolume?) _volumeRow(t, onVolume),
          _row(t, 'Haptics', 'A light buzz when you choose, send or answer.', _haptics, (on) {
            setState(() => _haptics = on);
            widget.settings.onHaptics(on);
          }),
        ],
      ),
    );
  }

  /// Moves live; the release plays one click at the new level, so it is heard, not guessed.
  Widget _volumeRow(AppTokens t, ValueChanged<double> onVolume) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Row(
          children: [
            Text('Volume', style: t.ui.copyWith(fontSize: 13, color: _sound ? t.dim : t.faint)),
            Expanded(
              child: SliderTheme(
                data: SliderThemeData(
                  activeTrackColor: t.text,
                  inactiveTrackColor: t.raise2,
                  thumbColor: t.text,
                  overlayColor: t.line,
                  disabledActiveTrackColor: t.lineStrong,
                  disabledInactiveTrackColor: t.raise2,
                  disabledThumbColor: t.lineStrong,
                  trackHeight: 3,
                ),
                child: Slider(
                  value: _volume,
                  semanticFormatterCallback: (v) => 'Volume ${(v * 100).round()}%',
                  onChanged: _sound
                      ? (v) {
                          setState(() => _volume = v);
                          onVolume(v);
                        }
                      : null,
                  onChangeEnd: (_) => Tactile.sound(Cue.select),
                ),
              ),
            ),
            SizedBox(
              width: 40,
              child: Text(
                '${(_volume * 100).round()}%',
                textAlign: TextAlign.right,
                style: t.mono.copyWith(fontSize: 12, color: _sound ? t.dim : t.faint),
              ),
            ),
          ],
        ),
      );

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
