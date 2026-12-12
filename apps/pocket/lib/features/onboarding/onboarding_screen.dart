import 'package:flutter/material.dart';

import '../../app/theme/theme.dart';
import '../../data/pairing_outcome.dart';
import '../../data/pairing_repository.dart';
import '../../data/ssh_pairing.dart';
import '../../models/pairing.dart';
import '../../models/pairing_invite.dart';
import '../shared/back_glyph.dart';
import '../shared/host_label.dart';
import '../shared/name_machine.dart';
import '../shared/state_shapes.dart';
import 'pairing_diagnosis.dart';
import 'ssh/ssh_connect_screen.dart';
import 'ssh/widgets/ssh_entry_row.dart';
import 'widgets/diagnosis_block.dart';
import 'widgets/pair_button.dart';
import 'widgets/pairing_code_cells.dart';
import 'widgets/pairing_field.dart';
import 'widgets/scan_prompt.dart';
import 'widgets/scan_screen.dart';

/// The first screen: pair this phone with a machine running Lotus (ADR-5).
///
/// Scan is the fast path; typing stays as the fallback (headless host QR in a terminal,
/// camera refused, loopback-bound desktop hides its QR). A scan fills the same two fields
/// and submits them, so there is one pairing flow and one diagnosis.
class OnboardingScreen extends StatefulWidget {
  const OnboardingScreen({
    required this.pairing,
    required this.onPaired,
    this.scanner,
    this.onBack,
    this.initialAddress,
    this.ssh,
    super.key,
  });

  final PairingRepository pairing;

  /// "Connect over SSH"; null hides the way in.
  final SshPairing? ssh;

  /// Builds a live camera view, or null in a build with no camera.
  /// A bare function because `features/` may not import `core/`; null hides the button.
  final Widget Function(void Function(String payload) onPayload)? scanner;

  /// Called once a credential is stored and its host is dialling. Routing belongs to
  /// `app/`, so this screen reports the fact and decides nothing about what follows.
  final VoidCallback onPaired;

  /// Non-null when pushed to add a machine alongside paired ones (needs a way out, and the
  /// title is not *Pair this phone*). A callback rather than a bool so the two cannot disagree.
  final VoidCallback? onBack;

  /// Filled in when re-pairing a machine whose credential lapsed: only the code is new.
  final String? initialAddress;

