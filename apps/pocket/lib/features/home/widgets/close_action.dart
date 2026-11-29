import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';
import 'swipe_to_close.dart';

/// The button that ends one agent, revealed by a swipe and **held** to commit.
/// Type, not a trash icon: nothing is deleted, one pane ends. Holding replaces the confirm dialog
/// by putting the deliberation inside the control; releasing cancels. No undo: the host kills
/// the pane, and offering `UNDO` that does nothing would be worse.
class CloseAction extends StatefulWidget {
  const CloseAction({
    required this.agent,
    required this.progress,
    required this.onCommit,
    super.key,
  });

  final String agent;

  /// Sejauh mana barisnya sudah tergeser, 0..1. Dipakai untuk parallax, skala, dan kekuatan
  /// tint — jadi tiga keadaan (petunjuk, terkunci, komit) benar-benar bertahap.
  final double progress;

  final VoidCallback onCommit;

  /// Lama tahan untuk komit.
  static const Duration holdFor = Duration(milliseconds: 450);

  /// Berapa jauh tombolnya tertinggal dari jari. Bergerak lebih lambat membuatnya terbaca
  /// sebagai benda yang ditarik masuk alih-alih lapisan yang kebetulan tersingkap.
  static const double parallax = 26;

  @override
  State<CloseAction> createState() => _CloseActionState();
}

class _CloseActionState extends State<CloseAction>
    with SingleTickerProviderStateMixin {
  late final AnimationController _hold = AnimationController(
    vsync: this,
    duration: CloseAction.holdFor,
    reverseDuration: SwipeToClose.closeIn,
  )..addStatusListener(_onHold);

  @override
  void dispose() {
    _hold.dispose();
    super.dispose();
  }

  void _onHold(AnimationStatus status) {
    if (status != AnimationStatus.completed) return;
    // Lebih tegas dari denyut di ambang, karena ia melaporkan hal yang berbeda: yang di
    // ambang mengatakan *melepas sekarang akan mengunci*, yang ini mengatakan *sudah*.
    Tactile.reached(firm: true);
    // Dikembalikan ke nol lebih dulu, supaya baris yang ternyata bertahan (host menolak,
    // gerbang dibatalkan) tidak tertinggal dengan sapuan penuh yang mengklaim sudah selesai.
    _hold.value = 0;
    widget.onCommit();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final p = widget.progress;

    return Semantics(
      container: true,
      button: true,
      // Names the agent and the way (a tap does nothing here) for screen readers. `container` makes
      // it one node with its children excluded, which would say the same thing twice.
      label: 'Hold to close ${widget.agent}',
      child: ExcludeSemantics(
        child: GestureDetector(
          onTapDown: (_) => _hold.forward(),
          onTapUp: (_) => _hold.reverse(),
          onTapCancel: () => _hold.reverse(),
          child: Opacity(
            opacity: (p / 0.22).clamp(0.0, 1.0),
            child: Transform.translate(
              offset: Offset((1 - p) * CloseAction.parallax, 0),
              child: Transform.scale(
                scale: 0.88 + p * 0.12,
                child: Container(
                  width: SwipeToClose.actionWidth - 8,
                  margin: const EdgeInsets.fromLTRB(0, 8, 8, 8),
                  clipBehavior: Clip.antiAlias,
                  decoration: BoxDecoration(
                    color: t.error.withValues(alpha: 0.09 + p * 0.09),
                    borderRadius: context.shape.radius(ShapeRole.banner),
                  ),
                  child: Stack(
                    fit: StackFit.passthrough,
                    children: [_sweep(t), _label(t, p)],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// Sapuan yang tumbuh selama ditahan. Ini bagian yang membuat gerakannya bisa dipelajari
  /// sekali dan dipahami selamanya: ia mengatakan *berapa lama lagi*.
  ///
  /// Diskalakan, bukan dilebarkan: lebar adalah properti tata letak, dan menganimasikannya
  /// berarti me-layout ulang tiap frame.
  Widget _sweep(AppTokens t) => AnimatedBuilder(
    animation: _hold,
    builder: (context, _) => Align(
      alignment: Alignment.centerLeft,
      child: FractionallySizedBox(
        widthFactor: 1,
        child: Transform.scale(
          scaleX: _hold.value,
          alignment: Alignment.centerLeft,
          child: ColoredBox(color: t.error.withValues(alpha: 0.30)),
        ),
      ),
    ),
  );

  Widget _label(AppTokens t, double p) => Column(
    mainAxisAlignment: MainAxisAlignment.center,
    children: [
      Text(
        widget.agent,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: t.serif.copyWith(
          fontSize: 15,
          fontWeight: FontWeight.w600,
          letterSpacing: -0.2,
          color: t.error,
        ),
      ),
      // Muncul hanya setelah terkunci: sebelum ambang, satu ikon dan satu nama sudah
      // mengatakan apa yang akan terjadi; kata itu mengatakan *kapan*.
      Opacity(
        opacity: p >= 0.5 ? 1 : 0,
        child: Text(
          'HOLD TO CLOSE',
          maxLines: 1,
          style: t.mono.copyWith(
            fontSize: 8.5,
            letterSpacing: 0.12 * 8.5,
            color: t.error.withValues(alpha: 0.62),
          ),
        ),
      ),
    ],
  );
}
