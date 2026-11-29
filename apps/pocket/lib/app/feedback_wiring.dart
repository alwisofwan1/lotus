import 'package:flutter/material.dart';

import '../core/cue_player.dart';
import '../data/feedback_choice.dart';
import '../features/shared/tactile.dart';

/// Points [Tactile] at what Settings → Sound and haptics says, now and on every change.
void applyFeedback(FeedbackChoice choice, {CuePlayer player = const CuePlayer()}) {
  Tactile.haptics = choice.haptics;
  Tactile.play = choice.sound ? (cue) => player.play(cue.name, volume: choice.volume) : null;
}

/// Open and close sounds for every bottom sheet, from one place instead of each caller.
class SheetCues extends NavigatorObserver {
  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (route is ModalBottomSheetRoute) Tactile.sound(Cue.sheetOpen);
  }

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (route is ModalBottomSheetRoute) Tactile.sound(Cue.sheetClose);
  }
}
