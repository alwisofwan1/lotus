import 'package:flutter/material.dart';

import '../../../../app/theme/theme.dart';
import '../../../../data/ssh_pairing_outcome.dart';
import '../ssh_type.dart';
import '../ssh_view.dart';
import 'ssh_buttons.dart';
import 'ssh_code_block.dart';
import 'ssh_password_panel.dart';
import 'ssh_phase_frame.dart';
import 'ssh_route.dart';
import 'visual_host_key.dart';

const Map<SshStep, String> _stepNames = {
  SshStep.addingKey: "Adding this phone's key",
  SshStep.loggingIn: 'Logging in',
  SshStep.gettingCode: 'Getting a pairing code',
  SshStep.pairing: 'Pairing this phone',
};

const Map<SshStep, String> _stepDone = {
  SshStep.addingKey: "Added this phone's key",
  SshStep.loggingIn: 'Logged in',
  SshStep.gettingCode: 'Got a pairing code',
  SshStep.pairing: 'Paired',
};

class SshProgressBody extends StatelessWidget {
  const SshProgressBody({
    required this.step,
    required this.took,
    required this.server,
    required this.onCancel,
    this.withPassword = false,
    super.key,
  });

  /// Shows the key-adding step first; only the password path has it.
  final bool withPassword;
  final SshStep step;
  final Map<SshStep, Duration> took;
  final String server;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    return SshPhaseFrame(
      title: 'Connecting',
      route: SshRoute(state: RouteState.during(step), server: server),
      actions: [SshQuietButton(label: 'Cancel', onTap: onCancel)],
      children: [
        for (final s in SshStep.values)
          if (withPassword || s != SshStep.addingKey)
            _StepRow(
              label: s.index < step.index ? _stepDone[s]! : _stepNames[s]!,
              state: s.index < step.index ? _StepState.done : (s == step ? _StepState.now : _StepState.later),
              took: took[s],
            ),
        if (withPassword) ...[
          const SizedBox(height: 16),
          Text('The password is gone from this phone. Next time, Connect uses the key.', style: context.tokens.meta),
        ],
      ],
    );
  }
}

enum _StepState { done, now, later }

class _StepRow extends StatelessWidget {
  const _StepRow({required this.label, required this.state, required this.took});

  final String label;
  final _StepState state;
  final Duration? took;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final ink = switch (state) {
      _StepState.done => t.dim,
      _StepState.now => t.text,
      _StepState.later => t.muted,
    };
    final seconds = took == null ? null : '${(took!.inMilliseconds / 1000).toStringAsFixed(1)} s';
    return SizedBox(
      height: 44,
      child: Row(
        children: [
          _StepDot(state: state),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              label,
              style: t.label.copyWith(
                color: ink,
                fontWeight: state == _StepState.now ? FontWeight.w500 : FontWeight.w400,
              ),
            ),
          ),
          if (seconds != null) Text(seconds, style: t.mono.copyWith(fontSize: 12, color: t.muted)),
        ],
      ),
    );
  }
}

class _StepDot extends StatelessWidget {
  const _StepDot({required this.state});

  final _StepState state;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Container(
      width: 18,
      height: 18,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: state == _StepState.done ? t.live : null,
        border: state == _StepState.done
            ? null
            : Border.all(color: state == _StepState.now ? t.text : t.faint, width: 1.5),
      ),
      alignment: Alignment.center,
      child: switch (state) {
        _StepState.done => Icon(Icons.check_rounded, size: 12, color: t.bg),
        _StepState.now => Container(
          width: 6,
          height: 6,
          decoration: BoxDecoration(color: t.live, shape: BoxShape.circle),
        ),
        _StepState.later => null,
      },
    );
  }
}

class SshFailureBody extends StatelessWidget {
  const SshFailureBody({
    required this.view,
    required this.server,
    required this.onTryAgain,
    required this.onForgetKey,
    required this.onCancel,
    required this.password,
    required this.user,
    required this.onAddKey,
    super.key,
  });

