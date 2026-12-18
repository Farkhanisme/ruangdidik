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

  testWidgets('AppToast menampilkan toast melayang tanpa menumpuk', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light,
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
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byType(AppToastView), findsOneWidget);
    expect(find.text('Password diperbarui'), findsOneWidget);

    await tester.tap(find.text('Dua'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.byType(AppToastView), findsOneWidget);
    expect(find.text('Koneksi terputus'), findsOneWidget);
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(const SizedBox());
    await tester.pumpAndSettle();
  });
}
