import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/host_id.dart';
import '../../shared/tactile.dart';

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

/// `● vps ⌄` beside the Projects title: which machine the list is showing.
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
    final shape = context.shape.radius(ShapeRole.pill);
    return Semantics(
      button: true,
      label: 'Showing $label, ${state.label}. Change machine',
      excludeSemantics: true,
      child: Material(
        color: t.raise2,
        borderRadius: shape,
        child: InkWell(
          borderRadius: shape,
          onTap: () {
            Tactile.chose();
            onPressed();
          },
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 32, maxWidth: 168),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(11, 0, 8, 0),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  _StatusDot(state: state, size: 7),
                  const SizedBox(width: 7),
                  Flexible(
                    child: Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: t.ui.copyWith(
                        fontSize: 13,
                        fontWeight: FontWeight.w500,
                        color: t.dim,
                      ),
                    ),
                  ),
                  const SizedBox(width: 2),
                  Icon(
                    Icons.keyboard_arrow_down_rounded,
                    size: 18,
                    color: t.muted,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The machines sheet: one card per machine, its state in words, amber only for "need you".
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
    final many = hosts.length > 1;
    return SafeArea(
      top: false,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Center(
            child: Container(
              width: 36,
              height: 4,
              margin: const EdgeInsets.only(top: 10, bottom: 14),
              decoration: BoxDecoration(
                color: t.lineStrong,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(22, 0, 22, 12),
            child: Text(
              'Machines',
              style: t.ui.copyWith(
                fontSize: 17,
                fontWeight: FontWeight.w600,
                color: t.text,
              ),
            ),
          ),
          Flexible(
            child: ListView(
              shrinkWrap: true,
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
              children: [
                if (many)
                  _HostRow(
                    title: 'All machines',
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
                  _HostRow(
                    title: host.label,
                    icon: host.standalone
                        ? Icons.dns_outlined
                        : Icons.laptop_mac_outlined,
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
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: t.ui.copyWith(
                              fontSize: 13,
                              color: host.state.needsPairing
                                  ? t.error
                                  : t.muted,
                            ),
                          ),
                    active: many && selected == host.id,
                    onTap: () => onSelect(host.id),
                    action: host.state.needsPairing
                        ? _Chip(
                            label: 'Pair again',
                            onTap: () => onPair(host.address),
                          )
                        : null,
                  ),
                const SizedBox(height: 2),
                _PairAnother(onTap: () => onPair(null)),
              ],
            ),
          ),
        ],
      ),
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
        style: t.ui.copyWith(fontSize: 13, color: t.muted),
        children: [
          if (waiting > 0)
            TextSpan(
              text: '$waiting need you',
              style: TextStyle(color: t.waiting, fontWeight: FontWeight.w500),
            ),
          if (waiting > 0 && working > 0) const TextSpan(text: ' · '),
          if (working > 0) TextSpan(text: '$working working'),
          if (waiting == 0 && working == 0) TextSpan(text: resting),
        ],
      ),
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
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

class _HostRow extends StatelessWidget {
  const _HostRow({
    required this.title,
    required this.icon,
    required this.subtitle,
    required this.active,
    required this.onTap,
    this.state,
    this.action,
  });

  final String title;
  final IconData icon;
  final Widget subtitle;
  final bool active;
  final VoidCallback onTap;
  final HostPickerState? state;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final radius = context.shape.radius(ShapeRole.row);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: t.raise,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(
            color: active ? t.text : t.line,
            width: active ? 1.5 : 1,
          ),
        ),
        child: InkWell(
          borderRadius: radius,
          onTap: () {
            Tactile.chose();
            onTap();
          },
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 64),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              child: Row(
                children: [
                  _DeviceTile(icon: icon, state: state),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: t.ui.copyWith(
                            fontSize: 15,
                            fontWeight: FontWeight.w500,
                            color: t.text,
                          ),
                        ),
                        const SizedBox(height: 2),
                        subtitle,
                      ],
                    ),
                  ),
                  if (action case final action?) ...[
                    const SizedBox(width: 10),
                    action,
                  ] else if (active) ...[
                    const SizedBox(width: 10),
                    Icon(Icons.check_rounded, size: 20, color: t.text),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _DeviceTile extends StatelessWidget {
  const _DeviceTile({required this.icon, this.state});

  final IconData icon;
  final HostPickerState? state;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final state = this.state;
    return SizedBox.square(
      dimension: 38,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: t.raise2,
                borderRadius: context.shape.radius(ShapeRole.chip),
              ),
              child: Icon(icon, size: 20, color: t.text),
            ),
          ),
          if (state != null)
            Positioned(
              right: -3,
              bottom: -3,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(color: t.raise, width: 2.5),
                ),
                child: _StatusDot(state: state, size: 11),
              ),
            ),
        ],
      ),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final radius = context.shape.radius(ShapeRole.pill);
    return Material(
      color: Colors.transparent,
      shape: RoundedRectangleBorder(
        borderRadius: radius,
        side: BorderSide(color: t.lineStrong),
      ),
      child: InkWell(
        borderRadius: radius,
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 32),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Center(
              widthFactor: 1,
              child: Text(
                label,
                style: t.ui.copyWith(
                  fontSize: 13,
                  fontWeight: FontWeight.w500,
                  color: t.text,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Dashed in the mockup; a hairline outline here, as Flutter draws no dashed border.
class _PairAnother extends StatelessWidget {
  const _PairAnother({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final radius = context.shape.radius(ShapeRole.row);
    return Material(
      color: Colors.transparent,
      shape: RoundedRectangleBorder(
        borderRadius: radius,
        side: BorderSide(color: t.lineStrong, width: 1.5),
      ),
      child: InkWell(
        borderRadius: radius,
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 52),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(Icons.add_rounded, size: 20, color: t.dim),
              const SizedBox(width: 8),
              Text(
                'Pair another machine',
                style: t.ui.copyWith(
                  fontSize: 15,
                  fontWeight: FontWeight.w500,
                  color: t.dim,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _StatusDot extends StatelessWidget {
  const _StatusDot({required this.state, required this.size});

  final HostPickerState state;
  final double size;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final color = switch (state) {
      HostPickerState.connected => t.live,
      HostPickerState.expired || HostPickerState.revoked => t.error,
      _ => t.muted,
    };
    return DecoratedBox(
      decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      child: SizedBox.square(dimension: size),
    );
  }
}
