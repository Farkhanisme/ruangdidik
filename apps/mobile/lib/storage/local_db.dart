import 'dart:convert';

import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:sqflite/sqflite.dart';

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
        version: 1,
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

  Future<void> close() async {
    await _database?.close();
    _database = null;
  }
}

/// Instance bersama untuk aplikasi; tes membuat instance sendiri.
final LocalDb localDb = LocalDb();
