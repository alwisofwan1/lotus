import '../../../models/runner_family.dart';

import '../../../models/bootstrap.dart';
import '../spawn_choice.dart';

/// A runner the composer can offer: what to call it, and what to name in the request.
///
/// **This used to be a constant list of three and that was wrong in both directions.**
/// On the machine it was measured against it offered `gemini`, which was not installed,
/// and it could not offer `Pi` or `acme`, which were — a custom runner is a name and
/// a command the operator invented, and only that machine's registry knows it.
///
/// So the list comes from the host now ([HostRunner]), and [fallback] is what a host
/// too old to say gets: the two runners every Lotus machine has had. Never an empty
/// picker, which would read as *your machine has no agents on it*.
class SpawnRunner {
  const SpawnRunner(
    this.id, {
    required this.label,
    required this.gates,
    this.models = const [],
    this.efforts = const [],
    this.permissions = const [],
    this.profiles = const [],
    this.headless = false,
    this.terminal = true,
    this.chatInTerminal = true,
    this.installed = true,
    this.signedOut = false,
    this.modelsSource,
    this.modelsAsOf,
  });

  /// False when the binary is not on that machine: listed so the operator sees why, never picked.
  final bool installed;

  /// The host knows this runner's own account is signed out ([HostRunner.signedOut]).
  final bool signedOut;

  /// Where [models] came from, and when, as [HostRunner.modelsSource] / [HostRunner.modelsAsOf].
  final String? modelsSource;
  final int? modelsAsOf;

  /// Whether this host can run it with no terminal at all (`tui: false`). Decided per host
  /// and per runner where the runner list is built, never from the id alone: the host says
  /// `structured-spawn`, and only Codex has a structured mode today.
  final bool headless;

  /// Whether a terminal cell of this runner would have a Chat page. False for codex, whose
  /// steps only reach Lotus over its bridge — see [SpawnChoice.resting].
  final bool chatInTerminal;

  /// Whether this runner can be started with a terminal at all. False for a provider the host
  /// reaches only through a bridge (`cursor`): the sheet then rests on Chat and never offers a
  /// terminal the spawn would fail to give it.
  final bool terminal;

  /// What the request names — `claude`, or `custom-acme`.
  final String id;

  /// What the operator sees. Equal to [id] for native runners, and the operator's own
  /// word for a custom one.
  final String label;

  /// Whether this runner has a permission gate to be asked for at all. `codex` and
  /// friends have none (`agent-gating.ts` calls it `runner_cannot`), so no posture is
  /// claimed on their behalf.
  final bool gates;

  /// What `--model` may be set to, as the host advertised it (`spawn-tuning`). Empty
  /// from an older host, a runner Lotus does not know the flags of, or a runner whose own
  /// command already fixes one — and the sheet then ends at the runner's name. A custom
  /// runner is not automatically one of those: a second-account `claude` wrapper carries
  /// the same picker the native runner does.
  final List<RunnerModel> models;

  /// The runner's own effort scale, lowest first. Empty: no slider.
  final List<String> efforts;

  /// The stops this runner's permission scale offers, least free first. Empty: no control —
  /// the host either is older than the scale or cannot honour a posture on this runner, and
  /// either way a brake with nothing on the other end must not be drawn (ADR-14).
  final List<RunnerPermission> permissions;

  /// The accounts this runner can run as on that machine (`runners[].profiles`). Empty: no picker.
  final List<RunnerProfile> profiles;

  /// Whether picking this runner opens a second step at all.
  bool get tunable => models.isNotEmpty || efforts.isNotEmpty || permissions.isNotEmpty || profiles.isNotEmpty || headless;

  /// The model alias the picker rests on: what the host marked, or the first it advertised
  /// when it marked none. Null when this runner has no picker at all.
  ///
  /// Resolved here rather than left to *absence* on the wire — see [SpawnRunnerView.modelAt]
  /// for the phone that showed `sonnet` and spawned `opus`.
  String? get restingModel {
    for (final m in models) {
      if (m.isDefault) return m.id;
    }
    return models.isEmpty ? null : models.first.id;
  }

  /// Where the permission knob rests, for a cell born with a terminal or without one.
  ///
  /// **Two answers because Codex genuinely has two**, and it has had them since before this
  /// scale existed: a Codex in a terminal is launched bypassing everything, a headless one is
  /// started asking. Resting a headless session on *never asks* would throw away the only
  /// reason it can put an approval in front of this phone. Every other runner marks one stop
  /// and gets the same answer either way.
  ///
  /// Null when this runner advertises no scale at all.
  RunnerPermission? restingPermission({required bool headless}) {
    if (permissions.isEmpty) return null;
    if (headless) {
      for (final p in permissions) {
        if (p.isDefaultHeadless) return p;
      }
    }
    for (final p in permissions) {
      if (p.isDefault) return p;
    }
    // A host that marked none still gets a knob position rather than none: the least free
    // stop, because an unmarked scale is a host being vague about safety and this is the
    // reading that cannot hurt.
    return permissions.first;
  }

  /// Whether this names a runner the host did not describe, which is what decides
  /// between sending it as a provider and sending it as a runner id.
  bool get isCustom => id.startsWith('custom-');

  /// A native agent goes by the desktop's name for it; a custom one by the operator's own.
  factory SpawnRunner.of(HostRunner runner, {bool headless = false}) => SpawnRunner(
        runner.id,
        label: (runner.id.startsWith('custom-') ? null : RunnerFamily.of(runner.id).displayName) ?? runner.name,
        gates: runner.gates,
        models: runner.models,
        efforts: runner.efforts,
        permissions: runner.permissions,
        profiles: runner.profiles,
        headless: headless,
        terminal: runner.terminal,
        chatInTerminal: runner.chatInTerminal,
        installed: runner.installed,
        signedOut: runner.signedOut,
        modelsSource: runner.modelsSource,
        modelsAsOf: runner.modelsAsOf,
      );

  /// For a host that named none. Deliberately shorter than the old constant: these two
  /// are the runners Lotus itself has always shipped against, and guessing at a third
  /// is how the list came to offer something that was not installed.
  static final List<SpawnRunner> fallback = [
    SpawnRunner('claude', label: 'Claude', gates: RunnerFamily.claude.gatesBeforeActing),
    SpawnRunner('codex', label: 'Codex', gates: RunnerFamily.codex.gatesBeforeActing),
  ];
}
