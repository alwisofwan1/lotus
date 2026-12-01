import 'dart:async';

import 'package:flutter/material.dart';
import 'package:xterm/xterm.dart';

import '../../../app/theme/theme.dart';
import '../../../data/output_buffer.dart';
import '../../../models/host_id.dart';
import '../../../models/runner_family.dart';
import '../terminal_feed.dart';
import '../terminal_replies.dart';
import '../terminal_geometry.dart';
import '../input_latency_probe.dart';
import '../key_outbox.dart';
import '../mouse_wheel.dart';
import '../pane_screen.dart';
import '../prompt_send.dart';
import '../prompt_tools.dart';
import '../wheel_lane.dart';
import '../sticky_keys.dart';
import '../terminal_search.dart';
import 'find_bar.dart';
import 'immersive_controls.dart';
import 'key_bar.dart';
import 'selection_menu.dart';
import 'terminal_dock.dart';
import 'terminal_look.dart';
import 'terminal_metrics.dart';
import 'pinch_to_size.dart';
import '../../shared/mutation_notice.dart' show failWord;
import 'prompt_box.dart';
import 'raw_terminal_surface.dart';

part 'raw_terminal_lift.dart';
part 'raw_terminal_prompt.dart';

/// The PTY as it is — drawn the way *this* pane's output deserves, not one way for all.
///
/// The mode comes from what the pane keeps doing ([AnsiGuard.paintsScreen]): a TUI is pinned
/// and panned, line output is reflowed. No manual override, since reflowing a screen-painter
/// is a broken render. [TerminalGeometry] is measured off a generously sized emulator.
class RawTerminal extends StatefulWidget {
  const RawTerminal({
    required this.buffer,
    required this.cell,
    this.onPick,
    this.onAsk,
    this.agent,
    this.onFinding,
    this.onInput,
    this.onToggleLive,
    this.live = false,
    this.provider,
    this.answers,
    this.onSessions,
    this.immersive,
    this.onGrid,
    this.sized = false,
    this.prompt,
    super.key,
  });

  final OutputBuffer buffer;

  /// Whose output this draws — the buffer is shared across the pager. Not part of the key
  /// on purpose: one emulator lives as long as the page, whichever view is shown.
  final CellRef cell;

  /// Hands a selected line to whoever owns the composer. Never runs it.
  final ValueChanged<String>? onPick;

  /// Hands a selection to Chat as a quote, to ask [agent] about it. Never sends.
  final ValueChanged<String>? onAsk;

  /// Who the selection menu's `Ask` names.
  final String? agent;

  /// Told when the find bar opens and closes, so the page can lend it the header's row.
  final ValueChanged<bool>? onFinding;

  /// Sends bytes to the pane's PTY, completing when the host answered — that `Future` is
  /// what [KeyOutbox] serialises on. Null keeps this terminal read-only, which is what
  /// ADR-6 means until the operator asks otherwise.
  final Future<void> Function(String data)? onInput;

  /// Whether keys reach the pane, owned by the page ([PageMode.live]). The dock's
  /// `Type to session` turns it on; the page's mini bar turns it off.
  final bool live;

  final VoidCallback? onToggleLive;

  /// Which runner is on the other end, so the key bar can offer keys it reads.
  final String? provider;

  /// The prompt's quick answers, drawn right above the dock (v4 tiket 06). Built by the
  /// caller, which holds the ADR-8 gate; here it is only placed. Under the prompt box
  /// they stay while its keyboard is down; the raw key bar drops them.
  final Widget? answers;

  /// The dock's Sessions button (v4 tiket 08); null draws none.
  final VoidCallback? onSessions;

  /// Landscape full screen (v4 tiket 10): the dock gives way to floating controls.
  final ImmersiveExits? immersive;

  /// The area in cells, for the phone's hold on the pane's size (v4 tiket 11).
  final void Function(int cols, int rows)? onGrid;

  /// The host holds the pane at the phone's grid — draw it natively (`RawTerminalSurface`).
  final bool sized;

  /// Keys on show a prompt box instead of the key bar, unless the operator picked raw keys.
  final PromptLink? prompt;

  @override
  State<RawTerminal> createState() => _RawTerminalState();
}

class _RawTerminalState extends State<RawTerminal> with _SelectionLift, _PromptHost {
  @override
  late TerminalFeed _feed = _newFeed();

