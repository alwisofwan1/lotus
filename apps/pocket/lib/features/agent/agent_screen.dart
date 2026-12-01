import 'package:flutter/material.dart';

import '../../data/agent_repository.dart';
import '../../data/dictation.dart';
import '../../data/fleet_store.dart';
import '../../data/live_conversation.dart';
import '../../data/transcript_pager.dart';
import '../../data/draft_keeper.dart';
import '../../data/snippets.dart';
import '../../models/cell.dart';
import '../../models/host_id.dart';
import '../shared/tactile.dart';
import 'agent_page.dart';
import 'widgets/gone_page.dart';
import 'widgets/sessions_sheet.dart';

/// The agent pager — swipe left and right instead of going home to switch.
///
/// The order and the list are Home's (`fleet.inProject`, ADR-3, ADR-12 no. 1), so right
/// always means "next, less urgent". [project] is required so the two surfaces can never
/// disagree about which agents these are.
class AgentScreen extends StatefulWidget {
  const AgentScreen({
    required this.fleet,
    required this.repository,
    required this.live,
    required this.pager,
    required this.initial,
    required this.hostLabel,
    required this.project,
    required this.snippets,
    required this.drafts,
    this.dictation,
    super.key,
  });

  final FleetStore fleet;
  final AgentRepository repository;

  /// Handed straight through to every page in the pager — the terminal's palette reads
  /// it, keyed by the cell's own host.
  final Snippets snippets;

  /// Passed straight through to each page — a draft belongs to one agent, and this screen
  /// is only the thing that pages between them.
  final DraftKeeper drafts;


  /// The microphone, or null in a build without one. Handed straight through to the
  /// composer on every page in the pager.
  final Dictation? dictation;

  /// Chat's transcript, following the socket.
  ///
  /// This screen owns it; pages only read it. Two live pages during a swipe each driving
  /// the store from `initState`/`dispose` wiped the incoming page's transcript.
  final LiveConversation live;

  /// Walks a cell's transcript backwards as the operator scrolls up (Fase 3). Owned
  /// above the pager widget for the same reason [live] is: cursors must survive a swipe.
  final TranscriptPager pager;

  /// Resolves a host's operator-facing name — `CompositionRoot.hostLabel`, the one rule
  /// Home and the switcher already share. Handed down rather than re-derived so this
  /// screen cannot become the copy that disagrees.
  final String Function(HostId host) hostLabel;

  /// The cell the operator tapped on Home.
  final CellRef initial;

  /// Which project's agents this pager may reach — the one Home was showing, taken from
  /// the tapped cell so the two cannot disagree.
  final ProjectRef project;

  @override
  State<AgentScreen> createState() => _AgentScreenState();
}

class _AgentScreenState extends State<AgentScreen> {
  /// The order and membership of the pager, frozen when it opened.
  ///
  /// A list that re-sorts between snapshots moves the swipe targets under the operator's
  /// thumb. Cell contents still update live; a new cell shows up on Home.
  late final List<CellRef> _refs;
  late final PageController _controller;

  /// Which page is current. Read only by [_windowAt] — see [_pager] for why a swipe
  /// deliberately does not `setState`.
  late int _index;

  /// [_index] as something a page can listen to. It is what decides who tails the host's
  /// output — read by pages themselves, so a swipe still needs no `setState` here.
  late final ValueNotifier<int> _active;

  /// Each page's last known cell, so a page whose agent left can still name it.
  final Map<CellRef, Cell> _lastSeen = {};

  @override
  void initState() {
    super.initState();
    final cells = widget.fleet.inProject(widget.project);
    _refs = cells.map((c) => c.ref).toList(growable: false);
    _lastSeen.addAll({for (final c in cells) c.ref: c});
    _index = _refs.indexOf(widget.initial);
    if (_index < 0) _index = 0;
    _controller = PageController(initialPage: _index);
    _active = ValueNotifier(_index);
    // Before the first page is built, so the transcript is already collecting when
    // that page's read goes out. `AgentPage` used to do this for itself, which is the
    // defect `issues/12` names.
    widget.live.follow(_windowAt(_index));
  }

  @override
  void dispose() {
    widget.live.forget();
    _controller.dispose();
    _active.dispose();
    super.dispose();
  }

  /// The cells the viewport can build while sitting on page [i].
  ///
  /// With [PageView.allowImplicitScrolling] a drag away from `i` lays out `i+2` before
  /// `onPageChanged` commits `i+1`, so a ±1 window left that page reading an uncollected
  /// cell. `LiveConversation.maxCells` is the same bound stated as a ceiling.
  static const int _reach = 2;

