import 'package:flutter/widgets.dart';

import 'chat_transcript.dart';

/// Where Chat is looking, and the only three things allowed to move it.
///
/// * [stickToBottom] — new content pulls the view down, until the operator scrolls away.
/// * [noteTranscript] — a page of older history arrived above; put the reader back.
/// * the operator's own finger, which this never fights.
class ChatScroll {
  ChatScroll({required this.onStickChanged, required this.onReachedTop}) {
    controller.addListener(_onScroll);
  }

  final ScrollController controller = ScrollController();

  /// Called only when stickiness actually flips, so the widget sets state once per change.
  final void Function(bool stuck) onStickChanged;

  /// Called while the viewport is within [topSlack] of the start. Deliberately **not**
  /// debounced here: a scroll fires this many times and `TranscriptPager` already refuses a
  /// second request for a cell it is still fetching. Two guards would be two places to get
  /// the reset wrong.
  final VoidCallback onReachedTop;

  /// How close to an edge still counts as being at it.
  ///
  /// Not zero: a line arriving between the scroll notification and the frame that follows
  /// leaves a few pixels of slack, and demanding an exact match would drop stickiness at
  /// random.
  static const double topSlack = 48;
  static const double bottomSlack = 48;

  bool _stuck = true;
  bool _disposed = false;

  /// Whether new content should pull the view down with it.
  ///
  /// True until the operator scrolls up, and true again the moment they come back to the
  /// bottom. Without the release, reading something from earlier in the turn would be yanked
  /// away every time the agent ran another tool.
  bool get stuck => _stuck;

  /// Pins to the bottom and stays there until the operator scrolls away.
  void stick() {
    _setStuck(true);
    stickToBottom();
  }

  void dispose() {
    _disposed = true;
    controller.dispose();
  }

    /// Scrolls to the end after the frame that adds the new content.
    ///
    /// Repeated post-frame because a lazy `ListView`'s `maxScrollExtent` only covers what is
    /// laid out; it converges in two or three passes. Bounded, so a list that keeps growing
    /// cannot spin every frame.
  void stickToBottom({int attempts = 4}) {
    if (!_stuck) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_disposed || !controller.hasClients || !_stuck) return;
      final end = controller.position.maxScrollExtent;
      if (controller.position.pixels >= end) return;
      controller.jumpTo(end);
      if (attempts > 1) stickToBottom(attempts: attempts - 1);
    });
  }

        /// Takes the transcript as it now is, and reports how many rows arrived in front of
        /// what was there before, keeping the operator's place. Content inserted above the
        /// viewport shifts everything down while `pixels` stays, so the growth is added back.
        /// Only while reading history: at the bottom [stickToBottom] owns the position.
  int noteTranscript(ChatTranscript before, ChatTranscript now) {
    final prepended = prependedCount(before, now);
    if (prepended == 0 || _stuck || !controller.hasClients) return prepended;

    final extentBefore = controller.position.maxScrollExtent;
    final pixelsBefore = controller.position.pixels;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_disposed || !controller.hasClients) return;
      final position = controller.position;
      final added = position.maxScrollExtent - extentBefore;
      // Nothing measurable arrived, or the list shrank. Either way there is no correction to
      // make, and jumping on a guess is worse than the pixel or two it would have saved.
      if (added <= 0) return;
      final target =
          (pixelsBefore + added).clamp(position.minScrollExtent, position.maxScrollExtent);
      if ((target - position.pixels).abs() < 0.5) return;
      controller.jumpTo(target);
    });
    return prepended;
  }

    /// How many rows [now] gained in front of [before].
    ///
    /// Counted, not inferred from growth: a history page and a live line can land in the
    /// same frame. Searched no further than the growth itself; beyond that the answer is
    /// zero. Compared by value, since `ChatTranscript.ofTurns` rebuilds every item.
  static int prependedCount(ChatTranscript before, ChatTranscript now) {
    if (before.items.isEmpty) return 0;
    final lead = _keyOf(before.items.first);
    final growth = now.items.length - before.items.length;
    if (growth <= 0) return 0;
    final limit = growth < now.items.length ? growth : now.items.length - 1;
    for (var i = 0; i <= limit; i++) {
      if (_keyOf(now.items[i]) == lead) return i;
    }
    return 0;
  }

  /// What makes two rendered lines the same line, for the comparison above only.
  ///
  /// Not an identity the rest of the app may rely on — [ChatItem] deliberately has none, and
  /// inventing one here would be inventing it everywhere. These are the three fields that
  /// cannot coincide across two different lines of one transcript.
  static String _keyOf(ChatItem item) =>
      '${item.kind}|${item.timestamp.microsecondsSinceEpoch}|${item.text}';

  void _onScroll() {
    if (_disposed || !controller.hasClients) return;
    final position = controller.position;
    // Near the top, not at it: a list that has to reach exactly zero never triggers on a
    // flick that decelerates a few pixels short.
    if (position.pixels <= topSlack) onReachedTop();
    _setStuck(position.pixels >= position.maxScrollExtent - bottomSlack);
  }

  void _setStuck(bool value) {
    if (value == _stuck) return;
    _stuck = value;
    onStickChanged(value);
  }
}
