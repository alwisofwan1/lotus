import 'dart:async';

import 'package:flutter/material.dart';

import '../data/agent_repository.dart';
import '../data/credential_keeper.dart';
import '../features/home/home_screen.dart';
import '../features/home/add_project.dart';
import '../features/shared/agent_mutations.dart';
import 'projects_route.dart';
import '../features/projects/clone_flow.dart';
import '../features/projects/browse_screen.dart';
import '../features/projects/clone_form.dart';
import '../features/onboarding/onboarding_screen.dart';
import '../models/cell.dart';
import '../models/host_id.dart';
import 'agent_route.dart';
import 'composition_root.dart';
import 'diagnostics_route.dart';
import 'feedback_wiring.dart';
import 'launch_shell.dart';
import 'theme/theme_controller.dart';
import 'update_notice.dart';
import 'wake_routing.dart';

/// The app shell: one theme, and the screen the operator lands on.
/// `MaterialApp` is a framework here, not a look. The root is the project index and does not
/// restore the last project, which would hide other projects' waiting agents (ADR-3).
class PocketApp extends StatefulWidget {
  const PocketApp({required this.root, this.themeController, super.key});

  final CompositionRoot root;

  /// Which theme and mode; by default the one saved in `root.themeChoice`.
  final ThemeController? themeController;

  @override
  State<PocketApp> createState() => _PocketAppState();
}

/// Drops the biometric proof when the app is backgrounded.
/// Only `paused` counts. `inactive` must not: the OS biometric sheet itself makes Flutter report
/// `inactive`, so clearing on it threw every proof away right after it was given.
class _PocketAppState extends State<PocketApp> with WidgetsBindingObserver {
  /// Assembled here rather than on [CompositionRoot], which sits exactly at the 300-line
  /// ceiling `test/architecture/layering_test.dart` enforces — any field added there
  /// breaks it. This is still the composition layer, and the keeper is stateless and
  /// `const`, so there is nothing a root would be holding for us.
  late final CredentialKeeper _credentials;

