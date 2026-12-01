part of 'raw_terminal.dart';

/// The prompt box half of [RawTerminal]: when it shows, what it covers, how it sends.
mixin _PromptHost on State<RawTerminal> {
  TerminalFeed get _feed;
  KeyOutbox get _outbox;

  /// The box's own focus; the terminal keeps [_RawTerminalState._focus] for raw keys.
  final _boxFocus = FocusNode(debugLabel: 'prompt');
  bool _sending = false;
  bool _failed = false;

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
    setState(() {
      _sending = true;
      _failed = false;
    });
    final ok = await link.send(writes);
    if (!mounted) return;
    setState(() {
      _sending = false;
      _failed = !ok;
    });
    if (ok) link.draft.clear();
  }

  /// The terminal stops this far above the bottom, so the box hides the agent's own
  /// input rows and nothing else. The box can grow; the terminal does not move.
  double _terminalLift(double fontSize) {
    final link = widget.prompt;
    final rows = link == null || link.state == PromptState.asking ? 0 : link.rows;
    return (PromptBox.restHeight - rows * terminalLineHeight(fontSize) - 12).clamp(0, PromptBox.restHeight);
  }

  Widget _promptBox(PromptLink link, {required bool closed, required VoidCallback onFind, Widget? look}) => PromptBox(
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
        onSend: _send,
        onKey: (bytes) => _outbox.add(bytes),
        onRawKeys: link.onRawKeys,
        onHide: () => widget.onToggleLive?.call(),
        loadCommands: link.commands,
        loadMentions: link.mentions,
        shellMode: RunnerFamily.of(widget.provider).isClaudeFamily,
        folder: link.folder,
        closed: closed,
        onOpen: widget.onToggleLive,
        onFind: onFind,
        onLook: () => setState(() => _look = !_look),
        lookOn: _look,
        above: _look ? look : null,
      );
}
