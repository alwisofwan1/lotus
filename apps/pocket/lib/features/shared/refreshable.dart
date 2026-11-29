import 'package:flutter/material.dart';

import '../../app/theme/theme.dart';

/// Pull down to ask the machines again. The fleet normally arrives over a WebSocket; this is
/// for when the socket died (tunnel, sleeping laptop) and the app is silently waiting on a
/// backoff. It wraps a real future that resolves when a host answers or fails, never a fake
/// delay. [Refreshable.fill] gives an empty screen a viewport-tall scrollable to pull from.
class Refreshable extends StatelessWidget {
  /// For a child that is already its own scrollable — a `ListView`, usually.
  ///
  /// That child **must** set `physics: const AlwaysScrollableScrollPhysics()`, or a
  /// list shorter than the screen refuses to overscroll and the gesture silently does
  /// nothing on exactly the sparse fleets where it is most wanted.
  const Refreshable({required this.onRefresh, required this.child, super.key})
      : _fills = false;

  /// For a child that does not scroll: an empty state, a centred notice.
  const Refreshable.fill({required this.onRefresh, required this.child, super.key})
      : _fills = true;

  /// The real work. Resolves when the hosts have answered or failed — never earlier.
  final Future<void> Function() onRefresh;

  final Widget child;

  final bool _fills;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return RefreshIndicator(
      onRefresh: onRefresh,
      // `text` on the app floor, the same inverted pair every pressable thing in this
      // app uses. Not `waiting`: amber means *something is asked of you* (`MVP.md`),
      // and this is the operator asking the machine, which is the opposite direction.
      color: t.text,
      backgroundColor: Color.alphaBlend(t.raise, t.bg),
      // Below the default 40. The indicator drops from the top of the content area,
      // which on Home sits under a header that is already 60-odd pixels tall, and at
      // the default it appears to belong to the title rather than to the list.
      displacement: 28,
      strokeWidth: 2,
      child: _fills ? _scrollableFill() : child,
    );
  }

  /// A viewport-tall scroll view, so a screen with one sentence can still be pulled; without
  /// the `ConstrainedBox` minimum height everything below the text is inert.
  Widget _scrollableFill() => LayoutBuilder(
        builder: (context, box) => SingleChildScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: box.maxHeight),
            child: child,
          ),
        ),
      );
}
