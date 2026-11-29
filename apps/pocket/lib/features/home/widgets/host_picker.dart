import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/host_id.dart';

enum HostPickerState {
  connected,
  connecting,
  asleep,
  unavailable,
  expired,
  revoked;

  bool get needsPairing => this == expired || this == revoked;

  String get label => switch (this) {
    connected => 'Connected',
    connecting => 'Connecting',
    asleep => 'Asleep',
    unavailable => 'Not answering',
    expired => 'Key expired',
    revoked => 'Access revoked',
  };
}

class HostPickerEntry {
  const HostPickerEntry({
    required this.id,
    required this.label,
    required this.address,
    required this.standalone,
    required this.state,
    required this.waiting,
    required this.working,
    this.silence,
  });

  final HostId id;
  final String label;
  final String address;
  final bool standalone;
  final HostPickerState state;
  final int waiting;
  final int working;
  final Duration? silence;
}

class HostPickerPill extends StatelessWidget {
  const HostPickerPill({
    required this.label,
    required this.state,
    required this.onPressed,
    super.key,
  });

  final String label;
  final HostPickerState state;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return TextButton.icon(
      style: TextButton.styleFrom(
        backgroundColor: t.raise2,
        foregroundColor: t.dim,
        padding: const EdgeInsets.symmetric(horizontal: 12),
      ),
      onPressed: onPressed,
      icon: _StatusDot(state: state),
      label: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(
            child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
          ),
          const Icon(Icons.expand_more, size: 16),
        ],
      ),
    );
  }
}

class HostPickerSheet extends StatelessWidget {
  const HostPickerSheet({
    required this.hosts,
    required this.selected,
    required this.onSelect,
    required this.onPair,
    super.key,
  });

  final List<HostPickerEntry> hosts;
  final HostId? selected;
  final ValueChanged<HostId?> onSelect;
  final ValueChanged<String?> onPair;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return SafeArea(
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 10),
            child: Text(
              'Macs',
              style: t.serif.copyWith(fontSize: 24, color: t.text),
            ),
          ),
          if (hosts.length > 1)
            _tile(
              context,
              title: 'All Macs',
              icon: Icons.layers_outlined,
              subtitle: _activity(
                context,
                hosts.fold<int>(0, (total, h) => total + h.waiting),
                hosts.fold<int>(0, (total, h) => total + h.working),
              ),
              active: selected == null,
              onTap: () => onSelect(null),
            ),
          for (final host in hosts)
            _tile(
              context,
              title: host.label,
              icon: host.standalone ? Icons.storage_outlined : Icons.computer,
              state: host.state,
              subtitle: host.state == HostPickerState.connected
                  ? _activity(
                      context,
                      host.waiting,
                      host.working,
                      resting: 'Connected',
                    )
                  : Text(
                      _statusWords(host),
                      style: TextStyle(
                        color: host.state.needsPairing ? t.error : t.muted,
                      ),
                    ),
              active: selected == host.id || hosts.length == 1,
              onTap: () => onSelect(host.id),
              action: host.state.needsPairing
                  ? TextButton(
                      onPressed: () => onPair(host.address),
                      child: const Text('Pair again'),
                    )
                  : null,
            ),
          const Divider(),
          ListTile(
            leading: const Icon(Icons.add),
            title: const Text('Pair another Mac'),
            onTap: () => onPair(null),
          ),
        ],
      ),
    );
  }

  Widget _tile(
    BuildContext context, {
    required String title,
    required IconData icon,
    required Widget subtitle,
    required bool active,
    required VoidCallback onTap,
    HostPickerState? state,
    Widget? action,
  }) {
    final t = context.tokens;
    return ListTile(
      shape: RoundedRectangleBorder(borderRadius: context.shape.radius(ShapeRole.row)),
      selected: active,
      selectedColor: t.text,
      selectedTileColor: t.raise2,
      onTap: onTap,
      leading: Stack(
        clipBehavior: Clip.none,
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: t.bg,
              borderRadius: context.shape.radius(ShapeRole.row),
            ),
            child: Icon(icon, size: 20, color: t.dim),
          ),
          if (state != null)
            Positioned(right: 0, bottom: 0, child: _StatusDot(state: state)),
        ],
      ),
      title: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis),
      subtitle: subtitle,
      trailing: action ?? (active ? const Icon(Icons.check, size: 20) : null),
    );
  }

  Widget _activity(
    BuildContext context,
    int waiting,
    int working, {
    String resting = 'No active agents',
  }) {
    final t = context.tokens;
    return Text.rich(
      TextSpan(
        style: TextStyle(color: t.muted),
        children: [
          if (waiting > 0)
            TextSpan(
              text: '$waiting need you',
              style: TextStyle(color: t.waiting),
            ),
          if (waiting > 0 && working > 0) const TextSpan(text: ' · '),
          if (working > 0) TextSpan(text: '$working working'),
          if (waiting == 0 && working == 0) TextSpan(text: resting),
        ],
      ),
    );
  }

  static String _statusWords(HostPickerEntry host) {
    final silence = host.silence;
    if (host.state.needsPairing ||
        silence == null ||
        host.state == HostPickerState.connecting) {
      return host.state.label;
    }
    final age = silence.inDays > 0
        ? '${silence.inDays} d ago'
        : silence.inHours > 0
        ? '${silence.inHours} h ago'
        : silence.inMinutes > 0
        ? '${silence.inMinutes} min ago'
        : 'just now';
    return '${host.state.label} · seen $age';
  }
}

class _StatusDot extends StatelessWidget {
  const _StatusDot({required this.state});
  final HostPickerState state;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final color = switch (state) {
      HostPickerState.connected => t.live,
      HostPickerState.expired || HostPickerState.revoked => t.error,
      _ => t.lineStrong,
    };
    return DecoratedBox(
      decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      child: const SizedBox.square(dimension: 7),
    );
  }
}
