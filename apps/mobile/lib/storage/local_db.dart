import 'dart:convert';

import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:sqflite/sqflite.dart';

class LocalEvent {
  const LocalEvent({
    required this.eventUuid,
    required this.type,
    required this.occurredAt,
    this.meta,
  });

  final String eventUuid;
  final String type;
  final String occurredAt;
  final Map<String, dynamic>? meta;

  Map<String, dynamic> toJson() => {
    'eventUuid': eventUuid,
    'type': type,
    'occurredAt': occurredAt,
    if (meta != null) 'meta': meta,
  };
}

class LocalAnswer {
  const LocalAnswer({
    required this.optionId,
    required this.isFlagged,
    required this.revision,
    required this.updatedAt,
  });

  final String? optionId;
  final bool isFlagged;
  final int revision;
  final String updatedAt;
}

/// Satu baris outbox jawaban; `id` dipakai agar ack tidak menghapus revisi baru.
class LocalPendingAnswer {
  const LocalPendingAnswer({
    required this.id,
    required this.questionId,
    required this.revision,
    required this.payload,
  });

  final int id;
  final String questionId;
  final int revision;
  final Map<String, dynamic> payload;
}

/// Jawaban lokal + outbox. Satu baris outbox per soal (status terbaru),
/// sehingga autosave berulang tidak menumpuk antrean.
class LocalDb {
  LocalDb({this.factory, this.pathOverride});

  final DatabaseFactory? factory;
  final String? pathOverride;
  Database? _database;

  Future<Database> get _db async {
    if (_database != null) return _database!;
    final factory = this.factory ?? databaseFactory;
    final path =
        pathOverride ??
        p.join((await getApplicationSupportDirectory()).path, 'simos.db');
    _database = await factory.openDatabase(
      path,
      options: OpenDatabaseOptions(
        version: 2,
        onCreate: (db, _) async {
          await db.execute('''
            create table answers (
              exam_id text not null,
              question_id text not null,
              option_id text,
              is_flagged integer not null default 0,
              revision integer not null default 1,
              updated_at text not null,
              primary key (exam_id, question_id)
            )''');
          await db.execute('''
            create table outbox (
              id integer primary key autoincrement,
              exam_id text not null,
              question_id text not null,
              payload text not null,
              created_at text not null
            )''');
          await db.execute('create index ix_outbox_exam on outbox (exam_id)');
          await db.execute('''
            create table event_outbox (
              id integer primary key autoincrement,
              exam_id text not null,
              event_uuid text not null unique,
              type text not null,
              occurred_at text not null,
              meta text,
              created_at text not null
            )''');
          await db.execute(
            'create index ix_event_outbox_exam on event_outbox (exam_id)',
          );
        },
        onUpgrade: (db, oldVersion, _) async {
          if (oldVersion < 2) {
            await db.execute('''
              create table event_outbox (
                id integer primary key autoincrement,
                exam_id text not null,
                event_uuid text not null unique,
                type text not null,
                occurred_at text not null,
                meta text,
                created_at text not null
              )''');
            await db.execute(
              'create index ix_event_outbox_exam on event_outbox (exam_id)',
            );
          }
        },
      ),
    );
    return _database!;
  }

  Future<Map<String, LocalAnswer>> loadAnswers(String examId) async {
    final db = await _db;
    final rows = await db.query(
      'answers',
      where: 'exam_id = ?',
      whereArgs: [examId],
    );
    return {
      for (final row in rows)
        row['question_id'] as String: LocalAnswer(
          optionId: row['option_id'] as String?,
          isFlagged: (row['is_flagged'] as int) == 1,
          revision: row['revision'] as int,
          updatedAt: row['updated_at'] as String,
        ),
    };
  }

