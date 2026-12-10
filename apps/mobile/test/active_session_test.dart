import 'package:flutter_test/flutter_test.dart';
import 'package:simos_mobile/session/active_session.dart';

void main() {
  test('ActiveSession encode dan decode', () {
    const session = ActiveSession(
      examId: 'e1',
      title: 'ASAS',
      savedAt: '2026-12-10T08:00:00Z',
    );
    final decoded = ActiveSession.decode(session.encode());
    expect(decoded?.examId, 'e1');
    expect(decoded?.title, 'ASAS');
    expect(ActiveSession.decode('bukan json'), isNull);
    expect(ActiveSession.decode(null), isNull);
  });
}
