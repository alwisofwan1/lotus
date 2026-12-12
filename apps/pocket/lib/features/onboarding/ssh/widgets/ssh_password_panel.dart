import 'package:flutter/material.dart';

import '../../../../app/theme/theme.dart';
import '../ssh_type.dart';
import 'ssh_code_block.dart';
import 'ssh_form_body.dart';

/// "Password once": the server password adds this phone's key, then is forgotten.
/// The manual line stays one tap away for servers that take keys only.
class SshPasswordPanel extends StatefulWidget {
  const SshPasswordPanel({
    required this.controller,
    required this.user,
    required this.refused,
    required this.manualCommand,
    required this.onSubmit,
    super.key,
  });

  final TextEditingController controller;
  final String user;
  final bool refused;
  final String? manualCommand;
  final VoidCallback onSubmit;

  @override
  State<SshPasswordPanel> createState() => _SshPasswordPanelState();
}

class _SshPasswordPanelState extends State<SshPasswordPanel> {
  bool _shown = false;
  bool _manual = false;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final manual = widget.manualCommand;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Password for ${widget.user}', style: t.meta),
        const SizedBox(height: 8),
        SshField(
          controller: widget.controller,
          hint: 'Server password',
          mono: true,
          autofocus: !widget.refused,
          obscure: !_shown,
          error: widget.refused,
          keyboardType: TextInputType.visiblePassword,
          onSubmitted: (_) => widget.onSubmit(),
          suffix: IconButton(
            tooltip: _shown ? 'Hide password' : 'Show password',
            onPressed: () => setState(() => _shown = !_shown),
            icon: Icon(_shown ? Icons.visibility_off_outlined : Icons.visibility_outlined, size: 20, color: t.muted),
          ),
        ),
        const SizedBox(height: 8),
        if (widget.refused) ...[
          Text('That password did not work.', style: t.meta.copyWith(color: t.error)),
          const SizedBox(height: 16),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: BoxDecoration(color: t.raise2, borderRadius: context.shape.radius(ShapeRole.block)),
            child: Text(
              'If this server only allows keys, there is no password to try. Add the key from another device instead.',
              style: t.meta.copyWith(color: t.dim),
            ),
          ),
        ] else
          Row(
            children: [
              Icon(Icons.lock_outline_rounded, size: 13, color: t.muted),
              const SizedBox(width: 5),
              Expanded(child: Text('Used once to add the key. Never saved.', style: t.meta)),
            ],
          ),
        if (manual != null) ...[
          const SizedBox(height: 24),
          Divider(height: 1, thickness: 1, color: t.line),
          Semantics(
            button: true,
            expanded: _manual,
            child: InkWell(
              onTap: () => setState(() => _manual = !_manual),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 60),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            'Add it from another device',
                            style: t.label.copyWith(fontWeight: FontWeight.w400, color: t.dim),
                          ),
                          const SizedBox(height: 2),
                          Text('Copy one line to authorized_keys', style: t.meta),
                        ],
                      ),
                    ),
                    AnimatedRotation(
                      turns: _manual ? 0.25 : 0,
                      duration: AppMotion.of(context, AppMotion.swap),
                      curve: AppMotion.curve,
                      child: Icon(Icons.chevron_right_rounded, size: 20, color: t.faint),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (_manual) SshCodeBlock(code: manual, note: 'Only makes pairing codes'),
        ],
      ],
    );
  }
}
