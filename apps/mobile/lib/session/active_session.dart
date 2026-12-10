import 'dart:convert';

class ActiveSession {
  const ActiveSession({
    required this.examId,
    required this.title,
    required this.savedAt,
    this.token,
    this.pendingSubmit = false,
  });

  final String examId;
  final String title;
  final String savedAt;
  final String? token;
  final bool pendingSubmit;

  Map<String, dynamic> toJson() => {
    'examId': examId,
    'title': title,
    'savedAt': savedAt,
    if (token != null) 'token': token,
    'pendingSubmit': pendingSubmit,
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
        token: data['token'] as String?,
        pendingSubmit: data['pendingSubmit'] as bool? ?? false,
      );
    } on FormatException {
      return null;
    }
  }
}
