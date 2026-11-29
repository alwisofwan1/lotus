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

  bool _sound = true, _haptics = true;
  Future<void> _writes = Future.value();

  bool get sound => _sound;
  bool get haptics => _haptics;

  Future<void> load() async {
    final all = await store.readAll();
    _sound = all[soundKey] != 'off';
    _haptics = all[hapticsKey] != 'off';
  }

  set sound(bool on) => _set(soundKey, on, () => _sound = on, _sound);
  set haptics(bool on) => _set(hapticsKey, on, () => _haptics = on, _haptics);

  void _set(String key, bool on, VoidCallback apply, bool was) {
    if (on == was) return;
    apply();
    notifyListeners();
    // Queued, so writes land in order and the last choice is the one stored.
    _writes = _writes.then((_) => store.write(key, on ? 'on' : 'off'));
  }
}
