import 'package:flutter_test/flutter_test.dart';
import 'package:simos_mobile/exams/submission.dart';
import 'package:simos_mobile/storage/local_db.dart';

void main() {
  test('payload submit membawa revisi dan tanda ragu', () {
    final payload = buildAnswersPayload({
      'q1': const LocalAnswer(
        optionId: 'a',
        isFlagged: true,
        revision: 3,
        updatedAt: '2026-12-10T08:00:00Z',
      ),
      'q2': const LocalAnswer(
        optionId: null,
        isFlagged: false,
        revision: 1,
        updatedAt: '2026-12-10T08:01:00Z',
      ),
    });

    expect(payload, [
      {
        'questionId': 'q1',
        'selectedOptionId': 'a',
        'isFlagged': true,
        'clientRevision': 3,
        'clientUpdatedAt': '2026-12-10T08:00:00Z',
      },
      {
        'questionId': 'q2',
        'selectedOptionId': null,
        'isFlagged': false,
        'clientRevision': 1,
        'clientUpdatedAt': '2026-12-10T08:01:00Z',
      },
    ]);
  });
}
