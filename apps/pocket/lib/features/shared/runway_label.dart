/// `44m`, `19h`, `29d` — how much of a credential is left, coarser as it grows (a digit nobody
/// acts on gets no weight). Only for a duration still ahead: expiry and the 30-day ceiling are
/// words (`CredentialRunway.expired`, `pastCeiling`), not "-3h".
String runwayLabel(Duration left) {
  if (left.inHours < 1) return '${left.inMinutes}m';
  // **72, not 24 or 48.** That is the TTL, so the token's whole range stays in hours and
  // `61h` can be compared against the number the operator was told. Rolling over at a day
  // would print `2d` for a credential whose limit is quoted in hours, and the reader would
  // have to convert to know whether it was fine. The ceiling is 30 days and never reaches
  // down here, so it keeps its own unit for free.
  if (left.inHours < 72) return '${left.inHours}h';
  return '${left.inDays}d';
}
