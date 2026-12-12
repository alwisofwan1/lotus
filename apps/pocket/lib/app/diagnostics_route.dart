import 'dart:async';

import 'package:flutter/material.dart';

import '../data/diagnostics.dart';
import '../features/onboarding/onboarding_screen.dart';
import '../features/settings/settings_screen.dart';
import '../features/settings/widgets/appearance_block.dart';
import '../features/settings/widgets/feedback_block.dart';
import 'composition_root.dart';
import 'theme/registry.dart';
import 'theme/theme_controller.dart';

/// The picker's view of [theme]: every registered theme, and picks go straight to it.
AppearanceSettings appearanceOf(ThemeController theme) => AppearanceSettings(
      themes: [for (final d in themeRegistry) (id: d.id, label: d.label)],
      themeId: theme.theme.id,
      mode: theme.mode,
      onTheme: theme.select,
      onMode: (m) => theme.mode = m,
    );

/// The two routes reached from Diagnostics: giving a paired machine up, and adding one.
  /// Pushes the diagnostics screen. `read` re-evaluates on every rebuild so no registry is held.
  /// Unpairing pops only when no host is left, since onboarding then replaces Home underneath.
  void openDiagnostics(BuildContext context, CompositionRoot root, ThemeController theme) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => SettingsScreen(
          read: () => Diagnostics.of(
            registry: root.registry,
            credentials: root.credentials,
            push: root.push,
            now: root.now(),
          ),
          // The theme controller too: a mode change can leave ThemeData equal, so no rebuild.
          revision: Listenable.merge([root.registry, root.credentials, theme]),
          onUnpair: (host) async {
            await root.pairing.unpair(host);
            if (root.credentials.devices.isEmpty && context.mounted) {
              Navigator.of(context).pop();
            }
          },
          // Straight through: the gate, the parse and the write order are all inside
          // `readdress`, and the words for what came back belong to the screen.
          onReaddress: (host, address) =>
              root.pairing.readdress(host: host, address: address),
          // The rename notifies `Credentials`, which this route already listens to —
          // so the block redraws, and so does Home behind it, without either being
          // told about the other.
          onRename: root.pairing.rename,
          // Pushed on top of Diagnostics rather than replacing it: the operator is
          // adding to the list they are looking at, and coming back to see the new
          // machine in it is the confirmation. `LaunchShell` cannot do this — it only
          // ever shows the pairing screen to a phone with *no* machines.
          onPairAnother: () => openPairAnother(context, root),
          // Re-pairing replaces the entry in place: the host answers with the same id,
          // and both `Credentials` and `HostRegistry` key by it.
          onPairAgain: (address) => openPairAnother(context, root, address: address),
          // The same operation Home's pull runs. Diagnostics is where an operator lands
          // *because* something is wrong, so the ability to ask again belongs here at
          // least as much as it does there.
          onRefresh: root.fleetRepository.refreshAll,
          measurements: root.measurements,
          running: root.buildSeen.current,
          appearance: () => appearanceOf(theme),
          feedback: () => FeedbackSettings(
                sound: root.feedback.sound,
                haptics: root.feedback.haptics,
                onSound: (on) => root.feedback.sound = on,
                onHaptics: (on) => root.feedback.haptics = on,
                volume: root.feedback.volume,
                onVolume: (v) => root.feedback.volume = v,
              ),
        ),
      ),
    );
  }

  /// Pushes the pairing screen to add a machine beside the ones already paired.
  /// Same screen as the first run, with `onBack` supplied, so there is one pairing path and one
  /// diagnosis. It pops itself on success; Diagnostics rebuilds from `Credentials`.
  void openPairAnother(BuildContext context, CompositionRoot root, {String? address}) {
    final navigator = Navigator.of(context);
    navigator.push(
      MaterialPageRoute<void>(
        builder: (_) => OnboardingScreen(
          pairing: root.pairing,
          ssh: root.ssh,
          scanner: root.scanner.view,
          onBack: navigator.pop,
          initialAddress: address,
          onPaired: () {
            // Same two follow-ups the first pairing does: a freshly joined host has a
            // socket but no cells until something moves, and it has never been told
            // where to ring.
            unawaited(root.fleetRepository.hydrate());
            unawaited(root.push.start());
            navigator.pop();
          },
        ),
      ),
    );
  }
