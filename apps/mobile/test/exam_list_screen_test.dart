import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:simos_mobile/api/api_client.dart';
import 'package:simos_mobile/screens/exam_list_screen.dart';
import 'package:simos_mobile/session/session_store.dart';
import 'package:simos_mobile/storage/exam_store.dart';
import 'package:simos_mobile/storage/media_cache.dart';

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
}
