import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/home/spawn_choice.dart';
import 'package:lotus_pocket/features/home/widgets/setup_bar.dart';
import 'package:lotus_pocket/features/home/widgets/setup_sheet.dart';
import 'package:lotus_pocket/features/home/widgets/spawn_controls.dart';
import 'package:lotus_pocket/models/bootstrap.dart';

/// The Setup sheet (#332): three agent tiles, All agents one step deeper, and every change
/// applied at once.
void main() {
  final claude = SpawnRunner.of(const HostRunner(
    id: 'claude',
    name: 'claude',
    gates: true,
    models: [
      RunnerModel(id: 'opus', label: 'opus'),
      RunnerModel(id: 'sonnet', label: 'sonnet', isDefault: true),
    ],
  ));
  SpawnRunner plain(String id) => SpawnRunner(id, label: id, gates: false);

  late List<SpawnChoice> changes;
  setUp(() => changes = []);

  Future<void> show(WidgetTester tester, List<SpawnRunner> runners, {bool loading = false}) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.7;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      theme: buildAppTheme(),
      home: Scaffold(
        body: Align(
          alignment: Alignment.bottomCenter,
          child: SetupSheet(
            runners: runners,
            projectPath: '/Users/op/code/orbit',
            current: SpawnChoice.resting(runners.first),
            onChanged: changes.add,
            loading: loading,
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
  }

  testWidgets('three agents show as tiles; more wait under All agents', (tester) async {
    await show(tester, [claude, plain('codex'), plain('gemini'), plain('acme')]);

    expect(find.text('acme'), findsNothing);
    expect(find.text('All agents'), findsOne);

    await tester.tap(find.text('All agents'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('acme'));
    await tester.pumpAndSettle();

    expect(changes.last.runner.id, 'acme');
    // Back on Setup, the chosen agent took the last tile.
    expect(find.text('acme'), findsOne);
    expect(find.text('gemini'), findsNothing);
  });

  testWidgets('no All agents row with three or fewer', (tester) async {
    await show(tester, [claude, plain('codex')]);
    expect(find.text('All agents'), findsNothing);
  });

  testWidgets('a long list gets a search field', (tester) async {
    await show(tester, [claude, for (final id in ['a1', 'a2', 'a3', 'a4', 'a5', 'pi']) plain(id)]);
    await tester.tap(find.text('All agents'));
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField), 'pi');
    await tester.pumpAndSettle();
    expect(find.text('a1'), findsNothing);
    // Once in the field, once as the row.
    expect(find.text('pi'), findsNWidgets(2));

    await tester.enterText(find.byType(TextField), 'zzz');
    await tester.pumpAndSettle();
    expect(find.text('No agent matches'), findsOne);
  });

  testWidgets('a model applies at once, and switching agents keeps it', (tester) async {
    await show(tester, [claude, plain('codex')]);

    await tester.tap(find.text('opus'));
    await tester.pumpAndSettle();
    expect(changes.last.model, 'opus');

    await tester.tap(find.text('codex'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('claude'));
    await tester.pumpAndSettle();
    expect(changes.last.runner.id, 'claude');
    expect(changes.last.model, 'opus');
  });

  testWidgets('the footer says when the list is still the built-in one', (tester) async {
    await show(tester, SpawnRunner.fallback, loading: true);
    expect(find.textContaining('Loading agents'), findsOne);
  });

  test('the setup line says the resting values too', () {
    final line = setupLine(SpawnChoice.resting(claude));
    expect(line, contains('sonnet'));
    expect(setupLine(SpawnChoice.resting(plain('pi'))), isNot(contains('no terminal')));
  });

  testWidgets('a missing agent is listed under All agents but cannot be picked', (tester) async {
    const gone = SpawnRunner('gemini', label: 'gemini', gates: false, installed: false);
    await show(tester, [claude, gone, plain('codex')]);

    expect(find.text('gemini'), findsNothing, reason: 'never a tile');
    await tester.tap(find.text('All agents'));
    await tester.pumpAndSettle();
    expect(find.text('Not installed on this machine'), findsOne);
    await tester.tap(find.text('gemini'));
    await tester.pumpAndSettle();

    expect(changes, isEmpty);
  });

  testWidgets('a signed-out agent says so on its tile and in the bar line', (tester) async {
    const out = SpawnRunner('codex', label: 'codex', gates: false, signedOut: true);
    await show(tester, [claude, out]);

    expect(find.text('Sign in'), findsOne);
    expect(setupLine(SpawnChoice.resting(out)), startsWith('Sign in on your Mac'));
    expect(setupLine(SpawnChoice.resting(claude)), isNot(contains('Sign in')));
  });

  testWidgets('the model list says where it came from', (tester) async {
    final built = SpawnRunner.of(const HostRunner(
      id: 'claude',
      name: 'claude',
      gates: true,
      models: [RunnerModel(id: 'opus', label: 'opus')],
      modelsSource: 'lotus',
    ));
    await show(tester, [built]);

    expect(find.text('Built into Lotus on this machine'), findsOne);
  });
}
