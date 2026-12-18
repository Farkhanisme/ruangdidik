import 'package:flutter_test/flutter_test.dart';
import 'package:simos_mobile/exams/question_map.dart';

void main() {
  final statuses = buildQuestionMapStatuses(
    ['q0', 'q1', 'q2', 'q3'],
    optionOf: (id) => switch (id) {
      'q1' || 'q2' => 'a',
      _ => null,
    },
    flaggedOf: (id) => id == 'q2' || id == 'q3',
  );

  test('status menjawab dan ragu berdiri sendiri', () {
    expect(statuses[1].answered, isTrue);
    expect(statuses[1].flagged, isFalse);
    expect(statuses[2].answered, isTrue);
    expect(statuses[2].flagged, isTrue);
    expect(statuses[3].answered, isFalse);
    expect(statuses[3].flagged, isTrue);
  });

  test('filter dan hitungan ragu mencakup soal terjawab maupun belum', () {
    expect(countQuestionMapFilter(statuses, QuestionMapFilter.all), 4);
    expect(countQuestionMapFilter(statuses, QuestionMapFilter.answered), 2);
    expect(countQuestionMapFilter(statuses, QuestionMapFilter.unanswered), 2);
    expect(countQuestionMapFilter(statuses, QuestionMapFilter.flagged), 2);
    expect(
      statuses
          .where((s) => matchesQuestionMapFilter(s, QuestionMapFilter.flagged))
          .map((s) => s.index),
      [2, 3],
    );
  });
}
