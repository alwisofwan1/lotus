import 'dart:async';
import 'package:flutter/material.dart';

import '../../shared/refreshable.dart';
import 'chat_empty.dart';
import '../chat_layout.dart';
import '../chat_scroll.dart';
import '../turn_progress.dart';
import '../../../models/conversation.dart';
import '../chat_transcript.dart';
import '../question_digits.dart';
import '../pending_dispatch.dart';
import '../../../data/agent_outcome.dart';
import '../../../models/cell_result.dart';
import 'chat_row_view.dart';
import 'chat_marks.dart';
import 'jump_to_latest.dart';

/// Chat: what you asked, what it did, what it said.
///
/// No colour except failures (a dispatch that never left, a cell in error), so the
/// permission card's amber is unmissable. Lines differ by typeface, never decoration.
/// Grouping, day breaks and the tail live in [ChatLayout]; this owns scroll-dependent state.
class ChatView extends StatefulWidget {
  const ChatView({
    required this.transcript,
    required this.onOpenTerminal,
    required this.onRefresh,
    this.footer,
    this.historyEdgeAt,
    this.pending = const [],
    this.live,
    this.turns = const [],
    this.working = false,
    this.ending = false,
    this.outcome,
    this.result,
    this.onOpenChanges,
    this.onAnswerQuestion,
    this.questionChoices = ScreenChoices.none,
    this.emptyNote,
    this.empty,
    this.onRetry,
    this.onLoadOlder,
    this.onQuote,
    super.key,
  });

  final ChatTranscript transcript;

  /// The way into raw output. Placed where the raw output would be, not in a tab at the
  /// top: raw is a property of a **step**, not of the screen, and at the end of the
  /// transcript this same line is the live tail.
  /// Null for a Chat agent the host runs with no terminal: then no way in is drawn (#359).
  final VoidCallback? onOpenTerminal;

  /// Re-reads the agent from the host.
  ///
  /// Reached by pulling at the top of the transcript: the view opens pinned to the newest
  /// line, and a socket that died leaves the tail frozen but looking fine.
  final Future<void> Function() onRefresh;

  /// The permission card, when one is being asked. Sits after the transcript because it
  /// interrupts it.
  final Widget? footer;

  /// Entry count when the host's ring is full, so the top can say where history stops.
  /// Null below the cap — nothing was dropped, so there is nothing to announce.
  final int? historyEdgeAt;

  /// What the operator said that the host has not echoed back yet.
  final List<PendingDispatch> pending;

  /// What the agent is doing right now, for a host with no conversation lane.
  final String? live;

  /// The turns behind [transcript], read for each turn's progress.
  final List<Turn> turns;

  /// Whether the agent is working now; an open turn draws its progress only then.
  final bool working;

  /// Whether the list ends with the finished turn's facts line.
  final bool ending;

  /// The ring's account of the last turn, for the tail line. Null while it is running.
  final AgentOutcome? outcome;

  /// Git's account of the disk, for the same line.
  final CellResult? result;

  /// Opens the full account in a sheet. Null when the line has nothing behind it.
  final VoidCallback? onOpenChanges;

  /// Answers a question drawn in the flow, by its printed digit. Null where this app cannot.
  final void Function(String key)? onAnswerQuestion;

  /// What the screen offers for the open question — digits, and the terminal's own choices.
  final ScreenChoices questionChoices;

  /// Shown when there is not a single row to draw: the host's ring lives in memory, so every
  /// desktop restart empties it until the agent's next turn. Not a fallback for every quiet
  /// state, as a note under a one-step transcript would talk over the agent.
  final String? emptyNote;

  /// Drawn in place of [emptyNote] when given: the page's own account of a quiet agent.
  final Widget? empty;

  /// Fetches older history on scroll-to-top (Fase 3). Null in Chat's two other states,
  /// which have nothing to page: a failed read, and a cell the host cannot record for.
  final Future<void> Function()? onLoadOlder;

  final void Function(PendingDispatch)? onRetry;

  /// Quotes a reply into the composer, unsent. Null on a surface without one.
  final void Function(String text)? onQuote;

  @override
  State<ChatView> createState() => _ChatViewState();
}

class _ChatViewState extends State<ChatView> {
  late final ChatScroll _scroll;

  /// Which finished turns' summaries the operator has opened, by turn id.
  final Set<String> _expanded = {};

  /// The highest phase each turn has shown, so a phase never goes backwards on screen.
  final Map<String, Phase> _floors = {};

  /// Each turn's progress, kept while its [Turn] is the same object and its floor is unchanged.
  final Map<String, (Turn, Phase, TurnProgress)> _progressOf = {};

  /// The rows, worked out when the widget changes rather than on every frame: a scroll
  /// that leaves the end, or a summary opened, rebuilds this and must not lay it out again.
  late ChatLayout _layout;

