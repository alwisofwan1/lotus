import 'package:flutter/material.dart';

import '../../../../app/theme/theme.dart';
import '../ssh_type.dart';

/// The primary action: an inversion (text fill, ground ink), never a hue. DESIGN.md §2 rule 4.
class SshPrimaryButton extends StatelessWidget {
  const SshPrimaryButton({required this.label, required this.onTap, this.icon, super.key});

  final String label;
  final VoidCallback? onTap;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return _SshButton(label: label, onTap: onTap, icon: icon, fill: t.text, ink: t.bg);
  }
}

class SshSecondaryButton extends StatelessWidget {
  const SshSecondaryButton({required this.label, required this.onTap, this.icon, super.key});

  final String label;
  final VoidCallback? onTap;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return _SshButton(label: label, onTap: onTap, icon: icon, fill: t.raise2, ink: t.text);
  }
}

class SshQuietButton extends StatelessWidget {
  const SshQuietButton({required this.label, required this.onTap, super.key});

  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return _SshButton(label: label, onTap: onTap, fill: Colors.transparent, ink: t.dim, height: 48);
  }
}

class _SshButton extends StatelessWidget {
  const _SshButton({
    required this.label,
    required this.onTap,
    required this.fill,
    required this.ink,
    this.icon,
    this.height = 52,
  });

  final String label;
  final VoidCallback? onTap;
  final Color fill;
  final Color ink;
  final IconData? icon;
  final double height;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final radius = context.shape.radius(ShapeRole.button);
    final enabled = onTap != null;
    return Semantics(
      button: true,
      enabled: enabled,
      child: Material(
        color: enabled || fill == Colors.transparent ? fill : t.raise,
        borderRadius: radius,
        child: InkWell(
          onTap: onTap,
          borderRadius: radius,
          child: SizedBox(
            height: height,
            width: double.infinity,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                if (icon != null) ...[Icon(icon, size: 18, color: enabled ? ink : t.faint), const SizedBox(width: 8)],
                Text(label, style: t.label.copyWith(color: enabled ? ink : t.faint)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
