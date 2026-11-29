import 'package:flutter/material.dart';

import '../../data/fleet_store.dart';
import '../../models/host_id.dart';
import '../shared/agent_mutations.dart';
import 'project_presentation.dart';
import 'spawn_choice.dart';
import 'widgets/starting_screen.dart';

/// Creates one agent, then waits until it exists.
/// Its own file because the wait pushed `home_screen.dart` past the 300-line limit. The request
/// still goes through [AgentMutations] (biometric gate, credential freshness; ADR-8, ADR-12 no. 2).
/// [guard] is the screen's one-gesture-at-a-time flag, handed in so it stays there.
Future<bool> startAgentAndWatch(
  BuildContext context, {
  required FleetStore fleet,
  required ProjectRef project,
  required ProjectPresentation shown,
  required SpawnChoice choice,
  required String? brief,
  required AgentMutations mutations,
  required Future<bool> Function(Future<bool> Function()) guard,
}) async {
  // Dicatat *sebelum* permintaannya, supaya “cell yang belum ada sebelumnya” punya arti.
  final before = fleet.inProject(project).map((c) => c.ref).toSet();

  final runner = choice.runner;
  final started = await guard(
    () => mutations.start(
      context,
      host: project.host,
      workspaceId: project.workspaceId,
      provider: runner.id,
      // Only for a runner the operator defined; a native id needs no override.
      runnerId: runner.isCustom ? runner.id : null,
      label: runner.label,
      initialPrompt: brief,
      permissionMode: choice.posture,
      // Named in the OS prompt only when it was moved off where this runner rests.
      permissionLabel: choice.postureIsResting ? null : choice.postureLabel,
      model: choice.model,
      effort: choice.effort,
      profileId: choice.profile,
      tui: choice.tui,
    ),
  );
  if (!started || !context.mounted) return started;

  await _showStarting(
    context,
    fleet: fleet,
    project: project,
    before: before,
    runner: runner.label,
    tuning: choice.tuningSummary,
    path: shown.path,
    machine: shown.host,
  );
  return started;
}

/// Shows [StartingScreen] until the cell exists, then closes it.
/// Waits for a cell not seen before, not for `SpawnedCell.paneId`, which may be empty and would
/// hang forever on a host that answers `{}`.
Future<void> _showStarting(
  BuildContext context, {
  required FleetStore fleet,
  required ProjectRef project,
  required Set<CellRef> before,
  required String runner,
  required String? tuning,
  required String path,
  required String machine,
}) async {
  final navigator = Navigator.of(context);
  var closed = false;

  void watch() {
    if (closed) return;
    if (!fleet.inProject(project).any((c) => !before.contains(c.ref))) return;
    closed = true;
    // Barisnya sekarang ada di Home, dan composer sudah mengarah ke sana. Membuka agennya
    // otomatis akan memutuskan sesuatu yang belum diputuskan — lihat `HomeComposer`.
    if (navigator.canPop()) navigator.pop();
  }

  fleet.addListener(watch);
  try {
    await navigator.push(
      MaterialPageRoute<void>(
        builder: (context) => StartingScreen(
          runner: runner,
          tuning: tuning,
          path: path,
          machine: machine,
          // Berhenti menunggu. Agennya tetap lahir — lihat doc [StartingScreen].
          onDismiss: () => Navigator.of(context).pop(),
        ),
      ),
    );
  } finally {
    closed = true;
    fleet.removeListener(watch);
  }
}
