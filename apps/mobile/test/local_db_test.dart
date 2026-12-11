import 'dart:io';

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

  test('antrean event idempoten dan bisa ditandai terkirim', () async {
    const uuid = '11111111-1111-4111-8111-111111111111';
    final occurredAt = DateTime.now().toUtc().toIso8601String();

    expect(
      await db.queueEvent(
        examId: 'e1',
        eventUuid: uuid,
        type: 'app_background',
        occurredAt: occurredAt,
      ),
      isTrue,
    );
    expect(
      await db.queueEvent(
        examId: 'e1',
        eventUuid: uuid,
        type: 'app_background',
        occurredAt: occurredAt,
      ),
      isFalse,
    );

    final pending = await db.pendingEvents('e1');
    expect(pending, hasLength(1));
    expect(pending.single.type, 'app_background');

    await db.markEventsSent([uuid]);
    expect(await db.pendingEvents('e1'), isEmpty);
  });

  test('jawaban bertahan setelah database ditutup dan dibuka ulang', () async {
    final dir = await Directory.systemTemp.createTemp('simos-db-test');
    final path = '${dir.path}/simos.db';
    final first = LocalDb(factory: databaseFactoryFfi, pathOverride: path);
    await first.saveAnswer(
      examId: 'e1',
      questionId: 'q1',
      optionId: 'a',
      isFlagged: true,
    );
    await first.close();

    final second = LocalDb(factory: databaseFactoryFfi, pathOverride: path);
    final restored = await second.loadAnswers('e1');
    expect(restored['q1']?.optionId, 'a');
    expect(restored['q1']?.isFlagged, isTrue);
    await second.close();
    await dir.delete(recursive: true);
  });

  test(
    'outbox jawaban bisa diambil dan ack tidak menghapus revisi baru',
    () async {
      await db.saveAnswer(
        examId: 'e1',
        questionId: 'q1',
        optionId: 'a',
        isFlagged: false,
      );
      final first = (await db.pendingAnswers('e1')).single;
      expect(first.revision, 1);
      expect(first.payload['selectedOptionId'], 'a');

      await db.saveAnswer(
        examId: 'e1',
        questionId: 'q1',
        optionId: 'b',
        isFlagged: true,
      );
      await db.markAnswersSent([first.id]);

      final pending = await db.pendingAnswers('e1');
      expect(pending, hasLength(1));
      expect(pending.single.revision, 2);
      expect(pending.single.payload['selectedOptionId'], 'b');

      await db.markAnswersSent([pending.single.id]);
      expect(await db.pendingAnswers('e1'), isEmpty);
      expect(await db.pendingCount('e1'), 0);
    },
  );
}
