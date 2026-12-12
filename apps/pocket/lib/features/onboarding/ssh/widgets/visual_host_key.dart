import 'package:flutter/material.dart';

import '../../../../app/theme/theme.dart';

/// 49 ink levels (0 to 3) for a 7×7 mirrored pattern of [fingerprint]. Same input, same picture.
List<int> visualKeyCells(String fingerprint) {
  var h = 2166136261;
  final half = <int>[];
  for (var i = 0; i < 28; i++) {
    h ^= fingerprint.codeUnitAt(i % fingerprint.length) + i * 31;
    h = (h * 16777619) & 0xFFFFFFFF;
    half.add(h % 4);
  }
  return [
    for (var r = 0; r < 7; r++)
      for (var c = 0; c < 7; c++) half[r * 4 + (c < 4 ? c : 6 - c)],
  ];
}

/// A server's host key drawn as a picture, so two keys differ at a glance (OpenSSH's VisualHostKey idea).
class VisualHostKey extends StatelessWidget {
  const VisualHostKey({required this.fingerprint, this.size = 64, super.key});

  final String fingerprint;
  final double size;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final inks = [Colors.transparent, t.faint, t.dim, t.text];
    final cells = visualKeyCells(fingerprint);
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        padding: const EdgeInsets.all(6),
        decoration: BoxDecoration(color: t.raise2, borderRadius: context.shape.radius(ShapeRole.block)),
        child: GridView.count(
          crossAxisCount: 7,
          mainAxisSpacing: 2,
          crossAxisSpacing: 2,
          physics: const NeverScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          children: [
            for (final level in cells)
              DecoratedBox(
                decoration: BoxDecoration(
                  color: inks[level],
                  borderRadius: const BorderRadius.all(Radius.circular(2)),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// `SHA256:abcd…` as groups of four, for reading aloud.
List<String> fingerprintGroups(String fingerprint) {
  final body = fingerprint.startsWith('SHA256:') ? fingerprint.substring(7) : fingerprint;
  return [for (var i = 0; i < body.length; i += 4) body.substring(i, (i + 4).clamp(0, body.length))];
}
