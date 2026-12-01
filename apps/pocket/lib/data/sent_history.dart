import 'dart:convert';

import '../core/secure_store.dart';
import '../models/host_id.dart';

/// One message this phone sent to a pane from the prompt box.
typedef SentLine = ({String text, DateTime at});

/// The last [cap] sends per pane, newest first, kept on the phone for `↑ earlier` (#344).
class SentHistory {
  SentHistory(this.store, {this.clock = DateTime.now});

  final SecureStore store;
  final DateTime Function() clock;

  static const int cap = 50;
  static const String _prefix = 'sent:';

  final Map<String, List<SentLine>> _lines = {};

  /// Reads what [SecureStore.readAll] returned; a key it cannot parse is skipped.
  void loadFrom(Map<String, String> all) {
    for (final entry in all.entries) {
      if (!entry.key.startsWith(_prefix)) continue;
      try {
        _lines[entry.key] = [
          for (final row in jsonDecode(entry.value) as List)
            (text: row['t'] as String, at: DateTime.fromMillisecondsSinceEpoch(row['at'] as int)),
        ];
      } on Object {
        continue;
      }
    }
  }

  List<SentLine> to(CellRef ref) => List.unmodifiable(_lines[_key(ref)] ?? const <SentLine>[]);

  /// The same text sent again moves to the top rather than showing twice.
  Future<void> remember(CellRef ref, String text) async {
    final body = text.trim();
    if (body.isEmpty) return;
    final key = _key(ref);
    final lines = [
      (text: body, at: clock()),
      ...?_lines[key]?.where((l) => l.text != body),
    ].take(cap).toList();
    _lines[key] = lines;
    await store.write(key, jsonEncode([
      for (final l in lines) {'t': l.text, 'at': l.at.millisecondsSinceEpoch},
    ]));
  }

  static String _key(CellRef ref) => '$_prefix${ref.host.value}/${ref.paneId}';
}
