import 'dart:async';

import 'package:flutter/foundation.dart';

import '../models/approval.dart';
import '../models/host_id.dart';

/// LotusBot cards waiting on every paired host (#392), read again every few seconds while Home shows.
///
/// Nothing pushes a card to the phone, so this polls; it runs only between [start] and [stop].
class ApprovalStore extends ChangeNotifier {
  ApprovalStore({required this.hosts, required this.read});

  final Iterable<HostId> Function() hosts;

  /// Null when the host could not be read: its last cards stay, since a blip must not hide one.
  final Future<List<Approval>?> Function(HostId host) read;

  static const Duration every = Duration(seconds: 3);

  final Map<HostId, List<Approval>> _byHost = {};
  final Set<String> _answered = {};
  Timer? _timer;
  bool _reading = false;
  bool _disposed = false;

  /// Oldest first, so the card that has waited longest sits on top.
  List<Approval> get waiting {
    final all = [
      for (final cards in _byHost.values)
        for (final card in cards)
          if (!_answered.contains(_key(card))) card,
    ]..sort((a, b) => a.at.compareTo(b.at));
    return List.unmodifiable(all);
  }

  void start() {
    if (_timer != null) return;
    _timer = Timer.periodic(every, (_) => unawaited(refresh()));
    unawaited(refresh());
  }

  void stop() {
    _timer?.cancel();
    _timer = null;
  }

  Future<void> refresh() async {
    if (_reading) return;
    _reading = true;
    try {
      final now = hosts().toSet();
      _byHost.removeWhere((host, _) => !now.contains(host));
      final reads = {for (final host in now) host: read(host)};
      for (final MapEntry(key: host, value: call) in reads.entries) {
        final cards = await call;
        if (cards != null) _byHost[host] = cards;
      }
      final live = {for (final cards in _byHost.values) for (final c in cards) _key(c)};
      _answered.retainAll(live);
    } finally {
      _reading = false;
    }
    if (!_disposed) notifyListeners();
  }

  /// Hides a card this phone answered, without waiting for the next read to drop it.
  void forget(Approval card) {
    _answered.add(_key(card));
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    stop();
    super.dispose();
  }

  static String _key(Approval card) => '${card.host.value}/${card.id}';
}
