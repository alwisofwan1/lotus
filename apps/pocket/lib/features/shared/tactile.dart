import 'package:flutter/services.dart';

/// What the phone does in the hand, named by what happened, not by how hard it buzzes: three
/// verbs so the same kind of act always feels the same. No haptic for a `waiting` cell arriving
/// in the foreground (push path, ADR-4). Fire-and-forget; a device with haptics off does nothing.
abstract final class Tactile {
  /// Settings → Sound and haptics. Off means the platform call is never made.
  static bool haptics = true;

  /// Where a [Cue] goes; `app/` sets it to the platform player when sounds are on.
  /// Null in tests and while sounds are off, so a cue then does nothing.
  static void Function(Cue cue)? play;

  /// The operator moved a selection: a different target, a different project, a swipe
  /// to the next agent in the pager. Nothing has been committed and nothing has left
  /// the phone — the lightest thing the platform offers, and the same one the OS uses
  /// for a picker wheel.
  static void chose() => _feel(HapticFeedback.selectionClick, Cue.select);

  /// A switch flipped: the same weight as [chose], with its own press-and-release sound.
  static void toggled() => _feel(HapticFeedback.selectionClick, Cue.toggle);

  /// Words left for a machine. The confirmation the eye may not be on the screen to
  /// receive — this is the moment the composer clears, and until now that was the only
  /// signal a dispatch had started at all.
  static void sent() => _feel(HapticFeedback.mediumImpact, Cue.send);

  /// A permission was answered. The heaviest: the one irreversible act doable from a pocket
  /// (ADR-8 gives every answer equal visual weight), so an accidental answer must be felt.
  static void answered() => _feel(HapticFeedback.heavyImpact, Cue.done);

  /// A hold or a swipe crossed its line: a buzz with no sound, `firm` once it is done.
  static void reached({bool firm = false}) {
    if (haptics) firm ? HapticFeedback.mediumImpact() : HapticFeedback.selectionClick();
  }

  /// A sound with no buzz: a plain tap, or a sheet opening and closing.
  static void sound(Cue cue) => play?.call(cue);

  static void _feel(Future<void> Function() buzz, Cue cue) {
    if (haptics) buzz();
    play?.call(cue);
  }
}

/// The click set in `DESIGN.md` §7, named by event. Each name is the platform's key.
enum Cue { tap, select, toggle, sheetOpen, sheetClose, send, done }
