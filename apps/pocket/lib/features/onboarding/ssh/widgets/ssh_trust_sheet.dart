import 'package:flutter/material.dart';

import '../../../../app/theme/theme.dart';
import '../../../../models/ssh_target.dart';
import '../ssh_type.dart';
import 'ssh_buttons.dart';
import 'ssh_code_block.dart';
import 'visual_host_key.dart';

/// First visit to a server: show its key and ask. True only on an explicit "Trust".
Future<bool> showSshTrustSheet(BuildContext context, {required SshTarget target, required SshHostKey key}) async {
  final sheet = context.components.sheet;
  final trusted = await showModalBottomSheet<bool>(
    context: context,
    barrierColor: sheet.barrier,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (context) => SafeArea(
      child: _TrustSheet(target: target, hostKey: key),
    ),
  );
  return trusted ?? false;
}

class _TrustSheet extends StatelessWidget {
  const _TrustSheet({required this.target, required this.hostKey});

  final SshTarget target;
  final SshHostKey hostKey;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final type = hostKey.type.replaceFirst('ssh-', '').toUpperCase();
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Is this your server?', style: t.title),
          const SizedBox(height: 8),
          Text.rich(
            TextSpan(
              children: [
                const TextSpan(text: 'First visit to '),
                TextSpan(
                  text: target.host,
                  style: t.code.copyWith(color: t.dim),
                ),
                const TextSpan(text: '. Pocket will remember this key and stop if it ever changes.'),
              ],
            ),
            style: t.prose.copyWith(fontSize: 15, height: 22 / 15),
          ),
          const SizedBox(height: 24),
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              VisualHostKey(fingerprint: hostKey.fingerprint),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('$type · SHA256', style: t.meta),
                    const SizedBox(height: 4),
                    Semantics(
                      label: 'Fingerprint ${hostKey.fingerprint}',
                      excludeSemantics: true,
                      child: Wrap(
                        spacing: 10,
                        runSpacing: 2,
                        children: [
                          for (final group in fingerprintGroups(hostKey.fingerprint)) Text(group, style: t.code),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 24),
          Text('Check it on the server', style: t.meta),
          const SizedBox(height: 8),
          const SshCodeBlock(code: 'ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub'),
          const SizedBox(height: 24),
          SshPrimaryButton(label: 'Trust this server', onTap: () => Navigator.of(context).pop(true)),
          SshQuietButton(label: 'Cancel', onTap: () => Navigator.of(context).pop(false)),
        ],
      ),
    );
  }
}
