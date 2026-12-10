import 'dart:convert';

class ActiveSession {
  const ActiveSession({
    required this.examId,
    required this.title,
    required this.savedAt,
  });

  final String examId;
  final String title;
  final String savedAt;

  Map<String, dynamic> toJson() => {
    'examId': examId,
    'title': title,
    'savedAt': savedAt,
  };

  String encode() => jsonEncode(toJson());

  static ActiveSession? decode(String? raw) {
    if (raw == null) return null;
    try {
      final data = jsonDecode(raw) as Map<String, dynamic>;
      return ActiveSession(
        examId: data['examId'] as String,
        title: data['title'] as String? ?? 'Ujian',
        savedAt: data['savedAt'] as String? ?? '',
      );
    } on FormatException {
      return null;
    }
  }
}
