/// One file or folder the `@` picker offers. A folder's path ends with `/`.
class FileHit {
  const FileHit({required this.path, required this.dir});

  final String path;
  final bool dir;

  factory FileHit.fromJson(Map<String, Object?> json) =>
      FileHit(path: json['path']! as String, dir: json['dir'] == true);
}

/// A file the agent changed, with the mark the Changes view draws: `M`, `+`, `D`, `R`.
class ChangedMark {
  const ChangedMark({required this.path, required this.mark});

  final String path;
  final String mark;

  factory ChangedMark.fromJson(Map<String, Object?> json) =>
      ChangedMark(path: json['path']! as String, mark: (json['mark'] as String?) ?? 'M');
}

/// A Claude subagent, named in a prompt as `@agent-<name>`.
class MentionAgent {
  const MentionAgent({required this.name, required this.description});

  final String name;
  final String description;

  factory MentionAgent.fromJson(Map<String, Object?> json) =>
      MentionAgent(name: json['name']! as String, description: (json['description'] as String?) ?? '');
}

/// The host's answer to `GET /m/cell/:id/files`: a search (`?q=`) or one folder (`?dir=`).
class FileMentions {
  const FileMentions({
    required this.total,
    required this.files,
    required this.changed,
    required this.agents,
    required this.hostSupports,
  });

  /// Every file under the agent's folder, for the footer.
  final int total;
  final List<FileHit> files;
  final List<ChangedMark> changed;
  final List<MentionAgent> agents;
  final bool hostSupports;

  static List<T> _list<T>(Object? raw, T Function(Map<String, Object?>) read) => [
        for (final item in (raw as List<Object?>?) ?? const [])
          if (item case final Map<String, Object?> m) read(m),
      ];

  factory FileMentions.fromJson(Map<String, Object?> json) => FileMentions(
        total: (json['total'] as num?)?.toInt() ?? 0,
        files: _list(json['files'], FileHit.fromJson),
        changed: _list(json['changed'], ChangedMark.fromJson),
        agents: _list(json['agents'], MentionAgent.fromJson),
        hostSupports: json['hostSupports'] == true,
      );
}
