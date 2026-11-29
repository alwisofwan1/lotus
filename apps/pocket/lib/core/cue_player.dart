import 'dart:async';

import 'package:flutter/services.dart';

/// Plays one click cue by name through `CueChannel.kt`. Fire and forget: the platform
/// decides silence (ringer not on normal), and a phone without the channel plays nothing.
class CuePlayer {
  const CuePlayer();

  static const _channel = MethodChannel('lotus/cues');

  /// [volume] is 0..1, applied on top of the phone's system volume.
  void play(String name, {double volume = 1}) => unawaited(
      _channel.invokeMethod<bool>('play', {'name': name, 'volume': volume}).catchError((_) => false));
}
