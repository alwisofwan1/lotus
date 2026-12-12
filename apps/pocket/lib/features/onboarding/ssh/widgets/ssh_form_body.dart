import 'package:flutter/material.dart';

import '../../../../app/theme/theme.dart';
import '../../../../models/ssh_target.dart';
import '../ssh_type.dart';
import '../ssh_view.dart';
import 'ssh_buttons.dart';
import 'ssh_code_block.dart';
import 'ssh_phase_frame.dart';
import 'ssh_route.dart';

class SshFormBody extends StatelessWidget {
  const SshFormBody({
    required this.server,
    required this.name,
    required this.keyLine,
    required this.serverError,
    required this.routeLabel,
    required this.onChanged,
    required this.onConnect,
    super.key,
  });

  final TextEditingController server;
  final TextEditingController name;

  /// The `authorized_keys` line, or null while the key is first being made.
  final String? keyLine;
  final String? serverError;
  final String routeLabel;
  final VoidCallback onChanged;
  final VoidCallback onConnect;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return SshPhaseFrame(
      title: 'Connect a server',
      route: SshRoute(state: RouteState.waiting, server: routeLabel),
      actions: [
        ValueListenableBuilder(
          valueListenable: server,
          builder: (_, value, _) =>
              SshPrimaryButton(label: 'Connect', onTap: value.text.trim().isEmpty ? null : onConnect),
        ),
      ],
      children: [
        Text('Server', style: t.meta),
        const SizedBox(height: 8),
        SshField(
          controller: server,
          hint: 'user@host',
          mono: true,
          autofocus: true,
          keyboardType: TextInputType.emailAddress,
          error: serverError != null,
          onChanged: (_) => onChanged(),
          onSubmitted: (_) => onConnect(),
        ),
        const SizedBox(height: 10),
        _Understood(controller: server, error: serverError),
        const SizedBox(height: 24),
        Text('This phone', style: t.meta),
        const SizedBox(height: 8),
        SshField(controller: name, hint: 'Lotus Pocket'),
        const SizedBox(height: 16),
        _KeyRow(line: keyLine),
      ],
    );
  }
}

/// What the server field understood, as user, host and port tags; or why it cannot.
class _Understood extends StatelessWidget {
  const _Understood({required this.controller, required this.error});

  final TextEditingController controller;
  final String? error;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return ValueListenableBuilder(
      valueListenable: controller,
      builder: (context, value, _) {
        final shown = error;
        if (shown != null) return Text(shown, style: t.meta.copyWith(color: t.error));
        if (value.text.trim().isEmpty) return Text('user@host, or user@host:port', style: t.meta);
        return switch (readSshTarget(value.text)) {
          SshTargetReadable(:final target) => Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              _Tag(name: 'user', value: target.user),
              _Tag(name: 'host', value: target.host),
              _Tag(name: 'port', value: '${target.port}'),
            ],
          ),
          SshTargetUnreadable(:final reason) => Text(reason, style: t.meta),
        };
      },
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag({required this.name, required this.value});

  final String name;
  final String value;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Container(
      height: 24,
      padding: const EdgeInsets.symmetric(horizontal: 8),
      decoration: BoxDecoration(color: t.raise2, borderRadius: context.shape.radius(ShapeRole.tag)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(name, style: t.meta.copyWith(fontSize: 12)),
          const SizedBox(width: 5),
          Text(value, style: t.meta.copyWith(fontSize: 12, color: t.dim)),
        ],
      ),
    );
  }
}

class _KeyRow extends StatelessWidget {
  const _KeyRow({required this.line});

  final String? line;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final shown = line;
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 64),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(color: t.raise2, borderRadius: context.shape.radius(ShapeRole.key)),
            child: Icon(Icons.key_outlined, size: 20, color: t.dim),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text("This phone's key", style: t.label),
                const SizedBox(height: 2),
                Text('Only makes pairing codes. Lost this phone? Delete its line on the server too.', style: t.meta),
              ],
            ),
          ),
          const SizedBox(width: 8),
          if (shown != null) CopyChip(text: shown) else const SizedBox(width: 44),
        ],
      ),
    );
  }
}

/// One input on these screens: raised fill, hairline ring, a stronger ring in focus.
class SshField extends StatelessWidget {
  const SshField({
    required this.controller,
    required this.hint,
    this.mono = false,
    this.autofocus = false,
    this.error = false,
    this.obscure = false,
    this.suffix,
    this.keyboardType,
    this.onChanged,
    this.onSubmitted,
    super.key,
  });

  final TextEditingController controller;
  final String hint;
  final bool mono;
  final bool autofocus;
  final bool error;
  final bool obscure;
  final Widget? suffix;
  final TextInputType? keyboardType;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final base = (mono ? t.mono : t.ui).copyWith(fontSize: 15, height: 20 / 15);
    final radius = context.shape.radius(ShapeRole.field);
    OutlineInputBorder ring(Color color, double width) => OutlineInputBorder(
      borderRadius: radius,
      borderSide: BorderSide(color: color, width: width),
    );
    return TextField(
      controller: controller,
      autofocus: autofocus,
      keyboardType: keyboardType,
      autocorrect: false,
      enableSuggestions: false,
      obscureText: obscure,
      textInputAction: onSubmitted == null ? TextInputAction.next : TextInputAction.go,
      onChanged: onChanged,
      onSubmitted: onSubmitted,
      style: base.copyWith(color: t.text),
      cursorColor: t.text,
      decoration: InputDecoration(
        hintText: hint,
        hintStyle: base.copyWith(color: t.muted),
        filled: true,
        fillColor: t.raise,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
        suffixIcon: suffix,
        enabledBorder: ring(error ? t.error : t.lineStrong, error ? 1.5 : 1),
        focusedBorder: ring(error ? t.error : t.text, 1.5),
      ),
    );
  }
}