  @override
  State<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends State<OnboardingScreen> {
  late final _address = TextEditingController(text: widget.initialAddress);
  final _code = TextEditingController();
  final _name = TextEditingController(text: 'Lotus Pocket');
  final _addressFocus = FocusNode();
  final _nameFocus = FocusNode();

  bool _busy = false;
  PairingDiagnosis? _diagnosis;

  /// First run with a camera opens on the "Pair with your Mac" orb: two ways in, nothing
  /// typed yet. Any other entry, or a choice made there, shows the form.
  late bool _form = widget.scanner == null || widget.onBack != null || widget.initialAddress != null;

  void _typeInstead() {
    setState(() => _form = true);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _addressFocus.requestFocus();
    });
  }

  /// The host refused the code on screen (401). Drives the cells' red and their one
  /// shake; a throttled or unreachable host leaves it false — that code may be good.
  bool _codeRefused = false;

  @override
  void dispose() {
    _address.dispose();
    _code.dispose();
    _name.dispose();
    _addressFocus.dispose();
    _nameFocus.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      // Cleared on submit, not on keystroke: a diagnosis that vanishes as the
      // operator edits takes the instructions away exactly while they are acting on
      // them.
      _diagnosis = null;
      _codeRefused = false;
    });

    final outcome = await widget.pairing.pair(
      address: _address.text,
      code: _code.text,
      deviceName: _name.text,
    );
    if (!mounted) return;

    setState(() {
      _busy = false;
      _diagnosis = PairingDiagnosis.of(outcome);
      _codeRefused = outcome is PairingCodeRefused;
    });
    if (outcome is PairingSucceeded) {
      await _nameMachine(outcome.device);
      if (!mounted) return;
      widget.onPaired();
    }
  }

  /// Asks what to call the machine that just paired, after `/m/pair` succeeds.
  /// Dismissing stores nothing; the pairing is already done and is never held up.
  Future<void> _nameMachine(PairedDevice device) async {
    // Counted before the sheet; the credential for this one is already stored.
    final isFirst = widget.pairing.pairedCount <= 1;

    final chosen = await showNameMachine(
      context,
      hostLabel: device.hostLabel,
      suggestion: suggestedNickname(device.hostLabel),
      isFirstMachine: isFirst,
    );
    if (!mounted) return;

    switch (chosen) {
      case MachineNamed(:final name):
        await widget.pairing.rename(device.hostId, name);
      case MachineUnnamed():
        await widget.pairing.rename(device.hostId, null);
      case null:
        break; // Swiped away. Not an answer, and not a reason to store one.
    }
  }

  void _openSsh() {
    final ssh = widget.ssh;
    if (ssh == null || _busy) return;
    final navigator = Navigator.of(context);
    navigator.push(
      MaterialPageRoute<void>(
        builder: (_) => SshConnectScreen(
          ssh: ssh,
          onBack: navigator.pop,
          onPaired: () {
            navigator.pop();
            widget.onPaired();
          },
        ),
      ),
    );
  }

  /// A typed code is complete: move focus on, never submit. Pairing on the eighth digit
  /// would register the phone under the default name before the operator reaches it.
  void _codeFilled() {
    (_address.text.trim().isEmpty ? _addressFocus : _nameFocus).requestFocus();
  }

  /// Opens the camera and pairs with what it reads.
  /// Fields are filled first and stay filled, so a failure names *this* address and a
  /// typo is fixed by editing rather than rescanning.
  Future<void> _scan() async {
    final scanner = widget.scanner;
    if (scanner == null || _busy) return;

    final payload = await Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => ScanScreen(scanner: scanner)),
    );
    // Null is the operator pressing back — not a failure, so no diagnosis for one.
    if (payload == null || !mounted) return;
    // What was scanned, and any diagnosis, needs the form to be read.
    setState(() => _form = true);

    switch (readInvite(payload)) {
      case InviteUnreadable(:final title, :final detail):
        setState(() => _diagnosis = PairingDiagnosis(title: title, detail: detail));
      case InviteReadable(:final invite):
        _address.text = invite.address;
        _code.text = invite.code;
        await _submit();
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    if (!_form) {
      return Scaffold(
        body: SafeArea(
          child: Column(
            children: [
              Expanded(
                child: OrbHero(
                  icon: Icons.qr_code_scanner,
                  title: 'Pair with your Mac',
                  body: 'On your Mac: Settings → Mobile access → Pair a phone.',
                  primary: (label: 'Scan pairing code', onTap: _scan),
                  secondary: (label: 'Type the address', onTap: _typeInstead),
                ),
              ),
              if (widget.ssh != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
                  child: SshEntryRow(onTap: _openSsh),
                ),
            ],
          ),
        ),
      );
    }

    return Scaffold(
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 28, 20, 28),
          children: [
            if (widget.onBack != null) ...[
              Padding(
                // Above the title, not beside it: the title wraps on a narrow phone, and
                // a glyph centred against two lines of 23px type reads as floating.
                padding: const EdgeInsets.only(bottom: 14),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: BackGlyph(onTap: widget.onBack!, label: 'Back to diagnostics'),
                ),
              ),
            ],
            Text(
              widget.initialAddress != null
                  ? 'Pair this machine again'
                  : (widget.onBack == null ? 'Pair this phone' : 'Pair another machine'),
              style: t.ui.copyWith(
                fontSize: 23,
                fontWeight: FontWeight.w500,
                letterSpacing: -0.55,
                color: t.text,
              ),
            ),
            const SizedBox(height: 9),
            Text(
              // The exact path on the other screen: the operator holds two devices, and
              // "check your settings" sends them hunting on the one they cannot see.
              'On the machine running Lotus: Settings → Mobile access → Pair a phone. '
              'On a VPS: run deploy/pair.sh.',
              style: t.ui.copyWith(fontSize: 13, height: 1.45, color: t.muted),
            ),
            const SizedBox(height: 24),
            if (widget.scanner != null) ...[
              ScanPrompt(onScan: _scan, busy: _busy),
              const SizedBox(height: 20),
            ] else
              const SizedBox(height: 4),
            PairingField(
              label: 'Address',
              controller: _address,
              focusNode: _addressFocus,
              hint: '100.64.0.3:8787',
              mono: true,
              // Only when typing is the whole story: with a camera, a keyboard over half
              // the screen pre-empts a choice the operator has not made yet.
              autofocus: widget.scanner == null,
              keyboardType: TextInputType.url,
            ),
            const SizedBox(height: 18),
            PairingCodeCells(
              label: 'Pairing code',
              controller: _code,
              refused: _codeRefused,
              enabled: !_busy,
              onFilled: _codeFilled,
            ),
            const SizedBox(height: 18),
            PairingField(
              label: 'This phone',
              controller: _name,
              focusNode: _nameFocus,
              hint: 'Lotus Pocket',
              // The name the desktop's revoke list shows — "Revoke Lotus Pocket" is
              // useless with two phones paired, which is why the operator chooses it.
            ),
            const SizedBox(height: 24),
            PairButton(busy: _busy, onTap: _submit),
            if (_diagnosis != null) ...[
              const SizedBox(height: 22),
              DiagnosisBlock(diagnosis: _diagnosis!),
            ],
            if (widget.ssh != null) ...[
              const SizedBox(height: 32),
              SshEntryRow(onTap: _openSsh),
            ],
          ],
        ),
      ),
    );
  }
}
