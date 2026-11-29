import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../data/agent_repository.dart';
import '../../models/bootstrap.dart';
import '../../models/cell.dart';
import '../shared/agent_mutations.dart';

const _reminders = MethodChannel('lotus/plan_reminder');

bool get supportsPlanReminders =>
    !kIsWeb &&
    (defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS);

Future<bool> notifyAtPlanReset(
  BuildContext context,
  Cell cell,
  DateTime at,
) async {
  String? problem;
  try {
    final response = await _reminders.invokeMethod<bool>('schedule', {
      'id': '${cell.host.value}:${cell.paneId}',
      'title': '${cell.runner} usage window resets',
      'body': 'Open Lotus Pocket to return to ${cell.title}.',
      'at': at.millisecondsSinceEpoch,
    });
    if (response == true) return true;
    problem = 'Turn on notifications for Lotus Pocket to set a reminder.';
  } on PlatformException {
    problem = 'Could not set the reset reminder.';
  } on MissingPluginException {
    problem = 'Reset reminders are unavailable on this device.';
  }
  if (context.mounted) {
    ScaffoldMessenger.maybeOf(
      context,
    )?.showSnackBar(SnackBar(content: Text(problem)));
  }
  return false;
}

Future<bool> switchPlanModel(
  BuildContext context,
  AgentRepository repository,
  Cell cell,
) async {
  final runners = await repository.runnersFor(cell.host);
  if (!context.mounted) return false;
  final variants = <({HostRunner runner, RunnerModel model, bool terminal})>[
    for (final runner in runners)
      if (runner.installed &&
          !runner.signedOut &&
          (runner.headless || runner.terminal))
        for (final model in runner.models)
          if (!model.isDefault &&
              (runner.id != cell.agentType || model.id != cell.model))
            (
              runner: runner,
              model: model,
              terminal:
                  runner.terminal &&
                  (!runner.headless ||
                      (cell.terminal && runner.id == cell.agentType)),
            ),
  ];
  if (variants.isEmpty) {
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(
      const SnackBar(
        content: Text('No other models are available on this host.'),
      ),
    );
    return false;
  }
  final picked =
      await showModalBottomSheet<
        ({HostRunner runner, RunnerModel model, bool terminal})
      >(
        context: context,
        useSafeArea: true,
        builder: (sheet) => Column(
          children: [
            const ListTile(
              title: Text('Switch model'),
              subtitle: Text(
                'Starts a new agent in this project. Your current chat stays here.',
              ),
            ),
            Expanded(
              child: ListView.builder(
                itemCount: variants.length,
                itemBuilder: (_, index) {
                  final option = variants[index];
                  return ListTile(
                    title: Text(option.model.label),
                    subtitle: Text(option.runner.name),
                    onTap: () => Navigator.of(sheet).pop(option),
                  );
                },
              ),
            ),
          ],
        ),
      );
  if (picked == null || !context.mounted) return false;
  final launch = cell.restart;
  final sameRunner =
      picked.runner.id ==
      (launch?.runnerId ?? launch?.provider ?? cell.agentType);
  return AgentMutations(repository).start(
    context,
    host: cell.host,
    workspaceId: cell.workspaceId,
    provider: picked.runner.id,
    runnerId: picked.runner.id.startsWith('custom-') ? picked.runner.id : null,
    label: picked.runner.name,
    model: picked.model.id,
    profileId: sameRunner ? launch?.profileId ?? cell.profileId : null,
    permissionMode: sameRunner ? launch?.permissionMode : null,
    tui: picked.terminal,
  );
}