  TerminalFeed _newFeed() => TerminalFeed(
    buffer: widget.buffer,
    cell: widget.cell,
    inputHandler: _sticky.wrap(defaultInputHandler),
    onTyped: _sticky.spend,
    onOutput: (data) {
      // Empty writes are dropped: `CustomTextEdit` reports state updates that change nothing
      // as `''`, and the host answers 400 *data is required* to it.
      if (data.isEmpty) return;
      // The emulator answering the program, not the operator: the Mac's pane answers it.
      if (isTerminalReply(data)) return;
      final out = fixWheel(data);
      // A drag over a full-screen TUI is a scroll only the program can do: it goes through
      // with keys off too (same gate), on its own lane so it never waits a round trip.
      if (isWheelOnly(out)) {
        _wheel.add(out);
      } else if (widget.live) {
        _outbox.add(_probe.pressed(out));
      }
    },
  )..addListener(_onFeed);

  /// ctrl and alt, shared by the key bar and the phone's keyboard.
  final _sticky = StickyKeys();

  /// The emulator is replaced when the pane changes what it does; a search pinned to
  /// the old one would point at rows that no longer exist.
  int _generation = 0;

  /// The terminal's own focus. Requesting it opens the phone's keyboard and puts the
  /// caret in the pane; what was missing was anyone asking on the operator's behalf.
  final _focus = FocusNode(debugLabel: 'terminal');

  /// One sender, in order — see [KeyOutbox] for what happened without it.
  @override
  late final _outbox = KeyOutbox(_probe.timed((data) async => widget.onInput?.call(data)));
  late final _probe = InputLatencyProbe(widget.buffer, widget.cell); // v4 tiket 12
  late final _wheel = WheelLane((data) async => widget.onInput?.call(data));

  TerminalZoom _zoom = TerminalZoom.fit;

  /// How large the cells are drawn. Held here because three things downstream are
  /// measured from it: the text style, the line box, and one cell's advance width.
  double _fontSize = terminalFontSteps[terminalFontDefault];

  /// Ours rather than the library's own: a selection nobody can read cannot be copied.
  @override
  late final _selection = TerminalController()..addListener(_forgetLift);
  /// Non-null while the find bar is up. Rebuilt with the emulator: its hits are rows in
  /// *that* buffer, and a mode switch replaces it.
  TerminalSearch? _search;

  void _onFeed() {
    if (!mounted) return;
    if (_feed.generation != _generation) {
      _generation = _feed.generation;
      final searching = _search != null;
      _search?.dispose();
      _search = searching ? _newSearch() : null;
    }
    setState(() {});
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final palette = context.terminalPalette;
    _search?.restyle(
      otherHit: palette[TermRole.findHit],
      currentHit: palette[TermRole.findHitCurrent],
    );
  }

  @override
  void didUpdateWidget(RawTerminal old) {
    super.didUpdateWidget(old);
    // Keys on: take the keyboard rather than making the operator tap the surface too.
    // Keys off: give it back, or one stays open over a terminal that stopped listening.
    final composing = _composing;
    if (old.live != widget.live || _composingFor(old) != composing) {
      if (!widget.live) {
        _focus.unfocus();
        _boxFocus.unfocus();
        _sticky.release();
      } else {
        (composing ? _boxFocus : _focus).requestFocus();
      }
    }
    if (old.sized && !widget.sized) _feed.unsized();
    if (old.buffer == widget.buffer && old.cell == widget.cell) return;
    _feed
      ..removeListener(_onFeed)
      ..dispose();
    _feed = _newFeed();
  }

  @override
  void dispose() {
    _outbox.dispose();
    _wheel.dispose();
    _probe.dispose();
    _focus.dispose();
    _boxFocus.dispose();
    _pendingLimit?.cancel();
    _recheck?.cancel();
    _sticky.dispose();
    _feed
      ..removeListener(_onFeed)
      ..dispose();
    _search?.dispose();
    _selection.dispose();
    _lift.dispose();
    super.dispose();
  }

  /// Opens the find bar, or closes it and takes its highlights with it — the bar's `✕`
  /// and the dock's `⌕` are the same instruction from opposite sides.
  /// One pinch step along [terminalFontSteps], kept inside its ends.
  void _stepFont(int by) {
    final at = terminalFontSteps.indexOf(_fontSize);
    final next = ((at < 0 ? terminalFontDefault : at) + by).clamp(0, terminalFontSteps.length - 1);
    if (terminalFontSteps[next] != _fontSize) setState(() => _fontSize = terminalFontSteps[next]);
  }

