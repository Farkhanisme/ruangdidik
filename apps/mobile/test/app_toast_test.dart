import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:simos_mobile/theme/app_theme.dart';
import 'package:simos_mobile/widgets/app_toast.dart';

void main() {
  for (final theme in [AppTheme.light, AppTheme.dark]) {
    testWidgets(
      'AppToastView menampilkan ikon dan pesan ${theme.brightness.name}',
      (tester) async {
        await tester.pumpWidget(
          MaterialApp(
            theme: theme,
            home: const Scaffold(
              body: AppToastView(
                message: 'Password diperbarui',
                tone: AppToastTone.success,
              ),
            ),
          ),
        );

        expect(find.text('Password diperbarui'), findsOneWidget);
        expect(find.byIcon(Icons.check_circle_rounded), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets('toast muncul di atas, bukan SnackBar bawah', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context)
              .copyWith(padding: const EdgeInsets.only(top: 24)),
          child: child!,
        ),
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: FilledButton(
                onPressed: () => AppToast.show(
                  context,
                  'Password diperbarui',
                  tone: AppToastTone.success,
                ),
                child: const Text('Tampilkan'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Tampilkan'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 220));

    final rect = tester.getRect(find.byType(AppToastView));
    expect(find.byType(SnackBar), findsNothing);
    expect(rect.top, greaterThanOrEqualTo(36));
    expect(rect.top, lessThan(120));
    expect(rect.left, greaterThanOrEqualTo(16));
    expect(rect.right, lessThanOrEqualTo(374));
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('toast baru menggantikan toast lama dan hilang otomatis', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.dark,
        home: Scaffold(
          body: Builder(
            builder: (context) => Column(
              children: [
                FilledButton(
                  onPressed: () => AppToast.show(
                    context,
                    'Password diperbarui',
                    tone: AppToastTone.success,
                  ),
                  child: const Text('Satu'),
                ),
                FilledButton(
                  onPressed: () => AppToast.show(
                    context,
                    'Koneksi terputus',
                    tone: AppToastTone.danger,
                  ),
                  child: const Text('Dua'),
                ),
              ],
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Satu'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 220));
    expect(find.text('Password diperbarui'), findsOneWidget);

    await tester.tap(find.text('Dua'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 220));
    expect(find.byType(AppToastView), findsOneWidget);
    expect(find.text('Koneksi terputus'), findsOneWidget);
    expect(find.text('Password diperbarui'), findsNothing);

    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(milliseconds: 220));
    expect(find.byType(AppToastView), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('pesan toast panjang tidak overflow di layar sempit', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light,
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: FilledButton(
                onPressed: () => AppToast.show(
                  context,
                  'Paket ujian tersimpan, tetapi beberapa gambar gagal diunduh. '
                  'Buka kembali aplikasi saat jaringan stabil agar gambar dapat dimuat.',
                  tone: AppToastTone.warning,
                ),
                child: const Text('Tampilkan'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Tampilkan'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 220));

    final rect = tester.getRect(find.byType(AppToastView));
    expect(rect.left, greaterThanOrEqualTo(16));
    expect(rect.right, lessThanOrEqualTo(304));
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(const SizedBox());
  });
}
