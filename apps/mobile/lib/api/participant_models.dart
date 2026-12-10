class ParticipantExam {
  const ParticipantExam({
    required this.examId,
    required this.title,
    required this.subjectCode,
    required this.subjectName,
    required this.durationMinutes,
    required this.scheduledStartAt,
    required this.scheduledEndAt,
    required this.participantStatus,
    required this.serverDeadlineAt,
    required this.packageVersion,
    required this.checksum,
  });

  final String examId;
  final String title;
  final String subjectCode;
  final String subjectName;
  final int durationMinutes;
  final String scheduledStartAt;
  final String scheduledEndAt;
  final String participantStatus;
  final String? serverDeadlineAt;
  final int? packageVersion;
  final String? checksum;

  bool get canDownload => checksum != null && packageVersion != null;

  factory ParticipantExam.fromJson(Map<String, dynamic> json) {
    return ParticipantExam(
      examId: json['examId'] as String,
      title: json['title'] as String,
      subjectCode: json['subjectCode'] as String,
      subjectName: json['subjectName'] as String,
      durationMinutes: json['durationMinutes'] as int,
      scheduledStartAt: json['scheduledStartAt'] as String,
      scheduledEndAt: json['scheduledEndAt'] as String,
      participantStatus: json['participantStatus'] as String,
      serverDeadlineAt: json['serverDeadlineAt'] as String?,
      packageVersion: json['packageVersion'] as int?,
      checksum: json['checksum'] as String?,
    );
  }
}

class DownloadedPackage {
  const DownloadedPackage({
    required this.raw,
    required this.contentChecksum,
    required this.packageChecksum,
    required this.signature,
    required this.version,
  });

  final String raw;
  final String contentChecksum;
  final String packageChecksum;
  final String? signature;
  final int version;
}

class SessionStart {
  const SessionStart({
    required this.sessionToken,
    required this.serverNow,
    required this.serverDeadlineAt,
    required this.scheduledEndAt,
    required this.shuffleSeed,
  });

  final String sessionToken;
  final String serverNow;
  final String serverDeadlineAt;
  final String scheduledEndAt;
  final String? shuffleSeed;
}

class SubmitResult {
  const SubmitResult({
    required this.score,
    required this.correctCount,
    required this.totalCount,
    required this.late,
    required this.alreadySubmitted,
    required this.released,
  });

  final double score;
  final int correctCount;
  final int totalCount;
  final bool late;
  final bool alreadySubmitted;
  final bool released;
}
