import 'package:flutter_test/flutter_test.dart';
import 'package:simos_mobile/exams/clock.dart';

void main() {
  test('offset jepit di tengah latensi', () {
    final sent = DateTime.utc(2026, 12, 10, 8, 0, 0);
    final received = sent.add(const Duration(seconds: 2));
    final server = sent.add(
      const Duration(seconds: 62),
    ); // server +60s dari tengah
    expect(
      serverClockOffset(serverNow: server, sentAt: sent, receivedAt: received),
      const Duration(seconds: 61),
    );
  });

  test('format sisa waktu', () {
    expect(formatRemaining(const Duration(seconds: 65)), '01:05');
    expect(
      formatRemaining(const Duration(hours: 1, minutes: 2, seconds: 3)),
      '01:02:03',
    );
    expect(formatRemaining(const Duration(seconds: -1)), '00:00');
  });
}