  void _relayout() {
    final progress = <String, TurnProgress>{};
    for (final turn in widget.turns) {
      final floor = _floors[turn.turnId] ?? Phase.reading;
      final held = _progressOf[turn.turnId];
      final p = held != null && identical(held.$1, turn) && held.$2 == floor
          ? held.$3
          : TurnProgress.of(turn, floor: floor);
      _progressOf[turn.turnId] = (turn, floor, p);
      if (turn.isOpen) _floors[turn.turnId] = p.phase;
      progress[turn.turnId] = p;
    }
    _layout = ChatLayout.of(
      widget.transcript,
      historyEdgeAt: widget.historyEdgeAt,
      pending: widget.pending,
      live: widget.live,
      progress: progress,
      working: widget.working,
      ending: widget.ending,
    );
  }

  static bool _same<T>(List<T> a, List<T> b) {
    if (identical(a, b)) return true;
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (!identical(a[i], b[i])) return false;
    }
    return true;
  }

  void _toggle(String id) => setState(() {
        if (!_expanded.remove(id)) _expanded.add(id);
      });

  /// How long the transcript was when the operator scrolled away from the end.
  int _readTo = 0;

  /// The keyboard's height as of the last frame — see [didChangeDependencies].
  double _inset = 0;

  int get _unread => (widget.transcript.items.length - _readTo).clamp(0, 999);

  @override
  void initState() {
    super.initState();
    _relayout();
    _scroll = ChatScroll(
      onStickChanged: (stuck) => setState(() {
        // Everything present at the moment of leaving counts as read; what arrives after is
        // what the counter is for.
        if (!stuck) _readTo = widget.transcript.items.length;
      }),
      onReachedTop: () => unawaited(widget.onLoadOlder?.call() ?? Future.value()),
    );
    // Open at the newest, which is what the operator came for — and what puts a waiting
    // permission card on screen instead of below a long transcript.
    _scroll.stickToBottom();
  }

  /// Follows the keyboard, not only the content: raising it shrinks the viewport and would
  /// otherwise hide the newest line behind the keys.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final inset = MediaQuery.viewInsetsOf(context).bottom;
    if (inset == _inset) return;
    _inset = inset;
    _scroll.stickToBottom();
  }

  @override
  void didUpdateWidget(ChatView old) {
    super.didUpdateWidget(old);
    // Reported before the growth check below: a page of older history changes the length
    // without anything new having happened, and the counter must not read it as forty
    // unread lines on a screen where nothing moved.
    _readTo += _scroll.noteTranscript(old.transcript, widget.transcript);
    final grew = old.transcript.items.length != widget.transcript.items.length ||
        old.pending.length != widget.pending.length ||
        old.live != widget.live ||
        old.working != widget.working ||
        old.ending != widget.ending;
    if (grew) _scroll.stickToBottom();
    if (!identical(old.transcript, widget.transcript) ||
        !_same(old.turns, widget.turns) ||
        !_same(old.pending, widget.pending) ||
        old.historyEdgeAt != widget.historyEdgeAt ||
        old.live != widget.live ||
        old.working != widget.working ||
        old.ending != widget.ending) {
      _relayout();
    }
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final layout = _layout;

    // Nothing to draw yet — a state of its own, and its own widget. See [ChatEmpty].
    // Guarded on the footer too: a permission card with no transcript behind it is not
    // an empty screen, it is the most important screen in the app.
    if (layout.rows.isEmpty && widget.footer == null && widget.empty != null) return widget.empty!;
    if (layout.rows.isEmpty && widget.footer == null && widget.emptyNote != null) {
      return ChatEmpty(
        note: widget.emptyNote!,
        onRefresh: widget.onRefresh,
        onOpenTerminal: widget.onOpenTerminal,
      );
    }

    return Stack(
      children: [
        Refreshable(
          onRefresh: widget.onRefresh,
          // `.builder`, not a children list: this rebuilds on every streamed chunk, and the list
          // form constructs a widget for every row each time (7.3ms per chunk at 800 lines).
          child: ListView.builder(
          controller: _scroll.controller,
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.only(left: 18, right: 18, top: 16, bottom: 8),
          itemCount: layout.rows.length + (widget.footer == null ? 0 : 1),
          // Keyed, and found by key: paging older history in shifts every index, and a row
          // must keep its own state (an open reply, a table scrolled sideways) when it moves.
          findChildIndexCallback: (key) => key is ValueKey<String> ? layout.indexOf(key.value) : null,
          itemBuilder: (context, i) {
            if (i >= layout.rows.length) return widget.footer;
            return ChatRowView(
              key: ValueKey(layout.keys[i]),
              row: layout.rows[i],
              expanded: _expanded,
              onToggleRun: _toggle,
              onRetry: widget.onRetry,
              outcome: widget.outcome,
              result: widget.result,
              onOpenChanges: widget.onOpenChanges,
              onAnswerQuestion: widget.onAnswerQuestion,
              questionChoices: widget.questionChoices,
              onQuote: widget.onQuote,
            );
          },
          ),
        ),
        const TranscriptTopFade(),
        // Only while the operator has scrolled away from the end. It is the one control
        // that says "there is more below", which a scrollbar on a phone does not.
        if (!_scroll.stuck)
          Positioned(
            right: JumpToLatest.inset,
            bottom: JumpToLatest.inset,
            child: JumpToLatest(
              count: _unread,
              onTap: () {
                setState(() => _readTo = widget.transcript.items.length);
                _scroll.stick();
              },
            ),
          ),
      ],
    );
  }
}
