import '../storage/local_db.dart';

/// Payload jawaban untuk endpoint submit; urutan mengikuti map (stabil).
List<Map<String, dynamic>> buildAnswersPayload(
  Map<String, LocalAnswer> answers,
) {
  return answers.entries
      .map(
        (entry) => {
          'questionId': entry.key,
          'selectedOptionId': entry.value.optionId,
          'isFlagged': entry.value.isFlagged,
          'clientRevision': entry.value.revision,
          'clientUpdatedAt': entry.value.updatedAt,
        },
      )
      .toList(growable: false);
}