  final _navigator = GlobalKey<NavigatorState>();
  final _messenger = GlobalKey<ScaffoldMessengerState>();
  late final WakeRouting _wakes;
  /// Read per build, so a replaced controller takes over; the fallback is made once, if needed.
  ThemeController? _ownTheme;
  final _sheetCues = SheetCues();
  ThemeController get _theme => widget.themeController ?? (_ownTheme ??= ThemeController.restore(widget.root.themeChoice));

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    root.feedback.addListener(_applyFeedback);
    _applyFeedback();
    _credentials = CredentialKeeper(
      registry: widget.root.registry,
      credentials: widget.root.credentials,
      keys: widget.root.refreshKeys,
    );
    // A cold start is an app open too, and `resumed` is not delivered for one. Deferred
    // by a frame so the biometric sheet has something to sit on top of.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(_credentials.refreshDueHosts());
      announceUpdate(_messenger.currentState, widget.root.buildSeen);
      unawaited(root.push.checkNotifications());
    });
    // A machine says it can ring only in its `hello`, seconds after launch.
    root.registry.addListener(_checkNotifications);
    _wakes = WakeRouting(
      messages: root.pushMessages,
      wakes: root.wakes,
      messenger: _messenger,
      open: _openAgent,
    );
  }

  @override
  void dispose() {
    root.registry.removeListener(_checkNotifications);
    root.feedback.removeListener(_applyFeedback);
    _wakes.dispose();
    _ownTheme?.dispose();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    switch (state) {
      case AppLifecycleState.paused:
      case AppLifecycleState.hidden:
      case AppLifecycleState.detached:
        widget.root.gate.forget();
      case AppLifecycleState.inactive:
        // See the class comment: this is what the biometric sheet itself produces.
        break;
      case AppLifecycleState.resumed:
        // The credential first, because it is the only thing here that expires. See
        // `CredentialKeeper`: the 2026-08-05 addendum promised a renewal "saat app
        // dibuka" and nothing ever opened that window, so a token could only ever be
        // renewed by dispatching — and an operator who only read for three days met a
        // re-pair instead.
        unawaited(_credentials.refreshDueHosts());
        // Proof of presence stays dropped. What is restored is the picture of each machine:
        // `projects[]` rides only on `GET /m/bootstrap`, and a surviving socket sends no new `hello`.
        unawaited(widget.root.fleetRepository.hydrate());
        // Back from the OS prompt or the settings page: the capsule follows the switch.
        unawaited(root.push.checkNotifications());
    }
  }

  void _applyFeedback() => applyFeedback(root.feedback);

  void _checkNotifications() => unawaited(root.push.checkNotifications());

  CompositionRoot get root => widget.root;

  @override
  Widget build(BuildContext context) {
    return ThemedApp(controller: _theme, builder: _app);
  }

  Widget _app(ThemeData theme, ThemeData darkTheme, ThemeMode mode) {
    return MaterialApp(
      navigatorKey: _navigator,
      navigatorObservers: [_sheetCues],
      scaffoldMessengerKey: _messenger,
      title: 'Lotus Pocket',
      theme: theme,
      darkTheme: darkTheme,
      themeMode: mode,
      // The banner covers the corner where the project title lives.
      debugShowCheckedModeBanner: false,
      // Which screen the app opens on is a question about **stored credentials**, so
      // it is asked of the thing that holds them rather than tracked as a second flag
      // that could disagree. Pairing calls `Credentials.remember`, which notifies —
      // so the swap to Home is the same rebuild that stores the token, and unpairing
      // the last host would return here by the same path.
      home: LaunchShell(
        credentials: root.credentials,
        introSeen: root.introSeen,
        pairing: (_) => _onboarding(),
        projects: (_) => _projects(),
      ),
    );
  }

  Widget _onboarding() => OnboardingScreen(
        pairing: root.pairing,
        ssh: root.ssh,
        // The seam becomes a plain builder here, which is the whole point: `features/`
        // gets a way to draw a camera and never a type it could reach the plugin
        // through (ADR-13 no. 1).
        scanner: root.scanner.view,
        // A newly paired host has a socket but no cells until its next change, so fetch them now.
        // `push.start()` runs again because this host did not exist at boot; FCM returns the same token.
        onPaired: () {
          unawaited(root.fleetRepository.hydrate());
          unawaited(root.push.start());
        },
      );

  Widget _projects() => Builder(
        builder: (context) => ProjectsRoute(
          registry: root.registry,
          fleet: root.fleet,
          hostLabel: root.hostLabel,
          credentials: root.credentials,
          onPairHost: (address) => openPairAnother(context, root, address: address),
          onOpenProject: (project) => _openProject(context, project),
          // Straight to the agent, skipping the project it lives in. That shortcut is why a
          // level could be added at all: the thing an operator opens Pocket for is still one
          // tap from the first screen.
          onOpenAgent: _openAgent,
          onOpenDiagnostics: () => _openDiagnostics(context),
          // Re-dial, then re-read. `app/` owns the wiring and `data/` owns the order
          // the two happen in — this is the seam, not a third opinion about either.
          onRefresh: root.fleetRepository.refreshAll,
          onAddProject: (choice) => _addProject(context, choice),
          // Answered through the same gated path as Chat (ADR-8), so the fingerprint is asked.
          loadAsk: (cell) => root.agents.permission(cell.ref),
          onAnswer: AgentMutations(root.agents).answer,
          approvals: root.approvals,
          onDecide: (context, card, {required approve}) async {
            final settled = await AgentMutations(root.agents).decide(context, card, approve: approve);
            if (settled) root.approvals.forget(card);
            return settled;
          },
          notificationsOff: root.push.notificationsOff,
          onTurnOnNotifications: () => unawaited(root.push.turnOnNotifications()),
        ),
      );

  /// Two ways in, each with its own capability behind it — a row for one the machine does
  /// not advertise is never drawn (`add_project.dart`).
  Future<void> _addProject(BuildContext context, AddProjectChoice choice) async {
    if (choice.door == AddProjectDoor.browse) {
      await showBrowseFolder(
        context,
        projects: root.projects,
        host: choice.target.host,
        machine: choice.host,
        onArrived: root.fleetRepository.refreshAll,
      );
      return;
    }
    final ask = await showCloneForm(context, machine: choice.host);
    if (ask == null || !context.mounted) return;
    await startCloneAndWatch(
      context,
      projects: root.projects,
      host: choice.target.host,
      machine: choice.host,
      ask: ask,
      // The registry re-scans on every read, so the project exists the moment the clone
      // lands — what the phone still needs is to ask again (`issues/05`).
      onArrived: root.fleetRepository.refreshAll,
    );
  }

  /// Pushes Home, scoped to one project.
  /// The [ProjectRef] travels, not a name: two machines can each run a `CNVS` (R-10).
  /// [startAgent] opens it already choosing a runner, for a pager with no Home underneath.
  void _openProject(BuildContext context, ProjectRef project, {bool startAgent = false}) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) => HomeScreen(
          fleet: root.fleet,
          project: project,
          hostLabel: root.hostLabel,
          startAgent: startAgent,
          onOpenCell: _showAgent,
          onBack: () => Navigator.of(context).pop(),
          onRefresh: root.fleetRepository.refreshAll,
          seen: root.seenMarks,
          // The same repository the Agent page gets: a dispatch from Home is not a
          // different kind of dispatch, and there is one path that runs the gate.
          agents: root.agents,
          dictation: root.dictation,
        ),
      ),
    );
  }

  /// Pushes Diagnostics. The wiring lives in its own file — see `diagnostics_route.dart`
  /// for why the two routes there belong together.
  void _openDiagnostics(BuildContext context) => openDiagnostics(context, root, _theme);

  /// Opens the agent pager — from Home's list, the index's `needs you` block, or a
  /// wake-up. From the last two nothing underneath can start an agent, so the pager's
  /// `New` (v4 tiket 08) opens the project's Home already choosing one.
  void _openAgent(Cell cell) => unawaited(() async {
        final startAgent = await _showAgent(cell);
        final navigator = _navigator.currentState;
        if (!startAgent || navigator == null || !navigator.mounted) return;
        // `Navigator.of` on the navigator's own context answers that navigator.
        _openProject(navigator.context, cell.project, startAgent: true);
      }());

  /// Home's way in: it answers `New` itself — see `agent_route.dart`.
  Future<bool> _showAgent(Cell cell) => showAgentPager(_navigator.currentState, root, cell);
}
