import 'package:flutter/material.dart';

import '../features/agent/agent_screen.dart';
import '../models/cell.dart';
import 'composition_root.dart';

/// Pushes the agent pager on [cell]; answers whether its Sessions sheet asked for a new agent.
/// A push, not a replace: back belongs to the pusher, and returning is how the pager picks up a
/// reordered list. Keyed, not contextual: a wake-up tap has no widget context.
Future<bool> showAgentPager(NavigatorState? navigator, CompositionRoot root, Cell cell) async {
  // Looked at, so Home stops marking it — before the push, so the row is plain by
  // the time the operator comes back.
  root.seenMarks.markOpened(cell.ref);
  final startAgent = await navigator?.push<bool>(
    MaterialPageRoute<bool>(
      builder: (_) => AgentScreen(
        fleet: root.fleet,
        repository: root.agents,
        live: root.liveTranscript,
        pager: root.transcriptPager,
        dictation: root.dictation,
        snippets: root.snippets,
        drafts: root.drafts,
        hostLabel: root.hostLabel,
        initial: cell.ref,
        // Taken from the cell that was tapped rather than from Home's own selection:
        // one object carries both facts, so the pager cannot end up scoped to a
        // different project than the agent it opened on.
        project: cell.project,
      ),
    ),
  );
  return startAgent ?? false;
}
