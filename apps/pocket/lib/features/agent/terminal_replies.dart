/// The emulator's answers to a program's questions: cursor position (`ESC[6n` → `ESC[r;cR`),
/// device attributes, status. The phone never sends them (#345): the Mac's own pane answers
/// already, and each one through the gated input path asked for a fingerprint nobody caused.
final _reply = RegExp(r'^(?:\x1b\[\d+;\d+R|\x1b\[[?>][\d;]*c|\x1b\[0n)+$');

bool isTerminalReply(String data) => _reply.hasMatch(data);
