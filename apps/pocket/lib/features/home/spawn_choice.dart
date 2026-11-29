import '../../models/bootstrap.dart';
import 'widgets/spawn_controls.dart';

/// Everything a spawn fixes for the life of the cell: runner, and when offered, model, effort
/// and posture. [model] and [posture] are always named, because a highlighted `sonnet` that
/// sends nothing can spawn another model when a config layer disagrees.
class SpawnChoice {
  const SpawnChoice({
    required this.runner,
    this.model,
    this.effort,
    this.posture,
    this.profile,
    this.terminal = true,
  });

  /// The resting choice for a runner: default model, default effort, and the stop the host
  /// marked as this runner's resting one.
  ///
  /// For the Claude family that stop is `manual`, and it is not a shrug — a gated cell asks
  /// by raising `needs-input`, and the phone is the thing standing by to answer.
  SpawnChoice.resting(this.runner)
      : model = runner.restingModel,
        effort = null,
        profile = null,
        // **Where this runner's conversation actually is.** A runner with no terminal has
        // only one path; and a runner whose terminal cell has no Chat page — codex — rests
        // on its bridge whenever it has one, because resting it on the terminal rests it on
        // a dead end. Reported twice from a real device on 2026-09-08: the operator meant
        // Chat and got a terminal cell, the alternative being one tap below *Start*.
        posture = runner.restingPermission(headless: !_restsInTerminal(runner))?.id,
        terminal = _restsInTerminal(runner);

  final SpawnRunner runner;

  /// Whether this runner's resting path is a terminal: only when there is no bridge to rest on.
  /// A terminal Claude Chat has no streaming text and a scraped permission card, while the bridge
  /// has real streaming and approvals. Reads the advertised capability, never a runner id. The
  /// terminal stays available as the RUNS IN row and as the choice for runners with no bridge.
  static bool _restsInTerminal(SpawnRunner runner) => runner.terminal && !runner.headless;

  /// A model id the host advertised (`sonnet`, `gpt-5.4-codex`), or null for the default.
  final String? model;

  /// A value from the runner's own scale, or null for the default.
  final String? effort;

  /// A stop id from the runner's own scale, or null when it advertised none (the machine then
  /// keeps its default). Sent even at rest, unlike [model] and [effort]: absence means different
  /// things on the two spawn paths (PTY launches ungated, headless asks), and it cannot be
  /// changed later (ADR-8).
  final String? posture;

  /// Whether the cell gets a terminal. True is what every host has always done; false is
  /// the operator's explicit choice on a runner the host can run headless
  /// ([SpawnRunner.headless]) — Chat only, approvals answered from the phone.
  final bool terminal;

  /// An account id from [SpawnRunner.profiles], or null for the one the machine itself has
  /// chosen — then nothing is sent (`plans/portable-accounts/issues/07`).
  final String? profile;

  /// Whether the account this choice would run as is known to be signed out.
  bool get signedOut {
    for (final p in runner.profiles) {
      if (p.id == profile) return p.signedOut;
    }
    return runner.signedOut;
  }

  /// What the operator reads for the account: the host's label, never the id.
  String? get profileLabel {
    final id = profile;
    if (id == null) return null;
    for (final p in runner.profiles) {
      if (p.id == id) return p.label;
    }
    return id;
  }

  /// The same choice, re-read against the host's current description of this runner.
  /// A choice carries its [SpawnRunner] whole and would keep drawing a stale catalog until the app
  /// was killed. Tuning the new catalog no longer offers is dropped, since the CLI would refuse it
  /// far from the operator; the runner default always spawns.
  SpawnChoice rebound(SpawnRunner fresh) {
    if (fresh.id != runner.id) return SpawnChoice.resting(fresh);
    if (identical(fresh, runner)) return this;
    final nextModel = fresh.models.any((m) => m.id == model) ? model : fresh.restingModel;
    return SpawnChoice(
      runner: fresh,
      model: nextModel,
      effort: effortsFor(fresh, nextModel).contains(effort) ? effort : null,
      // A stop the new catalog no longer offers is dropped rather than carried, exactly as a
      // model is: the CLI would be what refused it, far from the operator who chose it.
      posture: fresh.permissions.any((p) => p.id == posture)
          ? posture
          : fresh.restingPermission(headless: !terminal)?.id,
      // An account the machine no longer has would be refused by name; the machine's own choice always spawns.
      profile: fresh.profiles.any((p) => p.id == profile) ? profile : null,
      // A host that stopped offering headless gets a terminal back; a choice it cannot
      // honour must not ride along to `POST /m/cells`. A runner that *has* no terminal
      // stays on Chat however the choice was made.
      terminal: !fresh.terminal ? false : (fresh.headless ? terminal : true),
    );
  }