  void _toggleFind() {
    final open = _search;
    setState(() {
      open?.dispose();
      _search = open == null ? _newSearch() : null;
    });
    widget.onFinding?.call(open == null);
  }

  /// Rebuilds this widget, not only the bar: the surfaces are aimed from `build`, and
  /// the bar's own listener was showing `1/6` over a viewport still on the cursor.
  TerminalSearch _newSearch() =>
      TerminalSearch(
        terminal: _feed.terminal,
        controller: _selection,
        otherHit: context.terminalPalette[TermRole.findHit],
        currentHit: context.terminalPalette[TermRole.findHitCurrent],
      )
        ..addListener(() => setState(() {}));

  Widget _immersed(Widget terminal) => switch (widget.immersive) {
        null => terminal,
        final exits => ImmersiveControls(
            live: widget.live,
            onChat: exits.onChat,
            onFind: _toggleFind,
            onExit: exits.onExit,
            onKeys: widget.onInput == null ? null : widget.onToggleLive,
            onSessions: widget.onSessions,
            child: terminal,
          ),
      };

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final composing = _composing;
    final closed = _closed;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_search case final search?) FindBar(search: search, onClose: _toggleFind),
        // R-4: what is missing is said out loud. The ring buffer is 64 KB, so a long
        // reconnect leaves a hole, and a terminal that looked seamless would be lying.
        ListenableBuilder(
          listenable: widget.buffer,
          builder: (context, _) => widget.buffer.truncated
              ? terminalGapNotice(t, widget.buffer.missingBytes)
              : const SizedBox.shrink(),
        ),
        Expanded(
          child: _immersed(Stack(
            key: _stack,
            children: [
              Positioned(
                left: 0,
                top: 0,
                right: 0,
                bottom: closed ? PromptBox.closedHeight : (composing ? _terminalLift(_fontSize) : 0),
                child: Listener(
                  onPointerUp: _noteLift,
                  child: PinchToSize(
                    onStep: _stepFont,
                    child: RawTerminalSurface(
                      feed: _feed,
                      controller: _selection,
                      live: widget.live && !composing,
                      focusNode: _focus,
                      fontSize: _fontSize,
                      zoom: _zoom,
                      focusLine: _search?.focusLine,
                      onGrid: widget.onGrid,
                      sized: widget.sized,
                    ),
                  ),
                ),
              ),
              Positioned.fill(
                child: SelectionMenu(
                  terminal: _feed.terminal,
                  controller: _selection,
                  anchor: _lift,
                  agent: widget.agent,
                  onSendToChat: widget.onPick,
                  onAsk: widget.onAsk,
                ),
              ),
              // One place for the box, open or closed, so its clock and draft carry over.
              if (composing || closed)
                Positioned(
                  left: 0,
                  right: 0,
                  bottom: 0,
                  child: _promptBox(
                    widget.prompt!,
                    closed: closed,
                    onFind: _toggleFind,
                    look: TerminalLook(
                      fit: _feed.fit,
                      zoom: _zoom,
                      fontSize: _fontSize,
                      onZoom: (zoom) => setState(() => _zoom = zoom),
                      onFontSize: (size) => setState(() => _fontSize = size),
                    ),
                  ),
                ),
            ],
          )),
        ),
        // Keys live: the key bar. Keys off: the dock, whose `Type to session` is the one
        // door to typing (v4 tiket 04). Never both — they answer the same question.
        if (widget.answers case final answers? when !widget.live || (composing && !_boxFocus.hasFocus)) answers,
        if (composing || closed)
          const SizedBox.shrink()
        else if (widget.live)
          KeyBar(
            terminal: _feed.terminal,
            provider: widget.provider,
            sticky: _sticky,
            // `● keys` goes back to the prompt box where the pane has one; else keys off.
            onKeys: widget.prompt?.onRawKeys ?? () => widget.onToggleLive?.call(),
            keysLabel: widget.prompt == null ? 'Keys off' : 'Prompt box',
          )
        else if (widget.immersive == null)
          TerminalDock(
            fit: _feed.fit,
            zoom: _zoom,
            geometry: _feed.geometry,
            fontSize: _fontSize,
            onZoom: (zoom) => setState(() => _zoom = zoom),
            onFontSize: (size) => setState(() => _fontSize = size),
            onFind: _toggleFind,
            onType: widget.onInput == null ? null : widget.onToggleLive,
            onSessions: widget.onSessions,
          ),
      ],
    );
  }
}
