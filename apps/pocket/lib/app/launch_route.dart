/// Where the app lands once the splash lets go.
enum LaunchRoute {
  /// Three explanatory panes, then the pairing form. First run only.
  intro,

  /// The pairing form on its own.
  pairing,

  /// The project index — every subsequent launch, and the one that matters
  /// (`PocketApp`: Pocket is opened to find out whether an agent needs an answer).
  projects,
}

/// The whole launch decision, as a function of two facts.
/// **[paired] wins over [introSeen], always:** a phone holding a credential belongs to an operator
/// who has used the app, even if the stored bit is absent.
LaunchRoute launchRoute({required bool paired, required bool introSeen}) {
  if (paired) return LaunchRoute.projects;
  return introSeen ? LaunchRoute.pairing : LaunchRoute.intro;
}

/// What the splash says while it holds: three locally true values, none a percentage.
/// `dialing` is the word the rest of the product uses for the same act.
String launchLine(int machines) {
  if (machines == 0) return 'no machine paired';
  return '$machines ${machines == 1 ? 'machine' : 'machines'} · dialing';
}
