import 'package:flutter/material.dart';

import '../../shared/state_shapes.dart';

/// Nothing to show yet: **no host has named a single project or cell**.
/// One state, not two: telling "no host paired" from "paired but silent" needs staleness rules
/// nothing has measured yet, so this does not diagnose. It offers Diagnostics, whose absence here
/// was a real dead end. Not `QuietProject`, which is a healthy machine with nothing running.
class NothingYet extends StatelessWidget {
  const NothingYet({required this.onOpenDiagnostics, this.onAddProject, super.key});

  final VoidCallback onOpenDiagnostics;

  /// Offered as the primary act, only here: a host that has answered with no projects most likely
  /// has nothing on it yet. Null on a machine that will not take one.
  final VoidCallback? onAddProject;

  @override
  Widget build(BuildContext context) => OrbHero(
        icon: Icons.folder_open_outlined,
        title: 'Nothing here yet',
        body: 'Projects you open on your Mac show up here.',
        primary: onAddProject == null ? null : (label: 'Add project', onTap: onAddProject!),
        secondary: (label: 'Diagnostics', onTap: onOpenDiagnostics),
      );
}
