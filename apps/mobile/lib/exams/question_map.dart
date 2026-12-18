enum QuestionMapFilter { all, unanswered, flagged, answered }

class QuestionMapStatus {
  const QuestionMapStatus({
    required this.index,
    required this.answered,
    required this.flagged,
  });

  final int index;
  final bool answered;
  final bool flagged;
}

List<QuestionMapStatus> buildQuestionMapStatuses(
  List<String> questionIds, {
  required String? Function(String id) optionOf,
  required bool Function(String id) flaggedOf,
}) {
  return [
    for (var i = 0; i < questionIds.length; i++)
      QuestionMapStatus(
        index: i,
        answered: optionOf(questionIds[i]) != null,
        flagged: flaggedOf(questionIds[i]),
      ),
  ];
}

bool matchesQuestionMapFilter(
  QuestionMapStatus status,
  QuestionMapFilter filter,
) {
  return switch (filter) {
    QuestionMapFilter.all => true,
    QuestionMapFilter.unanswered => !status.answered,
    QuestionMapFilter.flagged => status.flagged,
    QuestionMapFilter.answered => status.answered,
  };
}

int countQuestionMapFilter(
  Iterable<QuestionMapStatus> statuses,
  QuestionMapFilter filter,
) =>
    statuses.where((status) => matchesQuestionMapFilter(status, filter)).length;
