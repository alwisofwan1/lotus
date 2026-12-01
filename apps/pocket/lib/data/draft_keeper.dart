import 'dart:async';

import 'package:flutter/foundation.dart';

import '../core/secure_store.dart';
import '../models/host_id.dart';
import 'sent_history.dart';

export 'sent_history.dart';

/// Which field a draft belongs to: Chat's composer, or Terminal's prompt box (#344).
enum DraftLane {
  chat('draft:'),
  terminal('tdraft:');

  const DraftLane(this.prefix);
  final String prefix;
}

/// Persist drafts per cell to avoid misdelivery; never persist pasted clipboard contents.
class DraftKeeper extends ChangeNotifier {
  DraftKeeper(
    this.store, {
    this.settle = const Duration(milliseconds: 400),
    this.sleep = _wait,
  }) : sent = SentHistory(store);

  static Future<void> _wait(Duration d) => Future<void>.delayed(d);

  /// Injected, kept visible (ADR-13 no. 4).
  final SecureStore store;

  /// Debounce storage writes while updating memory immediately.
  final Duration settle;

  /// Injected so a test can hold the moment between the keystroke and the write.
  final Future<void> Function(Duration) sleep;

  /// What this phone sent to each pane from the prompt box, for `↑ earlier`.
  final SentHistory sent;

  /// Keyed by the storage key, which names the lane and the pane.
  final Map<String, String> _drafts = {};

  /// Drafts whose stored copy is behind what is in memory.
  final Set<String> _behind = {};

  /// Bumped on every change, so only the last keystroke's own wait does the writing.
  int _tick = 0;

  /// Reads every draft back. Called once at boot; the map is the truth afterwards.
  Future<void> load() async {
    final all = await store.readAll();
    for (final entry in all.entries) {
      // Namespaced like every other key this app owns, so `Credentials.load` skips it.
      if (DraftLane.values.any((lane) => entry.key.startsWith(lane.prefix))) {
        _drafts[entry.key] = entry.value;
      }
    }
    sent.loadFrom(all);
    notifyListeners();
  }

  /// What was left unsent for this agent, or null if nothing was.
  String? draftFor(CellRef ref, {DraftLane lane = DraftLane.chat}) => _drafts[_key(ref, lane)];

  /// Clear blank drafts rather than retaining empty keys.
  Future<void> keep(CellRef ref, String text, {DraftLane lane = DraftLane.chat}) async {
    if (text.trim().isEmpty) return clear(ref, lane: lane);
    final key = _key(ref, lane);
    if (_drafts[key] == text) return;
    _drafts[key] = text;
    _behind.add(key);
    notifyListeners();

    final mine = ++_tick;
    await sleep(settle);
    // Something newer arrived while this one waited; that call owns the write now.
    if (mine != _tick) return;
    await flush();
  }

  /// Writes anything memory is holding that storage has not caught up to.
  ///
  /// Called on the way out of a page as well as on the timer, because the tail of a
  /// sentence must not be lost to a wait that had not finished — which would be this
  /// object failing at the one thing it is for.
  Future<void> flush() async {
    if (_behind.isEmpty) return;
    final pending = _behind.toList();
    _behind.clear();
    for (final key in pending) {
      final text = _drafts[key];
      if (text != null) await store.write(key, text);
    }
  }

  /// Forgets it — the draft was sent, or emptied on purpose.
  Future<void> clear(CellRef ref, {DraftLane lane = DraftLane.chat}) async {
    final key = _key(ref, lane);
    _behind.remove(key);
    if (_drafts.remove(key) == null) return;
    notifyListeners();
    await store.delete(key);
  }

  static String _key(CellRef ref, DraftLane lane) => '${lane.prefix}${ref.host.value}/${ref.paneId}';
}
