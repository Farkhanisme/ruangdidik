import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:simos_mobile/api/api_client.dart';

void main() {
  test('endpoint peserta memakai prefix /api', () async {
    final paths = <String>[];
    final api = ApiClient(
      baseUrl: 'https://sekolah.test',
      client: MockClient((request) async {
        final path = request.url.path;
        paths.add(path);
        final data = switch (path) {
          _ when path.endsWith('/exams') => {
            'data': [],
            'meta': {'serverNow': '2026-12-15T00:00:00.000Z'},
          },
          _ when path.endsWith('/package') => {
            'data': {
              'raw': '{}',
              'contentChecksum': 'abc',
              'package': {'checksum': 'def', 'signature': null, 'version': 1},
            },
          },
          _ when path.endsWith('/session') => {
            'data': {
              'sessionToken': 'token',
              'serverNow': '2026-12-15T00:00:00.000Z',
              'serverDeadlineAt': '2026-12-15T01:00:00.000Z',
              'scheduledEndAt': '2026-12-15T02:00:00.000Z',
            },
          },
          _ => {'data': {}},
        };
        return http.Response(jsonEncode(data), 200);
      }),
    );

    await api.participantExams();
    await api.downloadPackage('e1');
    await api.sendEvents('e1', []);
    await api.saveAnswers(examId: 'e1', sessionToken: 'token', answers: []);
    await api.submitExam(examId: 'e1', sessionToken: 'token', answers: []);
    await api.startSession('e1');

    expect(paths, [
      '/api/v1/participant/exams',
      '/api/v1/participant/exams/e1/package',
      '/api/v1/participant/exams/e1/events',
      '/api/v1/participant/exams/e1/answers',
      '/api/v1/participant/exams/e1/submit',
      '/api/v1/participant/exams/e1/session',
    ]);
  });

  test('daftar ujian mengambil offset jam dari meta.serverNow', () async {
    const serverNow = '2030-01-01T00:00:00.000Z';
    final api = ApiClient(
      baseUrl: 'https://sekolah.test',
      client: MockClient(
        (_) async => http.Response(
          jsonEncode({
            'data': [],
            'meta': {'serverNow': serverNow},
          }),
          200,
        ),
      ),
    );

    final page = await api.participantExams();
    final estimatedServerNow = DateTime.now().toUtc().add(page.clockOffset);

    expect(
      estimatedServerNow.difference(DateTime.parse(serverNow)).abs(),
      lessThan(const Duration(seconds: 2)),
    );
  });

  test('POST tanpa body tidak mengirim content-type JSON', () async {
    late http.Request captured;
    final api = ApiClient(
      baseUrl: 'https://sekolah.test',
      client: MockClient((request) async {
        captured = request;
        if (request.body.isEmpty &&
            request.headers['content-type'] == 'application/json') {
          return http.Response(
            jsonEncode({
              'error': {
                'code': 'FST_ERR_CTP_EMPTY_JSON_BODY',
                'message': 'Permintaan tidak valid',
              },
            }),
            400,
          );
        }
        return http.Response(
          jsonEncode({
            'data': {
              'sessionToken': 'token',
              'serverNow': '2026-12-15T00:00:00.000Z',
              'serverDeadlineAt': '2026-12-15T01:00:00.000Z',
              'scheduledEndAt': '2026-12-15T02:00:00.000Z',
            },
          }),
          200,
        );
      }),
    );

    final session = await api.startSession('e1');

    expect(session.sessionToken, 'token');
    expect(captured.headers['content-type'], isNot('application/json'));
  });
}
