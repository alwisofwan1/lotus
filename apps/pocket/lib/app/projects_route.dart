import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../data/fleet_store.dart';
import 'theme/theme.dart';
import '../features/home/add_project.dart';
import '../features/home/projects_screen.dart';
import '../features/home/widgets/host_picker.dart';
import '../features/home/widgets/needs_you.dart';
import '../hosts/credentials.dart';
import '../hosts/host_failure.dart';
import '../hosts/paired_host.dart';
import '../hosts/host_registry.dart';
import '../models/cell.dart';
import '../models/host_id.dart';

/// The project index, wired to the two things that can change under it.
///
/// **A widget of its own so the wiring can be tested.** It was four lines inside
/// `PocketApp` until 2026-09-11, and those four lines held a bug no widget test could
/// reach: the list of machines that will take a project was computed once, when the route
/// was built, while `hostCaps` arrive on a `hello` frame seconds later. On a real phone the
/// door never appeared against a VPS that was advertising it — and Diagnostics, which
/// listens, printed the flag on the same screen.
///
/// So it listens to **both** sources: [FleetStore] for what is running, which
/// [ProjectsScreen] already watches, and [HostRegistry] for what each machine says it can
/// do. Everything else reactive on this screen hangs off the first; capabilities only ever
/// came from the second.
class ProjectsRoute extends StatefulWidget {
  const ProjectsRoute({
    required this.registry,
    required this.fleet,
    required this.hostLabel,
    required this.onOpenProject,
    required this.onOpenAgent,
    required this.onOpenDiagnostics,
    required this.onRefresh,
    required this.onAddProject,
    this.credentials,
    this.onPairHost,
    this.loadAsk,
    this.onAnswer,
    this.notificationsOff,
    this.onTurnOnNotifications,
    super.key,
  });

  final HostRegistry registry;
  final FleetStore fleet;
  final String Function(HostId host) hostLabel;
  final void Function(ProjectRef project) onOpenProject;
  final void Function(Cell cell) onOpenAgent;
  final VoidCallback onOpenDiagnostics;
  final Future<void> Function() onRefresh;
  final void Function(AddProjectChoice choice) onAddProject;
  final Credentials? credentials;
  final ValueChanged<String?>? onPairHost;
  final LoadAsk? loadAsk;
  final AnswerAsk? onAnswer;
  final ValueListenable<bool>? notificationsOff;
  final VoidCallback? onTurnOnNotifications;

  @override
  State<ProjectsRoute> createState() => _ProjectsRouteState();
}

class _ProjectsRouteState extends State<ProjectsRoute> {
  HostId? _selected;

  HostId? get _filter {
    final selected = _selected;
    return selected != null && widget.registry.statusOf(selected) != null
        ? selected
        : null;
  }

  HostPickerEntry _entry(HostStatus status) {
    final host = status.host;
    final fleet = widget.fleet;
    final credential = widget.credentials;
    final state = switch (status.failure) {
      CredentialRevoked() => HostPickerState.revoked,
      CredentialExpired() => HostPickerState.expired,
      _
          when credential != null &&
              (!credential.isUsable(host.id) ||
                  credential.pastCeiling(host.id)) =>
        HostPickerState.expired,
      HostAsleep() => HostPickerState.asleep,
      _ when fleet.isStale(host.id) || status.failure != null =>
        HostPickerState.unavailable,
      _ when status.connected || fleet.lastHeardFrom(host.id) != null =>
        HostPickerState.connected,
      _ => HostPickerState.connecting,
    };
    var waiting = 0;
    var working = 0;
    for (final cell in fleet.cells.where(
      (c) => c.host == host.id && c.isAlive,
    )) {
      if (cell.needsInput) waiting++;
      if (const {'running', 'working', 'compacting'}.contains(cell.turn)) {
        working++;
      }
    }
    final name = widget.hostLabel(host.id);
    return HostPickerEntry(
      id: host.id,
      label: name.isEmpty
          ? (host.label.isEmpty ? host.id.value : host.label)
          : name,
      address: host.baseUri.toString(),
      standalone: host.mode == 'standalone',
      state: state,
      waiting: waiting,
      working: working,
      silence: fleet.silenceOf(host.id),
    );
  }

  Future<void> _pickHost(BuildContext context) async {
    final result =
        await showModalBottomSheet<
          ({HostId? host, bool pairing, String? address})
        >(
          context: context,
          useSafeArea: true,
          isScrollControlled: true,
          backgroundColor: context.tokens.bg,
          barrierColor: context.components.sheet.barrier,
          builder: (context) => ListenableBuilder(
            listenable: Listenable.merge([
              widget.registry,
              widget.fleet,
              widget.credentials,
            ]),
            builder: (context, _) => HostPickerSheet(
              hosts: widget.registry.statuses
                  .map(_entry)
                  .toList(growable: false),
              selected: _filter,
              onSelect: (host) => Navigator.pop(context, (
                host: host,
                pairing: false,
                address: null,
              )),
              onPair: (address) => Navigator.pop(context, (
                host: null,
                pairing: true,
                address: address,
              )),
            ),
          ),
        );
    if (!mounted || result == null) return;
    if (result.pairing) {
      widget.onPairHost?.call(result.address);
    } else {
      setState(
        () => _selected = widget.registry.hosts.length > 1 ? result.host : null,
      );
    }
  }

  Widget? _pill(BuildContext context, HostId? filter) {
    final hosts = widget.registry.statuses.map(_entry).toList(growable: false);
    if (widget.onPairHost == null || hosts.isEmpty) return null;
    final selected = hosts.length == 1
        ? hosts.single
        : hosts.where((host) => host.id == filter).firstOrNull;
    return HostPickerPill(
      label: selected?.label ?? 'All machines',
      state:
          selected?.state ??
          (hosts.any((h) => h.state == HostPickerState.connected)
              ? HostPickerState.connected
              : HostPickerState.unavailable),
      onPressed: () => _pickHost(context),
    );
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([
      widget.registry,
      widget.fleet,
      widget.credentials,
    ]),
    builder: (context, _) {
      final filter = _filter;
      return ProjectsScreen(
        fleet: widget.fleet,
        hostLabel: widget.hostLabel,
        hostFilter: filter,
        hostPicker: _pill(context, filter),
        onOpenProject: widget.onOpenProject,
        onOpenAgent: widget.onOpenAgent,
        onOpenDiagnostics: widget.onOpenDiagnostics,
        onRefresh: widget.onRefresh,
        addTargets: [
          for (final host in widget.registry.hosts)
            if ((filter == null || filter == host.id) &&
                (host.canCloneProjects || host.canBrowseProjects))
              AddProjectTarget(
                host: host.id,
                canClone: host.canCloneProjects,
                canBrowse: host.canBrowseProjects,
              ),
        ],
        onAddProject: widget.onAddProject,
        loadAsk: widget.loadAsk,
        onAnswer: widget.onAnswer,
        notificationsOff: widget.notificationsOff,
        onTurnOnNotifications: widget.onTurnOnNotifications,
      );
    },
  );
}
