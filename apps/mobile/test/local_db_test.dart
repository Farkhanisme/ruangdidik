import 'package:flutter_test/flutter_test.dart';
import 'package:simos_mobile/storage/local_db.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();

  late LocalDb db;

  setUp(() {
    db = LocalDb(
      factory: databaseFactoryFfi,
      pathOverride: inMemoryDatabasePath,
    );
  });

  tearDown(() async {
    await db.close();
  });

  test(
    'menyimpan jawaban, menaikkan revisi, dan menjaga satu baris outbox',
    () async {
      await db.saveAnswer(
        examId: 'e1',
        questionId: 'q1',
        optionId: 'a',
        isFlagged: false,
      );
      await db.saveAnswer(
        examId: 'e1',
        questionId: 'q1',
        optionId: 'b',
        isFlagged: true,
      );

      final answers = await db.loadAnswers('e1');
      expect(answers['q1']?.optionId, 'b');
      expect(answers['q1']?.isFlagged, isTrue);
      expect(answers['q1']?.revision, 2);
      expect(await db.pendingCount('e1'), 1);
    },
  );

  test('jawaban terpisah per ujian', () async {
    await db.saveAnswer(
      examId: 'e1',
      questionId: 'q1',
      optionId: 'a',
      isFlagged: false,
    );
    await db.saveAnswer(
      examId: 'e2',
      questionId: 'q1',
      optionId: null,
      isFlagged: true,
    );

    expect((await db.loadAnswers('e1'))['q1']?.optionId, 'a');
    expect((await db.loadAnswers('e2'))['q1']?.optionId, isNull);
    expect(await db.pendingCount('e2'), 1);
  });
}
