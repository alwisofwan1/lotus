import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../app/theme/theme.dart';
import '../link_target.dart';

/// What a link can do, offered when one is pressed.
///
/// Three rows at most. A browser row is omitted when it would lie (the address names the
/// agent's own machine); the sheet says where the target lives instead.
Future<void> showLinkActions(
  BuildContext context, {
  required LinkTarget target,
  void Function(String text)? onQuote,
}) {
  return showModalBottomSheet<void>(
    context: context,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(context.shape[ShapeRole.sheetSmall])),
    ),
    // The route's tokens, not the opener's, so the sheet follows a theme change.
    builder: (sheet) => _linkSheet(sheet, sheet.tokens, context, target, onQuote),
  );
}

Widget _linkSheet(BuildContext sheet, AppTokens t, BuildContext context, LinkTarget target,
        void Function(String text)? onQuote) =>
    SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 6),
            child: Text(
              target.raw,
              style: t.mono.copyWith(fontSize: 12.5, height: 1.4, color: t.text),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 14),
            child: Text(
              switch (target.kind) {
                LinkKind.web => 'terbuka di ponsel ini',
                LinkKind.machine => 'alamat di mesin agen — bukan di ponsel ini',
                LinkKind.path => 'berkas di mesin agen',
              },
              style: t.mono.copyWith(fontSize: 11, color: t.muted),
            ),
          ),
          Container(height: 1, color: t.line),
          if (target.reachableFromPhone)
            _LinkAction(
              label: 'BUKA',
              onTap: () async {
                final uri = Uri.parse(target.raw);
                final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
                if (!sheet.mounted) return;
                Navigator.of(sheet).pop();
                if (!opened) _sayNothingOpened(context);
              },
            ),
          if (onQuote != null)
            _LinkAction(
              label: 'ADD TO CHAT',
              onTap: () {
                onQuote(target.raw);
                Navigator.of(sheet).pop();
              },
            ),
          _LinkAction(
            label: 'SALIN',
            onTap: () async {
              await Clipboard.setData(ClipboardData(text: target.raw));
              if (sheet.mounted) Navigator.of(sheet).pop();
            },
          ),
        ],
      ),
    );

/// The one failure worth a word: a phone with no browser installed for the scheme, which
/// `canLaunchUrl` would also have reported — this asks forgiveness rather than
/// permission so the common path costs no extra platform call.
void _sayNothingOpened(BuildContext context) {
  final t = context.tokens;
  if (!context.mounted) return;

  ScaffoldMessenger.maybeOf(context)?.showSnackBar(
    SnackBar(
      backgroundColor: Color.alphaBlend(t.raise, t.bg),
      content: Text(
        'tidak ada aplikasi yang membuka tautan ini',
        style: t.mono.copyWith(fontSize: 12, color: t.dim),
      ),
    ),
  );
}

class _LinkAction extends StatelessWidget {
  const _LinkAction({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return InkWell(
      onTap: onTap,
      child: Container(
        height: kMinHitTarget + 6,
        alignment: Alignment.centerLeft,
        padding: const EdgeInsets.symmetric(horizontal: 20),
        child: Text(
          label,
          style: t.mono.copyWith(
            fontSize: 11.5,
            letterSpacing: 0.14 * 11.5,
            color: t.dim,
          ),
        ),
      ),
    );
  }
}
