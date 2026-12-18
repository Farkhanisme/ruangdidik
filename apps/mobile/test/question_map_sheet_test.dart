import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:simos_mobile/exams/question_map.dart';
import 'package:simos_mobile/theme/app_theme.dart';
import 'package:simos_mobile/widgets/question_map_sheet.dart';

void main() {
  Future<void> openSheet(
    WidgetTester tester, {
    required List<QuestionMapStatus> statuses,
    required ValueChanged<int> onSelected,
    ThemeData? theme,
  }) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        theme: theme ?? AppTheme.light,
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: FilledButton(
                onPressed: () => showModalBottomSheet<void>(
                  context: context,
                  isScrollControlled: true,
                  showDragHandle: true,
                  builder: (sheetContext) => SafeArea(
                    top: false,
                    child: ConstrainedBox(
                      constraints: BoxConstraints(
                        maxHeight:
                            MediaQuery.sizeOf(sheetContext).height * 0.82,
                      ),
                      child: QuestionMapSheet(
                        statuses: statuses,
                        currentIndex: 1,
                        onSelected: onSelected,
                      ),
                    ),
                  ),
                ),
                child: const Text('Buka peta'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Buka peta'));
    await tester.pumpAndSettle();
  }

  testWidgets('peta soal meringkas, memfilter, dan membuka nomor', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    var selected = -1;
    await openSheet(
      tester,
      statuses: buildQuestionMapStatuses(
        ['q0', 'q1', 'q2', 'q3'],
        optionOf: (id) => id == 'q1' || id == 'q2' ? 'a' : null,
        flaggedOf: (id) => id == 'q2' || id == 'q3',
      ),
      onSelected: (index) => selected = index,
    );

    expect(find.text('Peta soal'), findsOneWidget);
    expect(find.text('2/4 terjawab'), findsOneWidget);
    expect(find.text('Semua 4'), findsOneWidget);
    expect(find.text('Belum 2'), findsOneWidget);
    expect(find.text('Ragu 2'), findsOneWidget);
    expect(find.text('Terjawab 2'), findsOneWidget);
    expect(
      tester.getSemantics(find.byKey(const ValueKey('question-tile-2'))).label,
      contains('Soal 3, terjawab, ragu-ragu'),
    );

    await tester.tap(find.byKey(const ValueKey('question-filter-flagged')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('question-tile-2')), findsOneWidget);
    expect(find.byKey(const ValueKey('question-tile-3')), findsOneWidget);
    expect(find.byKey(const ValueKey('question-tile-0')), findsNothing);
    expect(find.byKey(const ValueKey('question-tile-1')), findsNothing);

    await tester.tap(find.byKey(const ValueKey('question-tile-2')));
    await tester.pumpAndSettle();
    expect(selected, 2);
    expect(find.text('Peta soal'), findsNothing);
    semantics.dispose();
  });

  for (final theme in [AppTheme.light, AppTheme.dark]) {
    testWidgets(
      'peta ${theme.brightness.name} tahan daftar panjang dan filter kosong',
      (tester) async {
        await openSheet(
          tester,
          theme: theme,
          statuses: [
            for (var i = 0; i < 80; i++)
              QuestionMapStatus(index: i, answered: true, flagged: i % 9 == 0),
          ],
          onSelected: (_) {},
        );

        expect(tester.takeException(), isNull);
        await tester.drag(
          find.byType(SingleChildScrollView).last,
          const Offset(0, -400),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);

        await tester.tap(
          find.byKey(const ValueKey('question-filter-unanswered')),
        );
        await tester.pumpAndSettle();
        expect(find.text('Semua soal sudah dijawab.'), findsOneWidget);

        await tester.tap(find.text('Tampilkan semua'));
        await tester.pumpAndSettle();
        expect(find.byKey(const ValueKey('question-tile-0')), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );
  }
}
