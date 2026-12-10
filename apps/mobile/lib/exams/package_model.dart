import 'dart:convert';

String plainText(String html) {
  final withoutTags = html.replaceAll(RegExp(r'<[^>]+>'), ' ');
  return withoutTags
      .replaceAll('&nbsp;', ' ')
      .replaceAll('&amp;', '&')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();
}

class PackageOption {
  const PackageOption({
    required this.id,
    required this.label,
    required this.text,
    this.mediaUrl,
  });

  final String id;
  final String label;
  final String text;
  final String? mediaUrl;

  factory PackageOption.fromJson(Map<String, dynamic> json) => PackageOption(
    id: json['id'] as String,
    label: json['label'] as String,
    text: plainText(json['contentText'] as String? ?? ''),
    mediaUrl: json['contentMediaUrl'] as String?,
  );
}

class PackageQuestion {
  const PackageQuestion({
    required this.id,
    required this.stemText,
    required this.direction,
    required this.options,
    this.stimulusText,
    this.stimulusDirection,
    this.stemMediaUrl,
  });

  final String id;
  final String stemText;
  final String direction;
  final String? stimulusText;
  final String? stimulusDirection;
  final String? stemMediaUrl;
  final List<PackageOption> options;

  factory PackageQuestion.fromJson(Map<String, dynamic> json) {
    final stimulus = json['stimulus'] as Map<String, dynamic>?;
    return PackageQuestion(
      id: json['id'] as String,
      stemText: plainText(json['stemText'] as String? ?? ''),
      direction: json['direction'] as String? ?? 'ltr',
      stimulusText: stimulus == null
          ? null
          : plainText(stimulus['text'] as String? ?? ''),
      stimulusDirection: stimulus?['direction'] as String?,
      stemMediaUrl: json['stemMediaUrl'] as String?,
      options: (json['options'] as List<dynamic>? ?? const [])
          .cast<Map<String, dynamic>>()
          .map(PackageOption.fromJson)
          .toList(growable: false),
    );
  }
}

class ExamPackage {
  const ExamPackage({
    required this.title,
    required this.questions,
    required this.shuffleQuestions,
    required this.shuffleOptions,
  });

  final String title;
  final List<PackageQuestion> questions;
  final bool shuffleQuestions;
  final bool shuffleOptions;

  factory ExamPackage.fromRaw(String raw) {
    final data = jsonDecode(raw) as Map<String, dynamic>;
    final exam = data['exam'] as Map<String, dynamic>? ?? const {};
    return ExamPackage(
      title: exam['title'] as String? ?? 'Ujian',
      shuffleQuestions: exam['shuffleQuestions'] as bool? ?? false,
      shuffleOptions: exam['shuffleOptions'] as bool? ?? false,
      questions: (data['questions'] as List<dynamic>? ?? const [])
          .cast<Map<String, dynamic>>()
          .map(PackageQuestion.fromJson)
          .toList(growable: false),
    );
  }
}
