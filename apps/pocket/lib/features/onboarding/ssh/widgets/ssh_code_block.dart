import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../../app/theme/theme.dart';
import '../../../shared/tactile.dart';
import '../ssh_type.dart';

/// A command to run elsewhere, with Copy. "Copied" for 1.4 s, like message actions.
class SshCodeBlock extends StatelessWidget {
  const SshCodeBlock({required this.code, this.note, this.copyable = true, super.key});

  final String code;
  final String? note;
  final bool copyable;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(16, 14, 12, 12),
      decoration: BoxDecoration(color: t.raise2, borderRadius: context.shape.radius(ShapeRole.block)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SelectableText(code, style: t.code.copyWith(fontSize: 12.5, height: 19 / 12.5)),
          if (note != null || copyable) ...[
            const SizedBox(height: 10),
            Row(
              children: [
                if (note != null) ...[
                  Icon(Icons.lock_outline_rounded, size: 13, color: t.muted),
                  const SizedBox(width: 5),
                  Expanded(child: Text(note!, style: t.meta)),
                ] else
                  const Spacer(),
                if (copyable) CopyChip(text: code),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class CopyChip extends StatefulWidget {
  const CopyChip({required this.text, this.label = 'Copy', super.key});

  final String text;
  final String label;

  @override
  State<CopyChip> createState() => _CopyChipState();
}

class _CopyChipState extends State<CopyChip> {
  Timer? _reset;
  bool _copied = false;

  Future<void> _copy() async {
    await Clipboard.setData(ClipboardData(text: widget.text));
    Tactile.chose();
    if (!mounted) return;
    setState(() => _copied = true);
    _reset?.cancel();
    _reset = Timer(const Duration(milliseconds: 1400), () {
      if (mounted) setState(() => _copied = false);
    });
  }

  @override
  void dispose() {
    _reset?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final radius = context.shape.radius(ShapeRole.chip);
    return Semantics(
      button: true,
      label: _copied ? 'Copied' : widget.label,
      excludeSemantics: true,
      child: Material(
        color: t.raise,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(color: t.lineStrong),
        ),
        child: InkWell(
          onTap: _copy,
          borderRadius: radius,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 36, minWidth: 44),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(_copied ? Icons.check_rounded : Icons.copy_rounded, size: 14, color: t.text),
                  const SizedBox(width: 6),
                  Text(_copied ? 'Copied' : widget.label, style: t.label.copyWith(fontSize: 13)),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
