import '../../models/slash_command.dart';

/// What follows the `/` while the box holds only a command name, else null: the picker is
/// open exactly while this is non-null.
String? slashQuery(String text) {
  if (!text.startsWith('/')) return null;
  final rest = text.substring(1);
  return rest.contains(RegExp(r'\s')) ? null : rest.toLowerCase();
}

/// One row of the picker. [section] is set on the first row of a group, only before the
/// operator types; [at] is where the query sits in the name, -1 when it matched elsewhere.
class SlashRow {
  const SlashRow(this.command, {this.at = -1, this.length = 0, this.section});

  final SlashCommand command;
  final int at;
  final int length;
  final String? section;
}

const _sectionOf = {
  SlashSource.project: 'This project',
  SlashSource.user: 'Yours',
  SlashSource.skill: 'Skills',
  SlashSource.builtIn: 'Built-in',
};

/// The picker's rows for [query].
///
/// Empty query: recent first, then the host's own order, grouped. Typed: names that start
/// with it, names that contain it, then descriptions with a word that starts with it.
List<SlashRow> slashRows(List<SlashCommand> all, String query, {List<String> recent = const []}) {
  if (query.isEmpty) return _grouped(all, recent);
  final prefix = <SlashRow>[];
  final inside = <SlashRow>[];
  final described = <SlashRow>[];
  for (final c in all) {
    final name = c.name.toLowerCase();
    final at = name.indexOf(query);
    if (at == 0) {
      prefix.add(SlashRow(c, at: 0, length: query.length));
    } else if (at > 0) {
      inside.add(SlashRow(c, at: at, length: query.length));
    } else if (c.description.toLowerCase().split(RegExp(r'[\s,.;:()/-]+')).any((w) => w.startsWith(query))) {
      described.add(SlashRow(c));
    }
  }
  // Recent first among the prefix matches; the index breaks ties, as `sort` is not stable.
  final used = {for (final (i, name) in recent.indexed) name: i};
  final keyed = [for (final (i, row) in prefix.indexed) ((used[row.command.name] ?? recent.length), i, row)]
    ..sort((a, b) => a.$1 != b.$1 ? a.$1.compareTo(b.$1) : a.$2.compareTo(b.$2));
  return [for (final k in keyed) k.$3, ...inside, ...described];
}

List<SlashRow> _grouped(List<SlashCommand> all, List<String> recent) {
  final byName = {for (final c in all) c.name: c};
  final first = [for (final name in recent) ?byName[name]];
  final shown = {for (final c in first) c.name};
  final rows = <SlashRow>[
    for (final (i, c) in first.indexed) SlashRow(c, section: i == 0 ? 'Recent' : null),
  ];
  // One pass per group keeps the host's order inside it; the host lists project skills
  // before the account's commands, which would otherwise split Skills in two.
  final ordered = [for (final s in SlashSource.values) ...all.where((c) => c.source == s)];
  SlashSource? group;
  for (final c in ordered) {
    if (shown.contains(c.name)) continue;
    rows.add(SlashRow(c, section: c.source == group ? null : _sectionOf[c.source]));
    group = c.source;
  }
  return rows;
}

/// The commands this phone used last, per runner, newest first. Memory only: a fresh start
/// shows the host's order, which is still a good order.
class SlashRecent {
  SlashRecent._();

  static const int keep = 5;
  static final Map<String, List<String>> _used = {};

  static List<String> of(String runner) => List.unmodifiable(_used[runner] ?? const <String>[]);

  static void note(String runner, String name) {
    final list = _used.putIfAbsent(runner, () => [])
      ..remove(name)
      ..insert(0, name);
    if (list.length > keep) list.removeRange(keep, list.length);
  }
}
