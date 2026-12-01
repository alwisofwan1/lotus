part of 'raw_terminal.dart';

/// The clock that holds the queue count over a repaint; tests replace it.
@visibleForTesting
DateTime Function() queueClock = DateTime.now;

/// The prompt box half of [RawTerminal]: when it shows, what it covers, how it sends.
mixin _PromptHost on State<RawTerminal> {
  TerminalFeed get _feed;
  KeyOutbox get _outbox;

  /// The box's own focus; the terminal keeps [_RawTerminalState._focus] for raw keys.
  final _boxFocus = FocusNode(debugLabel: 'prompt');
  bool _sending = false;
  bool _failed = false;

  /// Why the last send failed, in a few words (`failWord`).
  String? _failReason;

  /// Sent texts not yet drawn by the pane, each with its echo count at send (#343).
  final List<({String text, int before})> _pending = [];
  Timer? _pendingLimit;

  /// A line-mode pane does not rebuild per chunk: look again while something waits.
  Timer? _recheck;

  /// Messages Claude holds, read off the screen; a repaint can hide them for a frame.
  int _queued = 0;
  DateTime _queuedAt = DateTime(0);
  static const _queueHold = Duration(seconds: 1);

  bool _composingFor(RawTerminal w) =>
      w.live && w.immersive == null && w.prompt != null && !w.prompt!.rawKeys;

  bool get _composing => _composingFor(widget);

  /// Keys off on an agent pane: the box stays, closed to one line, where the dock was (#341).
  /// A plain shell (no runner name) keeps the dock.
  bool _closedFor(RawTerminal w) => !w.live && w.immersive == null && w.prompt?.agent != null;

  bool get _closed => _closedFor(widget);

  /// Whether the `Aa` panel is open above the closed box.
  bool _look = false;

  /// The box keeps the answers under it only while the keyboard is down.
  @override
  void initState() {
    super.initState();
    _boxFocus.addListener(_boxFocusChanged);
  }

  void _boxFocusChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _send() async {
    final link = widget.prompt;
    if (link == null || _sending) return;
    final writes = promptWrites(link.draft.text, bracketed: _feed.terminal.bracketedPasteMode);
    if (writes.isEmpty) return;
    final text = link.draft.text.trim();
    final before = PaneScreen(_feed.terminal).echoes(text);
    setState(() {
      _sending = true;
      _failed = false;
    });
    final outcome = await link.send(writes);
    if (!mounted) return;
    setState(() {
      _sending = false;
      _failed = !outcome.succeeded;
      _failReason = failWord(outcome);
    });
    if (!outcome.succeeded) return;
    link.draft.clear();
    link.onSent?.call(text);
    setState(() {
      _pending.add((text: text, before: before));
    });
    // An echo the screen never shows (scrolled away, reworded) must not stay forever.
    _recheck ??= Timer.periodic(const Duration(milliseconds: 400), (timer) {
      if (!mounted || (_pending.isEmpty && _queued == 0)) {
        timer.cancel();
        _recheck = null;
      } else {
        setState(() {});
      }
    });
    _pendingLimit?.cancel();
    _pendingLimit = Timer(_echoLimit, () {
      if (mounted) setState(_pending.clear);
    });
  }

  static const _echoLimit = Duration(seconds: 12);

  /// Drops what the pane has drawn and settles the queue count; called from build.
  void _readScreen() {
    final screen = PaneScreen(_feed.terminal);
    _pending.removeWhere((p) => screen.echoes(p.text) > p.before);
    final queued = screen.queued;
    final now = queueClock();
    if (queued > 0) {
      _queued = queued;
      _queuedAt = now;
    } else if (now.difference(_queuedAt) > _queueHold) {
      _queued = 0;
    }
  }

  /// `Use`: the pane's half-typed text moves into the box, and the pane's row is cleared.
  void _usePane(PromptLink link, String text) {
    final draft = link.draft.text;
    link.draft.text = draft.isEmpty ? text : '$text $draft';
    _outbox.add(_clearLine);
  }

  static const _clearLine = '\x15';

  /// The terminal stops this far above the bottom, so the box hides the agent's own
  /// input rows and nothing else. The box can grow; the terminal does not move.
  double _terminalLift(double fontSize) {
    final link = widget.prompt;
    final rows = link == null || link.state == PromptState.asking ? 0 : link.rows;
    return (PromptBox.restHeight - rows * terminalLineHeight(fontSize) - 12).clamp(0, PromptBox.restHeight);
  }

  Widget _promptBox(PromptLink link, {required bool closed, required VoidCallback onFind, Widget? look}) {
    _readScreen();
    final claude = RunnerFamily.of(widget.provider).isClaudeFamily;
    final paneText = claude && !closed && !_sending ? PaneScreen(_feed.terminal).typed : null;
    final pending = [for (final p in _pending) p.text];
    final note = paneText != null && !pending.contains(paneText) ? paneText : null;
    final verifying = link.verifying;
    if (verifying == null) return _box(link, closed: closed, onFind: onFind, look: look, note: note, pending: pending);
    return ValueListenableBuilder(
      valueListenable: verifying,
      builder: (context, asking, _) =>
          _box(link, closed: closed, onFind: onFind, look: look, note: note, pending: pending, verifying: asking),
    );
  }

  Widget _box(
    PromptLink link, {
    required bool closed,
    required VoidCallback onFind,
    required Widget? look,
    required String? note,
    required List<String> pending,
    bool verifying = false,
  }) {
    return PromptBox(
        controller: link.draft,
        focusNode: _boxFocus,
        title: link.title,
        agent: link.agent,
        state: link.state,
        tools: closed
            ? closedTools(link.state, failed: _failed)
            : promptTools(widget.provider, link.state, failed: _failed),
        sending: _sending,
        failed: _failed,
        failReason: _failReason,
        verifying: verifying && _sending,
        onSend: _send,
        onKey: (bytes) => _outbox.add(bytes),
        onRawKeys: link.onRawKeys,
        onHide: () => widget.onToggleLive?.call(),
        loadCommands: link.commands,
        loadMentions: link.mentions,
        shellMode: readsAgentTools(widget.provider),
        folder: link.folder,
        closed: closed,
        onOpen: widget.onToggleLive,
        onFind: onFind,
        onLook: () => setState(() => _look = !_look),
        lookOn: _look,
        above: _look ? look : null,
        pending: closed ? const [] : pending,
        queued: _queued,
        paneText: note,
        onClearPane: () => _outbox.add(_clearLine),
        onUsePane: note == null ? null : () => _usePane(link, note),
        loadEarlier: link.earlier,
      );
  }
}
