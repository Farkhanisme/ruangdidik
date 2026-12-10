import 'package:flutter_test/flutter_test.dart';
import 'package:simos_mobile/exams/package_model.dart';
import 'package:simos_mobile/exams/shuffle.dart';

const raw = '''
{
  "exam": {"id": "e1", "title": "ASAS", "shuffleQuestions": true, "shuffleOptions": true},
  "questions": [
    {
      "id": "q1",
      "stemText": "<p>Berapa <strong>1+1</strong>?</p>",
      "direction": "ltr",
      "groupId": null,
      "stimulus": null,
      "options": [
        {"id": "a", "label": "A", "contentText": "<p>2</p>", "contentMediaId": null, "contentMediaUrl": null},
        {"id": "b", "label": "B", "contentText": "<p>3</p>", "contentMediaId": null, "contentMediaUrl": null}
      ]
    }
  ]
}
''';

void main() {
  test('paket diparse menjadi teks polos', () {
    final package = ExamPackage.fromRaw(raw);
    expect(package.title, 'ASAS');
    expect(package.shuffleQuestions, isTrue);
    expect(package.questions.single.stemText, 'Berapa 1+1 ?');
    expect(package.questions.single.options.first.text, '2');
  });

  test('shuffle deterministik dan stabil untuk seed sama', () {
    final items = List.generate(20, (index) => index);
    final first = seededShuffle(items, 'seed-abc');
    final second = seededShuffle(items, 'seed-abc');
    final other = seededShuffle(items, 'seed-xyz');

    expect(first, second);
    expect(first.toSet(), items.toSet());
    expect(first, isNot(other));
  });
}
