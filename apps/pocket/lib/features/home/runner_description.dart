import 'widgets/spawn_controls.dart';
import '../../models/runner_family.dart';

/// Human names for the runners Lotus knows, kept app-side because the host only knows
/// commands, not product names. The table lives in [RunnerFamily.displayName].

/// Second line of a runner in the picker: who it is, and whether it will ask.
/// The gate clause is always printed, unlike the mockup: a runner that never asks explains its
/// silence, and this sheet is the only chance before the agent acts. `no mark shipped` is not
/// carried over; it describes Lotus's asset pipeline.
String runnerDescription(SpawnRunner runner) {
  final who = runner.isCustom ? 'Your own runner' : RunnerFamily.of(runner.id).displayName;
  // Sebuah runner asing sudah disebut namanya dalam serif di atas baris ini; mencetaknya
  // lagi di bawah tidak menambah satu fakta pun.
  final gate = runner.gates ? 'asks first' : 'never asks';

  return who == null ? gate : '$who · $gate';
}