  List<CellRef> _windowAt(int i) => [
        for (var at = i - _reach; at <= i + _reach; at++)
          if (at >= 0 && at < _refs.length) _refs[at],
      ];

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        // The page paints the status bar itself, so Terminal's ground can reach the top of
        // the glass (v4 tiket 03) — see `AgentPage.build`.
        top: false,
        // The page paints the gesture bar's strip too, so Terminal stays dark to the edge.
        bottom: false,
        // Listens so a cell's own fields — its turn, its preview — stay current while the
        // page is open, without the set of pages changing underneath the gesture.
        child: ListenableBuilder(
          listenable: widget.fleet,
          builder: (context, _) => _pager(context),
        ),
      ),
    );
  }

  Widget _pager(BuildContext context) {
    if (_refs.isEmpty) return _gone(context, null, countdown: false);

    final byRef = {for (final cell in widget.fleet.inProject(widget.project)) cell.ref: cell};
    _lastSeen.addAll(byRef);
    // Amber pips for agents that are waiting, so the pager shows where you are needed
    // before you swipe there.
    final waitingAt = <int>{
      for (var i = 0; i < _refs.length; i++)
        if (byRef[_refs[i]]?.needsInput ?? false) i,
    };

    return PageView.builder(
      controller: _controller,
      itemCount: _refs.length,
      allowImplicitScrolling: true,
      // A swipe lands on a different agent, which is a selection change like any other.
      // No `setState`: nothing built here depends on the current page. Chat redraws via
      // `follow`, which notifies the store the pages listen to.
      onPageChanged: (i) {
        Tactile.chose();
        _index = i;
        _active.value = i;
        widget.live.follow(_windowAt(_index));
      },
      itemBuilder: (context, i) {
        final cell = byRef[_refs[i]];
        // Counts down only when it replaced the page in front; one swiped onto stays put.
        if (cell == null) return _gone(context, _refs[i], countdown: i == _index);
        return AgentPage(
          cell: cell,
          repository: widget.repository,
          live: widget.live,
          pager: widget.pager,
          snippets: widget.snippets,
          drafts: widget.drafts,
          dictation: widget.dictation,
          index: i,
          total: _refs.length,
          active: _active,
          waitingAt: waitingAt,
          hostLabel: widget.hostLabel(cell.host),
          onBack: () => Navigator.of(context).maybePop(),
          onSessions: () => _sessions(context),
        );
      },
    );
  }

  /// The dock's Sessions sheet: the pager's own agents, in the pager's order.
  ///
  /// A row jumps the pager like a swipe. `New` closes the pager with `true`; starting an
  /// agent is Home's flow, and whoever pushed this screen takes it from there.
  Future<void> _sessions(BuildContext context) async {
    final byRef = {for (final cell in widget.fleet.inProject(widget.project)) cell.ref: cell};
    final choice = await showSessionsSheet(
      context,
      cells: [for (final ref in _refs) ?byRef[ref]],
      current: _refs[_index],
      machine: widget.hostLabel,
      canStart: widget.repository.canSpawnOn(widget.project.host),
    );
    if (!context.mounted) return;
    switch (choice) {
      case OpenSession(:final ref):
        final i = _refs.indexOf(ref);
        if (i >= 0 && i != _index) _controller.jumpToPage(i);
      case StartSession():
        Navigator.of(context).pop(true);
      case null:
    }
  }

  /// The cell left the fleet while this page was open: closed elsewhere, or its host unpaired.
  Widget _gone(BuildContext context, CellRef? ref, {required bool countdown}) {
    final last = ref == null ? null : _lastSeen[ref];
    final host = ref?.host ?? widget.project.host;
    final page = GonePage(
      key: ValueKey(('gone', ref)),
      agent: last?.title,
      agentType: last?.agentType,
      machine: widget.hostLabel(host),
      reason: widget.fleet.hasAnswerFrom(host) ? GoneReason.closedElsewhere : GoneReason.unpaired,
      countdown: countdown,
      canSwipe: _refs.length > 1,
      onBack: () {
        // A sheet or dialog on top keeps the pager where it is.
        if (ModalRoute.of(context)?.isCurrent ?? true) Navigator.of(context).maybePop();
      },
    );
    return SafeArea(top: false, child: page);
  }
}
