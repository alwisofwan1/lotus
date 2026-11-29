import 'package:flutter/foundation.dart';

import '../core/secure_store.dart';

/// Settings → Sound and haptics, kept across restarts. Both start on; sounds still
/// follow the phone's silent mode, which the platform player checks per cue.
class FeedbackChoice extends ChangeNotifier {
  FeedbackChoice(this.store);

  final SecureStore store;

  // Namespaced, so `Credentials.load` (which reads `host:` keys) skips them.
  static const String soundKey = 'feedback:sound';
  static const String hapticsKey = 'feedback:haptics';
  static const String volumeKey = 'feedback:volume';

  bool _sound = true, _haptics = true;
  double _volume = 1;
  Future<void> _writes = Future.value();

  bool get sound => _sound;
  bool get haptics => _haptics;

  /// Sound volume, 0..1, on top of the phone's system volume. Full by default.
  double get volume => _volume;

  Future<void> load() async {
    final all = await store.readAll();
    _sound = all[soundKey] != 'off';
    _haptics = all[hapticsKey] != 'off';
    _volume = (double.tryParse(all[volumeKey] ?? '') ?? 1).clamp(0.0, 1.0);
  }

  set sound(bool on) => _set(soundKey, on, () => _sound = on, _sound);
  set haptics(bool on) => _set(hapticsKey, on, () => _haptics = on, _haptics);

  set volume(double value) {
    final next = value.clamp(0.0, 1.0);
    if (next == _volume) return;
    _volume = next;
    notifyListeners();
    _writes = _writes.then((_) => store.write(volumeKey, next.toStringAsFixed(2)));
  }

  void _set(String key, bool on, VoidCallback apply, bool was) {
    if (on == was) return;
    apply();
    notifyListeners();
    // Queued, so writes land in order and the last choice is the one stored.
    _writes = _writes.then((_) => store.write(key, on ? 'on' : 'off'));
  }
}
