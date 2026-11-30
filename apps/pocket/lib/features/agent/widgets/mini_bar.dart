import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/cell.dart';
import '../../shared/field_glyphs.dart';
import '../../shared/glyphs.dart';
import '../../shared/tactile.dart';
import '../page_mode.dart';
import 'view_switch.dart';

/// The header while keys are live: `‹ · ● Atlas mac · Chat|Term · ⌨̸`, 36px.
///
/// Replaces [AgentTopBar] while the phone's keyboard is up, keeping what typing needs.
/// Controls are 44 wide but 36 tall, as the bar is.
class MiniBar extends StatelessWidget {
  const MiniBar({
    required this.cell,
    required this.hostLabel,
    required this.onBack,
    required this.onShow,
    required this.onKeysOff,
    this.onCompose,
    super.key,
  });

  final Cell cell;

  /// Already qualified, as in [AgentTopBar.hostLabel]: empty when it tells nothing.
  final String hostLabel;

  /// Leaves the page, exactly as the full header's `‹` does.
  final VoidCallback onBack;

  final ValueChanged<AgentSurface> onShow;

  /// Lowers the keyboard. Keys go off with it: a pane that keeps taking keys with no
  /// keyboard on screen is the one state this page must never be in.
  final VoidCallback onKeysOff;

  /// Back to the prompt box from raw keys; null draws no button.
  final VoidCallback? onCompose;

  static const double height = 36;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final asks = cell.needsInput;
    final working = cell.turnKnown && !cell.isIdle && !asks;

    return Container(
      height: height,
      decoration: BoxDecoration(
        color: t.termBg,
        border: Border(bottom: BorderSide(color: t.line)),
      ),
      child: Row(
        children: [
          _button(context, 
            label: 'Back',
            onTap: onBack,
            child: Chevron(color: t.text, direction: ChevronDirection.left, size: 11, stroke: 1.8),
          ),
          Container(
            width: 6,
            height: 6,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: asks ? t.waiting : (working ? t.live : t.faint),
            ),
          ),
          const SizedBox(width: 6),
          Flexible(
            child: Text(
              cell.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: t.ui.copyWith(fontSize: 14, fontWeight: FontWeight.w500, color: t.text),
            ),
          ),
          if (hostLabel.isNotEmpty) ...[
            const SizedBox(width: 6),
            Text(hostLabel, style: t.mono.copyWith(fontSize: 11, color: t.muted)),
          ],
          const Spacer(),
          ViewSwitch(shown: AgentSurface.terminal, onShow: onShow, compact: true),
          if (onCompose case final compose?)
            _button(context,
              label: 'Prompt box',
              onTap: () {
                Tactile.toggled();
                compose();
              },
              child: Text('❯', style: t.mono.copyWith(fontSize: 15, fontWeight: FontWeight.w600, color: t.dim)),
            ),
          _button(context, 
            label: 'Hide keyboard',
            onTap: () {
              Tactile.chose();
              onKeysOff();
            },
            child: KeyboardGlyph(color: t.dim, size: 17, crossed: true),
          ),
        ],
      ),
    );
  }

  Widget _button(BuildContext context, {required String label, required VoidCallback onTap, required Widget child}) =>
      Semantics(
        button: true,
        label: label,
        excludeSemantics: true,
        child: InkWell(
          onTap: onTap,
          borderRadius: context.shape.radius(ShapeRole.key),
          child: SizedBox(width: kMinHitTarget, height: height, child: Center(child: child)),
        ),
      );
}
