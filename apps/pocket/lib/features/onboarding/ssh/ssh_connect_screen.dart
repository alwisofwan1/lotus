import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../data/pairing_outcome.dart';
import '../../../data/ssh_pairing.dart';
import '../../../data/ssh_pairing_outcome.dart';
import '../../../models/ssh_target.dart';
import '../../shared/back_glyph.dart';
import '../../shared/tactile.dart';
import 'ssh_view.dart';
import 'widgets/ssh_bodies.dart';
import 'widgets/ssh_form_body.dart';
import 'widgets/ssh_trust_sheet.dart';

sealed class _Phase {
  const _Phase();
}

class _Form extends _Phase {
  const _Form();
}

class _Connecting extends _Phase {
  const _Connecting(this.step, this.took, {this.withPassword = false});

  final SshStep step;
  final Map<SshStep, Duration> took;
  final bool withPassword;
}

class _Failed extends _Phase {
  const _Failed(this.view);

  final SshFailureView view;
}

class _Paired extends _Phase {
  const _Paired(this.hostLabel);

  final String hostLabel;
}

/// "Connect a server": log in over SSH, mint a code there, pair. One screen, four phases.
class SshConnectScreen extends StatefulWidget {
  const SshConnectScreen({required this.ssh, required this.onPaired, required this.onBack, super.key});

  final SshPairing ssh;
  final VoidCallback onPaired;
  final VoidCallback onBack;

  @override
  State<SshConnectScreen> createState() => _SshConnectScreenState();
}

class _SshConnectScreenState extends State<SshConnectScreen> {
  final _server = TextEditingController();
  final _name = TextEditingController(text: 'Lotus Pocket');
  final _password = TextEditingController();
  _Phase _phase = const _Form();
  SshTarget? _target;
  String? _keyLine;
  String? _serverError;

  /// Bumped by Cancel and Back, so a reply that lands afterwards is ignored.
  int _attempt = 0;

  @override
  void initState() {
    super.initState();
    widget.ssh.authorizedKeysLine().then((line) {
      if (mounted) setState(() => _keyLine = line);
    });
  }

  @override
  void dispose() {
    _server.dispose();
    _name.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _connect() async {
    final reading = readSshTarget(_server.text);
    if (reading is SshTargetUnreadable) {
      setState(() => _serverError = reading.reason);
      return;
    }
    final target = (reading as SshTargetReadable).target;
    await _run(target, null);
  }

  /// The password is taken out of the field before the call, so it lives only as long as the login.
  Future<void> _addKey() async {
    final target = _target;
    if (target == null || _password.text.isEmpty) return;
    final password = _password.text;
    _password.clear();
    await _run(target, password);
  }

  Future<void> _run(SshTarget target, String? password) async {
    final attempt = ++_attempt;
    final clock = Stopwatch()..start();
    final took = <SshStep, Duration>{};
    final withPassword = password != null;
    var current = withPassword ? SshStep.addingKey : SshStep.loggingIn;
    FocusScope.of(context).unfocus();
    Tactile.sent();
    setState(() {
      _target = target;
      _serverError = null;
      _phase = _Connecting(current, Map.of(took), withPassword: withPassword);
    });

    void onStep(SshStep step) {
      if (step == current) return;
      took[current] = clock.elapsed;
      clock.reset();
      current = step;
      if (mounted && attempt == _attempt) {
        setState(() => _phase = _Connecting(step, Map.of(took), withPassword: withPassword));
      }
    }

    Future<bool> trust(SshHostKey key) => showSshTrustSheet(context, target: target, key: key);
    final outcome = password == null
        ? await widget.ssh.connect(target: target, deviceName: _name.text, trustNewHost: trust, onStep: onStep)
        : await widget.ssh.addKeyAndConnect(
            target: target,
            password: password,
            deviceName: _name.text,
            trustNewHost: trust,
            onStep: onStep,
          );
    if (!mounted || attempt != _attempt) return;

    if (outcome case SshPairingFinished(pairing: PairingSucceeded(:final device))) {
      Tactile.answered();
      setState(() => _phase = _Paired(device.hostLabel));
      return;
    }
    final view = failureViewOf(outcome, target);
    setState(() => _phase = view == null ? const _Form() : _Failed(view));
  }

  Future<void> _forgetAndRetry() async {
    final target = _target;
    if (target == null) return;
    if (await widget.ssh.forgetHostKey(target)) await _connect();
  }

  void _back() {
    if (_phase is _Form || _phase is _Paired) {
      widget.onBack();
      return;
    }
    _attempt++;
    setState(() => _phase = const _Form());
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final server = _target?.toString() ?? _typedOr('your server');
    final phase = _phase;
    return PopScope(
      canPop: phase is _Form || phase is _Paired,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _back();
      },
      child: Scaffold(
        backgroundColor: t.bg,
        body: SafeArea(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 4, 8, 0),
                child: phase is _Paired
                    ? const SizedBox(height: kMinHitTarget)
                    : BackGlyph(onTap: _back, label: phase is _Form ? 'Back to pairing' : 'Back to the server form'),
              ),
              Expanded(
                child: AnimatedSwitcher(
                  duration: AppMotion.of(context, AppMotion.settle),
                  switchInCurve: AppMotion.curve,
                  child: KeyedSubtree(key: ValueKey(phase.runtimeType), child: _body(phase, server)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  String _typedOr(String fallback) {
    final reading = readSshTarget(_server.text);
    return reading is SshTargetReadable ? reading.target.toString() : fallback;
  }

  Widget _body(_Phase phase, String server) => switch (phase) {
        _Form() => SshFormBody(
            server: _server,
            name: _name,
            keyLine: _keyLine,
            serverError: _serverError,
            routeLabel: server,
            onChanged: () => setState(() => _serverError = null),
            onConnect: _connect,
          ),
        _Connecting(:final step, :final took, :final withPassword) => SshProgressBody(
            step: step,
            took: took,
            withPassword: withPassword,
            server: server,
            onCancel: _back,
          ),
        _Failed(:final view) => SshFailureBody(
            view: view,
            server: server,
            onTryAgain: _connect,
            onForgetKey: _forgetAndRetry,
            onCancel: _back,
            password: _password,
            user: _target?.user ?? '',
            onAddKey: _addKey,
          ),
        _Paired(:final hostLabel) => SshPairedBody(
            server: server,
            hostLabel: hostLabel,
            onOpen: widget.onPaired,
          ),
      };
}