  final SshFailureView view;
  final String server;
  final TextEditingController password;
  final String user;
  final VoidCallback onAddKey;
  final VoidCallback onTryAgain;
  final VoidCallback onForgetKey;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final command = view.command;
    final details = view.details;
    final trusted = view.trusted;
    final presented = view.presented;
    return SshPhaseFrame(
      title: view.title,
      route: SshRoute(state: view.route, server: server),
      actions: switch (view.next) {
        SshNextMove.tryAgain => [SshPrimaryButton(label: 'Try again', onTap: onTryAgain)],
        SshNextMove.password => [
          ValueListenableBuilder(
            valueListenable: password,
            builder: (_, value, _) => SshPrimaryButton(
              label: view.passwordRefused ? 'Try again' : 'Add key and connect',
              onTap: value.text.isEmpty ? null : onAddKey,
            ),
          ),
          // For a key pasted from another device: try with the key alone.
          SshQuietButton(label: 'I added it. Try again', onTap: onTryAgain),
        ],
        SshNextMove.forgetKey => [
          SshSecondaryButton(label: 'Forget the old key', icon: Icons.fingerprint, onTap: onForgetKey),
          SshQuietButton(label: 'Cancel', onTap: onCancel),
        ],
      },
      children: [
        Text(view.body, style: t.prose),
        if (view.next == SshNextMove.password) ...[
          const SizedBox(height: 24),
          SshPasswordPanel(
            controller: password,
            user: user,
            refused: view.passwordRefused,
            manualCommand: command,
            onSubmit: () {
              if (password.text.isNotEmpty) onAddKey();
            },
          ),
        ] else if (command != null) ...[
          const SizedBox(height: 16),
          SshCodeBlock(code: command, note: view.commandNote),
        ],
        if (trusted != null && presented != null) ...[
          const SizedBox(height: 16),
          Row(
            children: [
              Expanded(
                child: _KeyCompare(label: 'Trusted', fingerprint: trusted.fingerprint, alarm: false),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: _KeyCompare(label: 'Now', fingerprint: presented.fingerprint, alarm: true),
              ),
            ],
          ),
        ],
        if (details != null) _Details(text: details),
      ],
    );
  }
}

class _KeyCompare extends StatelessWidget {
  const _KeyCompare({required this.label, required this.fingerprint, required this.alarm});

  final String label;
  final String fingerprint;
  final bool alarm;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final groups = fingerprintGroups(fingerprint);
    final short = groups.length < 3 ? groups.join(' ') : '${groups[0]} ${groups[1]} … ${groups.last}';
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: t.raise,
        borderRadius: context.shape.radius(ShapeRole.card),
        border: Border.all(color: alarm ? t.error : t.lineStrong, width: alarm ? 1.5 : 1),
      ),
      child: Semantics(
        label: '$label key $fingerprint',
        excludeSemantics: true,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label, style: t.meta.copyWith(color: alarm ? t.error : t.muted)),
            const SizedBox(height: 10),
            VisualHostKey(fingerprint: fingerprint),
            const SizedBox(height: 10),
            Text(
              short,
              style: t.mono.copyWith(fontSize: 12, color: t.dim),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
      ),
    );
  }
}

class _Details extends StatelessWidget {
  const _Details({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Theme(
      data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
      child: ExpansionTile(
        tilePadding: EdgeInsets.zero,
        childrenPadding: const EdgeInsets.only(bottom: 8),
        expandedAlignment: Alignment.centerLeft,
        iconColor: t.muted,
        collapsedIconColor: t.muted,
        title: Text('Details', style: t.meta),
        children: [
          SelectableText(
            text,
            style: t.mono.copyWith(fontSize: 12, height: 18 / 12, color: t.muted),
          ),
        ],
      ),
    );
  }
}

class SshPairedBody extends StatelessWidget {
  const SshPairedBody({required this.server, required this.hostLabel, required this.onOpen, super.key});

  final String server;
  final String hostLabel;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
      child: Column(
        children: [
          const Spacer(),
          SshRoute(state: RouteState.paired, server: server),
          const SizedBox(height: 32),
          Text('$hostLabel is paired', textAlign: TextAlign.center, style: t.display),
          const SizedBox(height: 8),
          Text(
            'Terminals and agents on this server. Chat lives on your Mac.',
            textAlign: TextAlign.center,
            style: t.prose,
          ),
          const Spacer(flex: 2),
          SshPrimaryButton(label: 'Open', onTap: onOpen),
        ],
      ),
    );
  }
}
