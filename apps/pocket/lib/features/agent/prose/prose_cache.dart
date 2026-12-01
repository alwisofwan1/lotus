import 'dart:collection';

import 'prose_model.dart';
import 'prose_parser.dart';

/// Parsed replies by text, so a rebuild or a new chunk never re-parses what is already drawn.
class ProseCache {
  ProseCache({this.capacity = 256, List<ProseBlock> Function(String text)? parse}) : _parse = parse ?? parseProse;

  /// The app-wide cache. Replies are immutable once written, so sharing is safe.
  static final ProseCache shared = ProseCache();

  final int capacity;
  final List<ProseBlock> Function(String text) _parse;
  final LinkedHashMap<String, List<ProseBlock>> _held = LinkedHashMap();

  /// [text] as blocks. While [streaming], the part before the last blank line is cached on
  /// its own and only the tail is parsed again.
  List<ProseBlock> blocks(String text, {bool streaming = false}) {
    if (!streaming) return _cached(text);
    final cut = settledLength(text);
    if (cut == 0) return _parse(text);
    return [..._cached(text.substring(0, cut)), ..._parse(text.substring(cut))];
  }

  List<ProseBlock> _cached(String text) {
    final hit = _held.remove(text);
    if (hit != null) return _held[text] = hit;
    final parsed = _held[text] = List.unmodifiable(_parse(text));
    while (_held.length > capacity) {
      _held.remove(_held.keys.first);
    }
    return parsed;
  }
}

/// Where the settled part of a streaming reply ends: after its last blank line outside a fence.
int settledLength(String text) {
  var settled = 0;
  var inFence = false;
  var at = 0;
  var previousBlank = false;
  for (final line in text.split('\n')) {
    final end = at + line.length + 1;
    final trimmed = line.trimLeft();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) inFence = !inFence;
    final blank = line.trim().isEmpty;
    if (blank && !previousBlank && !inFence && end <= text.length) settled = end;
    previousBlank = blank;
    at = end;
  }
  return settled;
}