  SpawnChoice copyWith({
    Object? model = _keep,
    Object? effort = _keep,
    Object? posture = _keep,
    Object? profile = _keep,
    bool? terminal,
  }) =>
      SpawnChoice(
        runner: runner,
        model: identical(model, _keep) ? this.model : model as String?,
        effort: identical(effort, _keep) ? this.effort : effort as String?,
        posture: identical(posture, _keep) ? this.posture : posture as String?,
        profile: identical(profile, _keep) ? this.profile : profile as String?,
        // A runner with no terminal cannot be given one, whoever asks. The sheet does not
        // offer the toggle for it; this is what keeps a stale choice from carrying one
        // anyway, to a spawn the host would refuse.
        terminal: runner.terminal ? (terminal ?? this.terminal) : false,
      );

  /// `false` on the wire only when the operator chose no terminal; null otherwise.
  bool? get tui => terminal ? null : false;

  /// What the operator reads for the posture: the host's own word, never the id.
  String? get postureLabel {
    final id = posture;
    if (id == null) return null;
    for (final p in runner.permissions) {
      if (p.id == id) return p.label;
    }
    return id;
  }

  /// Whether the posture sits where this runner rests, for the terminal it will be born with.
  /// What decides whether the chip prints it: a resting posture is not news.
  bool get postureIsResting =>
      posture == runner.restingPermission(headless: !terminal)?.id;

  /// The same question for the model. **Now about the picker, not the wire**: the model is
  /// sent either way, and this only decides whether the chip repeats it.
  bool get modelIsResting => model == runner.restingModel;

  /// What the operator reads for the model: the host's short label, never the id.
  /// The thinking scale for the chosen model: its own when the host sent one, else the runner's.
  List<String> get efforts => effortsFor(runner, model);

  static List<String> effortsFor(SpawnRunner runner, String? model) {
    for (final m in runner.models) {
      if (m.id == model) return m.efforts ?? runner.efforts;
    }
    return runner.efforts;
  }

  /// A new model, with an effort its scale does not offer dropped back to auto.
  SpawnChoice withModel(String id) {
    final next = copyWith(model: id);
    return next.efforts.contains(effort) ? next : next.copyWith(effort: null);
  }

  String? get modelLabel {
    final id = model;
    if (id == null) return null;
    for (final m in runner.models) {
      if (m.id == id) return m.label;
    }
    return id;
  }

  /// `claude · sonnet · high` — the runner, then only what was moved off its default.
  /// Printed on the composer chip and the starting screen, because those two are where a
  /// wrong choice can still be caught, and the model is what is easiest to get wrong.
  String get summary => [
        runner.label,
        if (!modelIsResting) ?modelLabel,
        ?effort,
        if (!postureIsResting) ?postureLabel,
        ?profileLabel,
        if (!terminal) 'no terminal',
      ].join(' · ');

  /// The tuning alone (`sonnet · high`), or null when everything rests on its default.
  String? get tuningSummary {
    final parts = [
      if (!modelIsResting) ?modelLabel,
      ?effort,
      if (!postureIsResting) ?postureLabel,
      ?profileLabel,
      if (!terminal) 'no terminal',
    ];
    return parts.isEmpty ? null : parts.join(' · ');
  }
}

const Object _keep = Object();

/// [RunnerModel] re-exported for the sheet, so `features/` reads one import.
typedef SpawnModel = RunnerModel;
