import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:simos_mobile/api/api_client.dart';
import 'package:simos_mobile/api/models.dart';
import 'package:simos_mobile/screens/change_password_screen.dart';
import 'package:simos_mobile/screens/exam_list_screen.dart';
import 'package:simos_mobile/screens/home_screen.dart';
import 'package:simos_mobile/screens/login_screen.dart';
import 'package:simos_mobile/session/session_store.dart';
import 'package:simos_mobile/storage/exam_store.dart';
import 'package:simos_mobile/storage/media_cache.dart';
import 'package:simos_mobile/theme/app_theme.dart';
import 'package:simos_mobile/widgets/app_text_field.dart';
import 'package:simos_mobile/widgets/app_ui.dart';

class _FakeSessionStore extends SessionStore {
  @override
  Future<String?> readActiveSession() async => null;
}

class _FakeExamStore extends ExamStore {
  _FakeExamStore(this.ready);

  final Set<String> ready;

  @override
  Future<bool> isReady(String examId) async => ready.contains(examId);
}

void main() {
  test('AppTheme memakai token emerald dan font lokal', () {
    expect(AppTheme.light.colorScheme.primary, const Color(0xFF047857));
    expect(AppTheme.dark.colorScheme.primary, const Color(0xFF10B981));
    expect(AppTheme.light.scaffoldBackgroundColor, const Color(0xFFF8FAFC));
    expect(AppTheme.dark.scaffoldBackgroundColor, const Color(0xFF081417));
    final body = AppTheme.light.textTheme.bodyMedium;
    expect(body?.fontFamily, AppTheme.fontFamily);
    expect(body?.fontFamilyFallback, contains(AppTheme.arabicFontFamily));
    expect(
      AppTheme.dark.extension<AppPalette>()?.hero,
      const Color(0xFF06110F),
    );
    expect(
      AppTheme.light.filledButtonTheme.style?.minimumSize?.resolve({})?.height,
      greaterThanOrEqualTo(48),
    );
  });

  testWidgets('AppStatusBadge menampilkan ikon dan label untuk semua tone', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light,
        home: Scaffold(
          body: Wrap(
            children: [
              for (final tone in AppStatusTone.values)
                AppStatusBadge(
                  icon: Icons.info_outline_rounded,
                  label: tone.name,
                  tone: tone,
                ),
            ],
          ),
        ),
      ),
    );
    for (final tone in AppStatusTone.values) {
      expect(find.text(tone.name), findsOneWidget);
    }
    expect(
      find.byIcon(Icons.info_outline_rounded),
      findsNWidgets(AppStatusTone.values.length),
    );
  });

  testWidgets('AppTextField menampilkan label di atas dan pesan validasi', (
    tester,
  ) async {
    final formKey = GlobalKey<FormState>();
    final controller = TextEditingController();
    final semantics = tester.ensureSemantics();
    addTearDown(controller.dispose);
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light,
        home: Scaffold(
          body: Form(
            key: formKey,
            child: AppTextField(
              label: 'Kode sekolah',
              controller: controller,
              validator: (value) => (value == null || value.trim().isEmpty)
                  ? 'Kode sekolah wajib diisi'
                  : null,
            ),
          ),
        ),
      ),
    );
    expect(find.text('Kode sekolah'), findsOneWidget);
    expect(
      tester.getSemantics(find.byType(TextFormField)).label,
      contains('Kode sekolah'),
    );
    expect(formKey.currentState!.validate(), isFalse);
    await tester.pump();
    expect(find.text('Kode sekolah wajib diisi'), findsOneWidget);
    semantics.dispose();
  });

  testWidgets('AppErrorState menampilkan pesan dan tombol coba lagi', (
    tester,
  ) async {
    var retried = false;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light,
        home: Scaffold(
          body: AppErrorState(
            message: 'Gagal memuat daftar ujian. Coba lagi.',
            onRetry: () => retried = true,
          ),
        ),
      ),
    );
    expect(find.text('Gagal memuat daftar ujian. Coba lagi.'), findsOneWidget);
    await tester.tap(find.text('Muat ulang'));
    expect(retried, isTrue);
  });

  group('layar utama pada ukuran ponsel', () {
    void usePhoneViewport(WidgetTester tester) {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
    }

    ApiClient failingApi() => ApiClient(
      baseUrl: 'https://sekolah.test',
      client: MockClient((_) async => http.Response('{}', 500)),
    );

    for (final theme in [AppTheme.light, AppTheme.dark]) {
      testWidgets('login, ganti password, beranda, dan daftar ujian utuh '
          '(${theme.brightness.name})', (tester) async {
        usePhoneViewport(tester);
        final api = failingApi();

        await tester.pumpWidget(
          MaterialApp(
            theme: theme,
            home: LoginScreen(api: api, onLoggedIn: (_) {}),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('Masuk ke Ruang Didik'), findsOneWidget);
        expect(tester.takeException(), isNull);

        await tester.pumpWidget(
          MaterialApp(
            theme: theme,
            home: ChangePasswordScreen(api: api, onChanged: () {}),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('Ganti password'), findsOneWidget);
        expect(tester.takeException(), isNull);

        await tester.pumpWidget(
          MaterialApp(
            theme: theme,
            home: HomeScreen(
              user: const SessionUser(
                id: 'u1',
                username: 'aisyah.safitri',
                fullName: 'Aisyah Safitri',
                mustChangePassword: false,
                roles: ['student'],
                permissions: [],
              ),
              api: api,
              store: _FakeExamStore(const {}),
              mediaCache: MediaCache(),
              sessionStore: _FakeSessionStore(),
              onLogout: () {},
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('Aisyah Safitri'), findsOneWidget);
        expect(find.text('Lihat ujian'), findsOneWidget);
        expect(find.byTooltip('Ganti password'), findsOneWidget);
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('pintasan ganti password dari beranda membuka lalu kembali', (
      tester,
    ) async {
      usePhoneViewport(tester);
      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.light,
          home: HomeScreen(
            user: const SessionUser(
              id: 'u1',
              username: 'aisyah.safitri',
              fullName: 'Aisyah Safitri',
              mustChangePassword: false,
              roles: ['student'],
              permissions: [],
            ),
            api: failingApi(),
            store: _FakeExamStore(const {}),
            mediaCache: MediaCache(),
            sessionStore: _FakeSessionStore(),
            onLogout: () {},
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Ganti password'));
      await tester.pumpAndSettle();
      expect(find.byType(ChangePasswordScreen), findsOneWidget);
      expect(find.text('Ganti password'), findsOneWidget);
      await tester.tap(find.byTooltip('Kembali'));
      await tester.pumpAndSettle();
      expect(find.byType(ChangePasswordScreen), findsNothing);
      expect(find.byType(HomeScreen), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('form login berada di bawah hero dan toggle password aktif', (
      tester,
    ) async {
      usePhoneViewport(tester);
      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.light,
          home: LoginScreen(api: failingApi(), onLoggedIn: (_) {}),
        ),
      );
      await tester.pumpAndSettle();
      final hero = tester.getRect(find.byType(AppMasthead));
      final form = tester.getRect(find.byType(AppSectionCard));
      expect(form.top, greaterThanOrEqualTo(hero.bottom + 20));
      expect(form.bottom, lessThanOrEqualTo(844));
      expect(
        tester.widget<EditableText>(find.byType(EditableText).last).obscureText,
        isTrue,
      );
      await tester.tap(find.byTooltip('Tampilkan password'));
      await tester.pump();
      expect(
        tester.widget<EditableText>(find.byType(EditableText).last).obscureText,
        isFalse,
      );
      expect(find.byTooltip('Sembunyikan password'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('daftar ujian menampilkan kartu siap dan belum diunduh', (
      tester,
    ) async {
      usePhoneViewport(tester);
      final exams = [
        {
          'examId': 'mtk',
          'title': 'Ujian Tengah Semester',
          'subjectCode': 'MTK',
          'subjectName': 'Matematika Wajib',
          'durationMinutes': 90,
          'scheduledStartAt': '2026-12-16T07:30:00+07:00',
          'scheduledEndAt': '2026-12-16T09:00:00+07:00',
          'participantStatus': 'not_started',
          'serverDeadlineAt': null,
          'packageVersion': 1,
          'checksum': 'abc',
        },
        {
          'examId': 'arab',
          'title': 'Ujian Praktik',
          'subjectCode': 'ARB',
          'subjectName': 'Bahasa Arab',
          'durationMinutes': 60,
          'scheduledStartAt': '2026-12-17T09:00:00+07:00',
          'scheduledEndAt': '2026-12-17T10:00:00+07:00',
          'participantStatus': 'not_started',
          'serverDeadlineAt': null,
          'packageVersion': 1,
          'checksum': 'def',
        },
      ];
      final api = ApiClient(
        baseUrl: 'https://sekolah.test',
        client: MockClient(
          (_) async => http.Response(
            jsonEncode({
              'data': exams,
              'meta': {'serverNow': '2026-12-18T04:00:00Z'},
            }),
            200,
            headers: {'content-type': 'application/json'},
          ),
        ),
      );
      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.light,
          home: ExamListScreen(
            api: api,
            store: _FakeExamStore({'mtk'}),
            mediaCache: MediaCache(),
            sessionStore: SessionStore(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Ujian saya'), findsOneWidget);
      expect(find.text('Siap offline'), findsOneWidget);
      expect(find.text('Belum diunduh'), findsOneWidget);
      expect(find.text('Mulai'), findsNWidgets(2));
      expect(find.text('Unduh ulang'), findsOneWidget);
      expect(find.text('Unduh paket'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });
}
