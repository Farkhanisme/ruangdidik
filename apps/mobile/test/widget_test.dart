import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:simos_mobile/api/api_client.dart';
import 'package:simos_mobile/api/models.dart';
import 'package:simos_mobile/screens/login_screen.dart';

void main() {
  testWidgets('halaman login menampilkan tiga field dan tombol masuk', (
    tester,
  ) async {
    final api = ApiClient(
      client: MockClient((_) async => http.Response('{}', 500)),
      baseUrl: 'http://localhost',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: LoginScreen(api: api, onLoggedIn: (_) {}),
      ),
    );

    expect(find.text('Kode sekolah'), findsOneWidget);
    expect(find.text('Username'), findsOneWidget);
    expect(find.text('Password'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Masuk'), findsOneWidget);
  });

  testWidgets('form kosong ditolak sebelum memanggil API', (tester) async {
    var called = false;
    final api = ApiClient(
      client: MockClient((_) async {
        called = true;
        return http.Response('{}', 500);
      }),
      baseUrl: 'http://localhost',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: LoginScreen(api: api, onLoggedIn: (_) {}),
      ),
    );
    await tester.tap(find.widgetWithText(FilledButton, 'Masuk'));
    await tester.pump();

    expect(find.text('Kode sekolah wajib diisi'), findsOneWidget);
    expect(called, isFalse);
  });

  test('SessionUser membaca roles dan permissions', () {
    final user = SessionUser.fromJson({
      'id': 'u1',
      'username': 'siswa',
      'fullName': 'Siswa Uji',
      'mustChangePassword': true,
      'roles': ['student'],
      'permissions': ['exam.read'],
      'schoolId': 's1',
    });

    expect(user.mustChangePassword, isTrue);
    expect(user.roles, ['student']);
    expect(user.permissions, ['exam.read']);
  });
}
