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

  static const _claudeTools = [
    PromptTool('/', hint: 'cmd', insert: '/', semantics: 'Command'),
    PromptTool('@', hint: 'file', insert: '@', semantics: 'File'),
    PromptTool('!', hint: 'shell', insert: '!', semantics: 'Shell command'),
  ];
  static const _plainTools = [
    PromptTool('esc', bytes: '\x1b', semantics: 'Escape'),
    PromptTool('^C', bytes: '\x03', semantics: 'Interrupt'),
  ];

  /// The terminal stops this far above the bottom, so the box hides the agent's own
  /// input rows and nothing else. The box can grow; the terminal does not move.
  double _terminalLift(double fontSize) {
    final link = widget.prompt;
    final rows = link == null || link.state == PromptState.asking ? 0 : link.rows;
    return (PromptBox.restHeight - rows * terminalLineHeight(fontSize) - 12).clamp(0, PromptBox.restHeight);
  }

  Widget _promptBox(PromptLink link) => PromptBox(
        controller: link.draft,
        focusNode: _boxFocus,
        title: link.title,
        agent: link.agent,
        state: link.state,
        tools: RunnerFamily.of(widget.provider).isClaudeFamily ? _claudeTools : _plainTools,
        sending: _sending,
        failed: _failed,
        onSend: _send,
        onKey: (bytes) => _outbox.add(bytes),
        onRawKeys: link.onRawKeys,
        onHide: () => widget.onToggleLive?.call(),
      );
}
