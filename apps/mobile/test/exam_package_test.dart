import 'package:flutter_test/flutter_test.dart';
import 'package:simos_mobile/api/participant_models.dart';
import 'package:simos_mobile/exams/verify.dart';

void main() {
  test('checksum paket cocok dan tidak cocok', () {
    const raw = '{"exam":{"id":"e1"},"questions":[]}';
    final checksum = sha256Hex(raw);
    expect(verifyPackageChecksum(raw, checksum), isTrue);
    expect(verifyPackageChecksum('$raw ', checksum), isFalse);
  });

  test('ParticipantExam membaca field penting', () {
    final exam = ParticipantExam.fromJson({
      'examId': 'e1',
      'title': 'ASAS',
      'subjectCode': 'INF',
      'subjectName': 'Informatika',
      'durationMinutes': 90,
      'scheduledStartAt': '2026-12-10T08:00:00Z',
      'scheduledEndAt': '2026-12-10T10:00:00Z',
      'participantStatus': 'invited',
      'serverDeadlineAt': null,
      'packageVersion': 1,
      'checksum': 'abc',
    });
    expect(exam.canDownload, isTrue);
    expect(exam.durationMinutes, 90);
  });
}