  Future<int> saveAnswer({
    required String examId,
    required String questionId,
    required String? optionId,
    required bool isFlagged,
  }) async {
    final db = await _db;
    return db.transaction((txn) async {
      final existing = await txn.query(
        'answers',
        columns: ['revision'],
        where: 'exam_id = ? and question_id = ?',
        whereArgs: [examId, questionId],
      );
      final revision = existing.isEmpty
          ? 1
          : (existing.first['revision'] as int) + 1;
      final now = DateTime.now().toUtc().toIso8601String();

      await txn.insert('answers', {
        'exam_id': examId,
        'question_id': questionId,
        'option_id': optionId,
        'is_flagged': isFlagged ? 1 : 0,
        'revision': revision,
        'updated_at': now,
      }, conflictAlgorithm: ConflictAlgorithm.replace);

      await txn.delete(
        'outbox',
        where: 'exam_id = ? and question_id = ?',
        whereArgs: [examId, questionId],
      );
      await txn.insert('outbox', {
        'exam_id': examId,
        'question_id': questionId,
        'payload': jsonEncode({
          'examId': examId,
          'questionId': questionId,
          'selectedOptionId': optionId,
          'isFlagged': isFlagged,
          'clientUpdatedAt': now,
          'revision': revision,
        }),
        'created_at': now,
      });
      return revision;
    });
  }

  Future<int> pendingCount(String examId) async {
    final db = await _db;
    final result = await db.rawQuery(
      'select count(*) as total from outbox where exam_id = ?',
      [examId],
    );
    return (result.first['total'] as int?) ?? 0;
  }

  Future<List<LocalPendingAnswer>> pendingAnswers(
    String examId, {
    int limit = 50,
  }) async {
    final db = await _db;
    final rows = await db.query(
      'outbox',
      where: 'exam_id = ?',
      whereArgs: [examId],
      orderBy: 'id',
      limit: limit,
    );
    return rows
        .map((row) {
          final payload =
              jsonDecode(row['payload'] as String) as Map<String, dynamic>;
          return LocalPendingAnswer(
            id: row['id'] as int,
            questionId: row['question_id'] as String,
            revision: (payload['revision'] as num?)?.toInt() ?? 1,
            payload: payload,
          );
        })
        .toList(growable: false);
  }

  /// Hapus hanya baris yang dikirim; revisi yang lebih baru punya id lain.
  Future<void> markAnswersSent(List<int> ids) async {
    if (ids.isEmpty) return;
    final db = await _db;
    final placeholders = List.filled(ids.length, '?').join(',');
    await db.delete('outbox', where: 'id in ($placeholders)', whereArgs: ids);
  }

  Future<bool> queueEvent({
    required String examId,
    required String eventUuid,
    required String type,
    required String occurredAt,
    Map<String, dynamic>? meta,
  }) async {
    final db = await _db;
    final rowId = await db.insert('event_outbox', {
      'exam_id': examId,
      'event_uuid': eventUuid,
      'type': type,
      'occurred_at': occurredAt,
      'meta': meta == null ? null : jsonEncode(meta),
      'created_at': DateTime.now().toUtc().toIso8601String(),
    }, conflictAlgorithm: ConflictAlgorithm.ignore);
    return rowId != 0;
  }

  Future<List<LocalEvent>> pendingEvents(String examId) async {
    final db = await _db;
    final rows = await db.query(
      'event_outbox',
      where: 'exam_id = ?',
      whereArgs: [examId],
      orderBy: 'id',
      limit: 50,
    );
    return rows
        .map(
          (row) => LocalEvent(
            eventUuid: row['event_uuid'] as String,
            type: row['type'] as String,
            occurredAt: row['occurred_at'] as String,
            meta: row['meta'] == null
                ? null
                : jsonDecode(row['meta'] as String) as Map<String, dynamic>,
          ),
        )
        .toList(growable: false);
  }

  Future<void> markEventsSent(List<String> eventUuids) async {
    if (eventUuids.isEmpty) return;
    final db = await _db;
    final placeholders = List.filled(eventUuids.length, '?').join(',');
    await db.delete(
      'event_outbox',
      where: 'event_uuid in ($placeholders)',
      whereArgs: eventUuids,
    );
  }

  Future<void> clearExam(String examId) async {
    final db = await _db;
    await db.delete('answers', where: 'exam_id = ?', whereArgs: [examId]);
    await db.delete('outbox', where: 'exam_id = ?', whereArgs: [examId]);
    await db.delete('event_outbox', where: 'exam_id = ?', whereArgs: [examId]);
  }

  Future<void> close() async {
    await _database?.close();
    _database = null;
  }
}

/// Instance bersama untuk aplikasi; tes membuat instance sendiri.
final LocalDb localDb = LocalDb();
