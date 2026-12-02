part of 'agent_page.dart';

/// What the operator says, and what happens to the words afterwards.
///
/// A `part` of the page, not a helper class: all three paths need `setState`, `_pending`
/// and `_mutations`.

mixin _Speech on State<AgentPage> {
  /// True while a send is in flight, so one tap cannot become two dispatches.
  bool _sending = false;

  /// What the operator said that the host has not echoed back yet.
  final List<PendingDispatch> _pending = [];

  final TypingHandover _typing = TypingHandover();

  /// What `Add to chat` picked out of the transcript, held beside the draft rather than
  /// pasted into it. Cleared when it is sent, or when the operator drops it.
  String? _quote;

  /// Takes a quote and asks for the keyboard: quoting is the first half of a sentence,
  /// so the caret should already be waiting for the second.
  void _hold(String text) {
    setState(() => _quote = text);
    _typing.expect();
  }

  late final AgentMutations _mutations = AgentMutations(widget.repository);

  /// Re-reads the cell. Left to the page: a send changes what a read would return, and the
  /// page is what owns the view a read fills in.
  Future<void> _load();

  /// Sends text, or a permission answer (a dispatch of the printed digit, ADR-8). [echo]
  /// decides whether it shows as the operator's own bubble.
  ///
  /// Returns whether the text is accounted for on screen, so the composer knows to clear
  /// the field: true when an echo line was made, false for a digit or a send in flight.
  Future<void> _answer(PromptOption option) async {
    if (_sending) return;
    setState(() => _sending = true);
    final landed = await _mutations.answer(context, widget.cell, option);
    if (!mounted) return;
    setState(() => _sending = false);
    if (landed) {
      _typing.landed();
      await _load();
    }
  }

  /// A sentence for the agent — an answer to a prompt is [_answer], not this.
  ///
  /// The held quote is folded in **here**, at the last moment, so one string is what the
  /// host receives, what the operator's own bubble shows, and what a retry re-sends.
  /// Anything else and the three could disagree about what was said.
  Future<bool> _send(String reply) async {
    if (_sending) return false;

    final text = withQuote(_quote, reply);
    // Nothing to type into yet: kept here, and sent by [_releaseHeld] once the session exists.
    if (startingUp(widget.cell)) {
      setState(() {
        _quote = null;
        _pending.add(PendingDispatch(text: text, state: DispatchState.held));
      });
      return true;
    }
    final pending = PendingDispatch(text: text);
    setState(() {
      _quote = null;
      _pending.add(pending);
    });
    await _deliver(pending);
    return true;
  }

  /// Dispatches a line already on screen, and settles what the bubble says about it.
  Future<void> _deliver(PendingDispatch pending) async {
    setState(() => _sending = true);

    // Reason string, notice and haptic live in `AgentMutations`.
    final landed = await _mutations.dispatch(context, widget.cell, pending.text);

    if (!mounted) return;
    setState(() {
      _sending = false;
      // A refusal stays on the line it belongs to, carrying its own retry — the notice
      // names the cause, but it is gone in four seconds and this is not. A landed one
      // stops claiming anything and waits for the host's own entry to replace it.
      final at = _pending.indexOf(pending);
      if (at >= 0) _pending[at] = landed ? pending.landed : pending.refused;
    });

    // Only a landed dispatch changes the transcript — or is worth offering back later.
    if (landed) {
      unawaited(widget.snippets.remember(widget.cell.host, pending.text));
      await _load();
    }
    if (mounted) unawaited(_releaseHeld());
  }

  /// Sends what was typed while the agent was starting, oldest first, one at a time.
  Future<void> _releaseHeld() async {
    if (_sending || !mounted || startingUp(widget.cell)) return;
    final at = _pending.indexWhere((p) => p.state == DispatchState.held);
    if (at < 0) return;
    final sending = _pending[at].sending;
    setState(() => _pending[at] = sending);
    await _deliver(sending);
  }

  void _retry(PendingDispatch dispatch) {
    if (_sending) return;
    setState(() => _pending.remove(dispatch));
    unawaited(_send(dispatch.text));
  }
}
