/// Where a slash command came from; the `/` picker groups by it.
enum SlashSource {
  project,
  user,
  skill,
  builtIn;

  static SlashSource of(Object? wire) => switch (wire) {
        'project' => project,
        'user' => user,
        'skill' => skill,
        _ => builtIn,
      };
}

/// One command the agent in a pane can run, as `GET /m/cell/:id/commands` lists it.
class SlashCommand {
  const SlashCommand({required this.name, required this.description, required this.source, this.hint});

  /// Without the slash: `review`, `frontend:lint`.
  final String name;
  final String description;

  /// What it takes after its name, e.g. `[PR number]`; drawn grey after the cursor.
  final String? hint;
  final SlashSource source;

  factory SlashCommand.fromJson(Map<String, Object?> json) => SlashCommand(
        name: json['name']! as String,
        description: (json['description'] as String?) ?? '',
        hint: json['hint'] as String?,
        source: SlashSource.of(json['source']),
      );
}

/// The host's answer for one pane. Empty with `hostSupports: false` for a runner it has no
/// reader for: then `/` just types a slash.
class SlashCommands {
  const SlashCommands({required this.commands, required this.hostSupports});

  final List<SlashCommand> commands;
  final bool hostSupports;

  factory SlashCommands.fromJson(Map<String, Object?> json) => SlashCommands(
        commands: [
          for (final c in (json['commands'] as List<Object?>?) ?? const [])
            if (c case final Map<String, Object?> m) SlashCommand.fromJson(m),
        ],
        hostSupports: json['hostSupports'] == true,
      );
}
