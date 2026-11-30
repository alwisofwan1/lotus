import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/cell.dart';
import '../../../models/host_id.dart';
import 'cell_row.dart';
import 'swipe_to_close.dart';

/// One project's agents, in `FleetStore` order: waiting first (ADR-12 no. 1).
/// Only the hairlines live here; the last one closes the list. The list holds which lane is open,
/// one at a time, so agents do not become a list of control panels.
class CellList extends StatelessWidget {
  const CellList({
    required this.cells,
    required this.onOpen,
    this.isStale = false,
    this.onStartAgent,
    this.onClose,
    this.canClose,
    this.openLane,
    this.onOpenLane,
    this.isUnread,
    super.key,
  });

  final List<Cell> cells;
  final void Function(Cell cell) onOpen;

  /// Ends this cell, and answers whether it really ended. Null on a host that never
  /// advertised `close`, and then no row gets a swipe lane at all — a gesture the machine
  /// could not honour is worse than none (ADR-14).
  final Future<bool> Function(Cell cell)? onClose;

  /// Asked per cell rather than once: a project lives on one host today, but this list is
  /// not the place to assume it always will.
  final bool Function(Cell cell)? canClose;

  /// Which lane is swiped open, and how it changes. Held above this widget so **one at a
  /// time** is a property of the list rather than of each row.
  final CellRef? openLane;
  final void Function(CellRef ref, bool open)? onOpenLane;

  /// Turns the composer into the way to start an agent. Null draws no row at all —
  /// on a host that never advertised `spawn` there is nothing to offer, and ADR-14's
  /// rule is that an unhonourable control is worse than empty space.
  final VoidCallback? onStartAgent;

  /// Finished since last opened. Null: no row is ever marked.
  final bool Function(Cell cell)? isUnread;

  /// The host stopped answering, so every row is the last thing it said.
  /// Dims the whole list once, since staleness belongs to the source, not to one agent. A waiting
  /// row's amber recedes too: it cannot be answered while the machine is unreachable.
  final bool isStale;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Opacity(opacity: isStale ? 0.45 : 1, child: _list(t));
  }

  Widget _list(AppTokens t) => ListView.builder(
    // Flutter's documented requirement for pull-to-refresh over a short list. Not needed today
    // (a `ListView` notifies overscroll anyway); insurance against a `ScrollBehavior` change.
    physics: const AlwaysScrollableScrollPhysics(),
    padding: const EdgeInsets.only(top: 20),
    // One past the agents when there is a row to add: the list closes on it, so the
    // hairline that used to end the list now sits under something pressable rather
    // than under nothing.
    itemCount: cells.length + (onStartAgent == null ? 0 : 1),
    // A row's state (its open lane, its collapse after a close) belongs to its cell, not to
    // its position: unkeyed, a closed row's collapse passed to the cell that moved up into
    // its slot, and that agent vanished until the screen was rebuilt (2026-11-30).
    findChildIndexCallback: (key) {
      if (key is! ValueKey<CellRef>) return null;
      final i = cells.indexWhere((c) => c.ref == key.value);
      return i < 0 ? null : i;
    },
    itemBuilder: (context, i) {
      final last = i == cells.length + (onStartAgent == null ? 0 : 1) - 1;
      // No hairlines since the 2026-08-27 revamp: rows are 76px and told apart by
      // their own height and mark. One rule below the last row keeps the list's foot
      // where the composer begins.
      return DecoratedBox(
        key: i < cells.length ? ValueKey<CellRef>(cells[i].ref) : null,
        decoration: BoxDecoration(
          border: Border(bottom: last ? BorderSide(color: t.line) : BorderSide.none),
        ),
        child: i < cells.length
            ? _tile(cells[i])
            : _StartAgentRow(onTap: onStartAgent!),
      );
    },
  );

  /// A row, wrapped in its swipe lane where the host allows one.
  ///
  /// The lane is absent rather than inert on a host that cannot end a cell, so the gesture
  /// never exists somewhere it would fail — the same rule the drawer's `Close` followed.
  Widget _tile(Cell cell) {
    final close = onClose;
    if (close == null || !(canClose?.call(cell) ?? false)) {
      return CellRow(cell: cell, onOpen: () => onOpen(cell), unread: isUnread?.call(cell) ?? false);
    }

    return SwipeToClose(
      agent: cell.title,
      isOpen: openLane == cell.ref,
      onOpenChanged: (open) => onOpenLane?.call(cell.ref, open),
      onClose: () => close(cell),
      child: CellRow(cell: cell, onOpen: () => onOpen(cell), unread: isUnread?.call(cell) ?? false),
    );
  }
}

/// `+  New agent`: the last row, same shape as the agents above it.
/// A row rather than a floating button, which would be the first chrome on this screen and
/// would hover where the composer is.
class _StartAgentRow extends StatelessWidget {
  const _StartAgentRow({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return InkWell(
      onTap: onTap,
      splashColor: t.raise,
      highlightColor: t.raise,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 76),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
          child: Row(
            children: [
              // The `+` stands in the mark column, so every row on Home shares one left
              // edge whether it names an agent or makes one. Thin, because it is an
              // affordance beside seven brand marks, not an eighth mark.
              SizedBox(
                width: CellRow.markColumn,
                height: CellRow.markColumn,
                child: Center(
                  child: Text(
                    '+',
                    style: t.ui.copyWith(fontSize: 26, fontWeight: FontWeight.w300, height: 1, color: t.muted),
                  ),
                ),
              ),
              const SizedBox(width: 14),
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    'New agent',
                    style: t.serif.copyWith(fontSize: 19, fontWeight: FontWeight.w500, letterSpacing: -0.3, color: t.dim),
                  ),
                  const SizedBox(height: 5),
                  // What the tap does, because it now opens the sheet at once.
                  Text('give it a task', style: t.mono.copyWith(fontSize: 11.5, height: 1.4, color: t.faint)),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
