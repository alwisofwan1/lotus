import 'package:flutter/widgets.dart';

import '../../models/file_mention.dart';

/// The `@word` under the caret: from an `@` at the start or after a space, to the caret.
@immutable
class AtToken {
  const AtToken(this.start, this.end, this.query);

  /// Where the `@` is.
  final int start;

  /// The caret.
  final int end;

  /// What follows the `@`, as typed.
  final String query;

  /// A query that ends in `/` lists that folder; an empty one lists the top.
  bool get isFolder => query.isEmpty || query.endsWith('/');
}

/// The `@word` the caret is in, else null: the picker is open exactly while this is non-null.
AtToken? atToken(TextEditingValue value) {
  final text = value.text;
  final sel = value.selection;
  final end = sel.isValid && sel.isCollapsed ? sel.baseOffset : text.length;
  if (end <= 0 || end > text.length) return null;
  final start = text.lastIndexOf('@', end - 1);
  if (start < 0) return null;
  if (start > 0 && !RegExp(r'\s').hasMatch(text[start - 1])) return null;
  final query = text.substring(start + 1, end);
  return query.contains(RegExp(r'\s')) ? null : AtToken(start, end, query);
}

enum AtKind { file, folder, agent }

/// One row of the `@` picker.
@immutable
class AtRow {
  const AtRow({
    required this.kind,
    required this.insert,
    required this.name,
    this.detail = '',
    this.mark = '',
    this.section,
    this.at = -1,
    this.length = 0,
  });

  final AtKind kind;

  /// What goes after the `@`: `lib/auth.dart`, `lib/`, `agent-reviewer`.
  final String insert;

  /// The bold part: a file or folder name, or `agent-name`.
  final String name;

  /// The grey part: the folder a file is in, or an agent's description.
  final String detail;

  /// `M`, `+` for a changed file, `▸` for a folder.
  final String mark;
  final String? section;

  /// Where the query sits in [name]; -1 when it matched elsewhere.
  final int at;
  final int length;
}

String _base(String path) {
  final trimmed = path.endsWith('/') ? path.substring(0, path.length - 1) : path;
  return path.substring(trimmed.lastIndexOf('/') + 1);
}

String _folder(String path) {
  final trimmed = path.endsWith('/') ? path.substring(0, path.length - 1) : path;
  final slash = trimmed.lastIndexOf('/');
  return slash < 0 ? '' : trimmed.substring(0, slash);
}

AtRow _fileRow(FileHit f, Map<String, String> marks, {String? section, String query = '', bool showFolder = true}) {
  final name = _base(f.path);
  final at = query.isEmpty ? -1 : name.toLowerCase().indexOf(query.toLowerCase());
  return AtRow(
    kind: f.dir ? AtKind.folder : AtKind.file,
    insert: f.path,
    name: name,
    detail: showFolder ? _folder(f.path) : '',
    mark: f.dir ? '▸' : (marks[f.path] ?? ''),
    section: section,
    at: at,
    length: at < 0 ? 0 : query.length,
  );
}

AtRow _agentRow(MentionAgent a, {String? section, String query = ''}) {
  final name = 'agent-${a.name}';
  final at = query.isEmpty ? -1 : name.toLowerCase().indexOf(query.toLowerCase());
  return AtRow(
    kind: AtKind.agent,
    insert: name,
    name: name,
    detail: a.description,
    mark: '◆',
    section: section,
    at: at,
    length: at < 0 ? 0 : query.length,
  );
}

/// The picker's rows for [token], from the host's answer [m].
///
/// The top (`@`): changed files, files picked on this phone, the top folder, then agents.
/// A folder (`@lib/`): its entries. Typed (`@auth`): the host's matches, then matching agents.
List<AtRow> atRows(FileMentions m, AtToken token, {List<String> recent = const []}) {
  final marks = {for (final c in m.changed) c.path: c.mark};
  if (token.isFolder && token.query.isNotEmpty) {
    return [for (final f in m.files) _fileRow(f, marks, showFolder: false)];
  }
  if (token.query.isEmpty) {
    final shown = <String>{};
    final rows = <AtRow>[];
    void group(String title, Iterable<FileHit> files) {
      var first = true;
      for (final f in files) {
        if (!shown.add(f.path)) continue;
        rows.add(_fileRow(f, marks, section: first ? title : null));
        first = false;
      }
    }

    group('Changed', m.changed.where((c) => c.mark != 'D').map((c) => FileHit(path: c.path, dir: false)));
    group('Picked here', recent.map((p) => FileHit(path: p, dir: p.endsWith('/'))));
    group('Files', m.files);
    for (final (i, a) in m.agents.indexed) {
      rows.add(_agentRow(a, section: i == 0 ? 'Agents' : null));
    }
    return rows;
  }
  return [
    for (final f in m.files) _fileRow(f, marks, query: token.query),
    for (final (i, a) in m.agents.indexed) _agentRow(a, section: i == 0 ? 'Agents' : null, query: token.query),
  ];
}

/// Paths picked from this phone, per agent folder, newest first. Memory only, like [SlashRecent].
class AtRecent {
  AtRecent._();

  static const int keep = 5;
  static final Map<String, List<String>> _used = {};

  static List<String> of(String key) => List.unmodifiable(_used[key] ?? const <String>[]);

  static void note(String key, String path) {
    final list = _used.putIfAbsent(key, () => [])
      ..remove(path)
      ..insert(0, path);
    if (list.length > keep) list.removeRange(keep, list.length);
  }
}
