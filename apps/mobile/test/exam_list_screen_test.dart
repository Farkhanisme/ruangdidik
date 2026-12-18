import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:simos_mobile/api/api_client.dart';
import 'package:simos_mobile/screens/exam_list_screen.dart';
import 'package:simos_mobile/session/session_store.dart';
import 'package:simos_mobile/storage/exam_store.dart';
import 'package:simos_mobile/storage/media_cache.dart';
import 'package:simos_mobile/theme/app_theme.dart';

class _ReadyExamStore extends ExamStore {
  @override
  Future<bool> isReady(String examId) async => true;
}

Map<String, dynamic> _examJson({
  required DateTime start,
  required DateTime end,
}) {
  return {
    'examId': 'e1',
    'title': 'ASAS Ganjil',
    'subjectCode': 'MTK',
    'subjectName': 'Matematika',
    'durationMinutes': 90,
    'scheduledStartAt': start.toIso8601String(),
    'scheduledEndAt': end.toIso8601String(),
    'participantStatus': 'invited',
    'serverDeadlineAt': null,
    'packageVersion': 1,
    'checksum': 'abc',
  };
}

ApiClient _apiFor(DateTime serverNow, DateTime start, DateTime end) {
  return ApiClient(
    baseUrl: 'https://sekolah.test',
    client: MockClient((request) async {
      if (request.url.path.endsWith('/exams')) {
        return http.Response(
          jsonEncode({
            'data': [_examJson(start: start, end: end)],
            'meta': {'serverNow': serverNow.toIso8601String()},
          }),
          200,
        );
      }
      return http.Response('{}', 404);
    }),
  );
}

Future<void> _pumpExamList(WidgetTester tester, ApiClient api) async {
  await tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light,
      home: ExamListScreen(
        api: api,
        store: _ReadyExamStore(),
        mediaCache: MediaCache(),
        sessionStore: SessionStore(),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('daftar ujian menampilkan error saat respons bukan JSON', (
    tester,
  ) async {
    final api = ApiClient(
      baseUrl: 'https://sekolah.test',
      client: MockClient(
        (_) async => http.Response('<html>bukan json</html>', 200),
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: ExamListScreen(
          api: api,
          store: ExamStore(),
          mediaCache: MediaCache(),
          sessionStore: SessionStore(),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(find.text('Gagal memuat daftar ujian. Coba lagi.'), findsOneWidget);
  });

  testWidgets(
    'tombol mulai nonaktif dan berlabel Belum dimulai sebelum jadwal',
    (tester) async {
      final now = DateTime.now().toUtc();
      final start = now.add(const Duration(hours: 1));
      await _pumpExamList(
        tester,
        _apiFor(now, start, start.add(const Duration(hours: 2))),
      );

      expect(find.text('Belum dimulai'), findsOneWidget);
      final button = tester.widget<FilledButton>(
        find.widgetWithText(FilledButton, 'Belum dimulai'),
      );
      expect(button.onPressed, isNull);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('tombol mulai memakai jam server, bukan jam perangkat', (
    tester,
  ) async {
    final deviceNow = DateTime.now().toUtc();
    final serverNow = deviceNow.add(const Duration(days: 30));
    final start = serverNow.subtract(const Duration(minutes: 1));
    await _pumpExamList(
      tester,
      _apiFor(serverNow, start, start.add(const Duration(hours: 2))),
    );

    expect(find.text('Belum dimulai'), findsNothing);
    final button = tester.widget<FilledButton>(
      find.widgetWithText(FilledButton, 'Mulai'),
    );
    expect(button.onPressed, isNotNull);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });
}
