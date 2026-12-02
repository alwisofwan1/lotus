import '../../models/transcript.dart';

/// Every prompt the host is currently carrying — what [PendingDispatch.settledBy] is
/// asked about. Built once per rebuild rather than per pending line.
Set<String> promptsIn(List<TranscriptEntry> entries) =>
    {for (final entry in entries) entry.userPrompt};

/// Something the operator said that the transcript has not caught up with yet.
///
/// Without it, what you just typed is nowhere for seconds (biometric gate, round trip,
/// then a hook). Not a [ChatTranscript] entry, which maps only what the host said;
/// [settledBy] is the whole hand-over rule.
class PendingDispatch {
  const PendingDispatch({required this.text, this.state = DispatchState.sending});

  /// Exactly what was sent, already trimmed. Compared verbatim against `userPrompt`
  /// when deciding whether the host has caught up.
  final String text;

  final DispatchState state;

  PendingDispatch get refused => PendingDispatch(text: text, state: DispatchState.failed);

  PendingDispatch get landed => PendingDispatch(text: text, state: DispatchState.accepted);

  PendingDispatch get sending => PendingDispatch(text: text);

  /// Whether one of the host's own entries is now carrying this, so the real bubble
  /// can take over and this can be dropped.
  ///
  /// Matched on text, not time: host and phone clocks are unsynchronised. A dispatch the
  /// agent never files a hook for stays on screen, which beats a line vanishing.
  bool settledBy(Iterable<String> prompts) =>
      state != DispatchState.failed && state != DispatchState.held && prompts.contains(text);
}

enum DispatchState {
  /// Kept on the phone: the agent has no terminal yet, so there is nothing to type into.
  /// Sent, in order, once the fleet reports its session (#359).
  held,

  /// In flight. The one state that says so out loud.
  sending,

  /// The host took it, but no hook has carried it back yet.
  ///
  /// Draws like a real bubble, with no marker: `sending…` would now be false, and
  /// dropping the line would make what was said disappear.
  accepted,

  /// The gate refused, or the host could not be reached. Carries its own retry, because
  /// a snackbar is gone before an operator who is walking has read it.
  failed,
}
