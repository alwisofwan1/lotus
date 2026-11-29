import 'spawn_controls.dart';

/// Index arithmetic for the summon sheet's pickers, kept out of the widget.
/// Index 0 of the effort scale is `auto`.
class SpawnRunnerView {
  const SpawnRunnerView(this.runner);

  final SpawnRunner runner;

  /// The chosen model's index, or the host's default when nothing was chosen.
  int modelIndex(String? id) {
    final models = runner.models;
    final want = id ?? _defaultModelId;
    final i = models.indexWhere((m) => m.id == want);
    return i < 0 ? 0 : i;
  }

  /// The id to store for a tap on [i], **always the id, even for the host's default**.
  /// Answering null sent no `model`, so the highlighted `sonnet` could spawn an opus cell when the
  /// user's own settings disagreed. Naming the choice every time is the only answer that holds
  /// across settings layers (same as [SpawnChoice.posture]); a machine default that moves later no
  /// longer reaches a phone spawn.
  String? modelAt(int i) => runner.models[i].id;

  /// The id the knob rests on: what the host marked, or the first alias when it marked none.
  String? get defaultModelId {
    for (final m in runner.models) {
      if (m.isDefault) return m.id;
    }
    return runner.models.isEmpty ? null : runner.models.first.id;
  }

  String? get _defaultModelId => defaultModelId;

  int effortIndex(String? effort) => effort == null ? 0 : runner.efforts.indexOf(effort) + 1;

  String? effortAt(int i) => i == 0 ? null : runner.efforts[i - 1];
}
