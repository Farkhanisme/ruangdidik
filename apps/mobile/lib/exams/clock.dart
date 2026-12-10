/// Offset jam perangkat terhadap server, dihitung dengan asumsi latensi
/// perjalanan pulang-pergi simetris.
Duration serverClockOffset({
  required DateTime serverNow,
  required DateTime sentAt,
  required DateTime receivedAt,
}) {
  final midpoint = sentAt.add(receivedAt.difference(sentAt) ~/ 2);
  return serverNow.difference(midpoint);
}

DateTime serverNowAt(DateTime deviceNow, Duration offset) =>
    deviceNow.toUtc().add(offset);

String formatRemaining(Duration remaining) {
  if (remaining.isNegative) return '00:00';
  final hours = remaining.inHours;
  final minutes = remaining.inMinutes.remainder(60).toString().padLeft(2, '0');
  final seconds = remaining.inSeconds.remainder(60).toString().padLeft(2, '0');
  return hours > 0
      ? '${hours.toString().padLeft(2, '0')}:$minutes:$seconds'
      : '$minutes:$seconds';
}
