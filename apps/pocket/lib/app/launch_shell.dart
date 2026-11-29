import 'package:flutter/material.dart';

import '../data/intro_seen.dart';
import '../features/onboarding/intro_pages.dart';
import '../hosts/credentials.dart';
import 'launch_route.dart';
import 'splash_gate.dart';

/// Everything between the OS launch window and the screen the operator wanted: hold the splash,
/// then pick among three first screens.
/// Listens to [credentials], so pairing or unpairing the last machine swaps screens by rebuild.
/// The intro is built here, not injected, because when its seen bit is written is this file's rule.
class LaunchShell extends StatefulWidget {
  const LaunchShell({
    required this.credentials,
    required this.introSeen,
    required this.pairing,
    required this.projects,
    super.key,
  });

  final Credentials credentials;

  /// Read on every rebuild, and written in exactly one place: [_finishIntro]. Not a
  /// [Listenable], because that one write is followed by a `setState` beside it.
  final IntroSeen introSeen;

  final WidgetBuilder pairing;
  final WidgetBuilder projects;

  @override
  State<LaunchShell> createState() => _LaunchShellState();
}

class _LaunchShellState extends State<LaunchShell> {
  @override
  Widget build(BuildContext context) => SplashGate(
        // Known before this widget exists: `CompositionRoot.boot` awaited the
        // Keystore and `main()` awaited that. Nothing here is a guess about work
        // still in flight, which is what lets the line be this specific.
        line: launchLine(widget.credentials.devices.length),
        builder: (context) => ListenableBuilder(
          listenable: widget.credentials,
          builder: (context, _) => switch (launchRoute(
            paired: widget.credentials.devices.isNotEmpty,
            introSeen: widget.introSeen.isSeen,
          )) {
            LaunchRoute.intro => IntroPages(onDone: _finishIntro),
            LaunchRoute.pairing => widget.pairing(context),
            LaunchRoute.projects => widget.projects(context),
          },
        ),
      );

  /// Skipped or finished — the same answer, and recorded **before** the pairing form
  /// appears rather than after a successful pair. A pairing abandoned halfway would
  /// otherwise bring three explanatory panes back on the next launch, at the moment
  /// the operator is most certain they have already read them.
  Future<void> _finishIntro() async {
    await widget.introSeen.markSeen();
    if (mounted) setState(() {});
  }
}
