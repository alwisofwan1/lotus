import 'dart:async';

import 'package:flutter/services.dart';

/// Plays one click cue by name through `CueChannel.kt`. Fire and forget: the platform
/// decides silence (ringer not on normal), and a phone without the channel plays nothing.
class CuePlayer {
  const CuePlayer();

  static const _channel = MethodChannel('lotus/cues');

  void play(String name) => unawaited(_channel.invokeMethod<bool>('play', name).catchError((_) => false));
}
