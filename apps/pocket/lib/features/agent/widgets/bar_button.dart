import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// One button on the terminal work bar: a text label, **or** a drawn shape.
///
/// [glyph] exists because `⌕` (used for search) is `U+2315 TELEPHONE RECORDER`: it is in the
/// bundled font, so no tofu, but it is the wrong shape. A control at the end of its range
/// stays in place and goes inert rather than vanishing; [on] fills it for a state-reporting one.
class BarButton extends StatelessWidget {
  const BarButton({
    required this.semantics,
    required this.enabled,
    required this.onTap,
    this.label,
    this.glyph,
    this.on = false,
    super.key,
  });

  /// Teks di tombol. Null ketika [glyph] yang dipakai; tepat satu dari keduanya ada.
  final String? label;
  final Widget? glyph;

  /// Yang dibacakan pembaca layar. Bukan turunan dari bentuknya — lihat [build].
  final String semantics;

  final bool enabled;
  final VoidCallback onTap;
  final bool on;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Semantics(
      button: true,
      enabled: enabled,
      toggled: on,
      label: semantics,
      child: InkWell(
        onTap: enabled ? onTap : null,
        borderRadius: context.shape.radius(ShapeRole.key),
        child: Container(
          width: kMinHitTarget,
          height: kMinHitTarget,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: on ? t.text : null,
            borderRadius: context.shape.radius(ShapeRole.key),
          ),
          // Dikecualikan dari semantik, dan angkanya diukur: tanpa ini node tombol ini
          // berlabel `Keys off — turn on\n⌨`, jadi pembaca layar membacakan hiasannya.
          // Dengan ini labelnya persis [semantics].
          child: ExcludeSemantics(
            child:
                glyph ??
                Text(
                  label!,
                  style: t.mono.copyWith(
                    fontSize: 13,
                    height: 1,
                    // `faint` is ornament-only by the token rules, and a spent control is
                    // exactly that: still visible, no longer a sentence.
                    color: on ? t.bg : (enabled ? t.dim : t.faint),
                  ),
                ),
          ),
        ),
      ),
    );
  }
}
