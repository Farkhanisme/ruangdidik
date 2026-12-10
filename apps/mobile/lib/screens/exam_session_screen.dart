import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import '../api/participant_models.dart';
import '../exams/clock.dart';

class ExamSessionScreen extends StatefulWidget {
  const ExamSessionScreen({
    super.key,
    required this.exam,
    required this.session,
    required this.clockOffset,
  });

  final ParticipantExam exam;
  final SessionStart session;
  final Duration clockOffset;

  @override
  State<ExamSessionScreen> createState() => _ExamSessionScreenState();
}

class _ExamSessionScreenState extends State<ExamSessionScreen> {
  late final Timer _ticker;
  late final DateTime _deadline;
  late Duration _remaining;

  @override
  void initState() {
    super.initState();
    _deadline = DateTime.parse(widget.session.serverDeadlineAt);
    _tick();
    _ticker = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
  }

  void _tick() {
    final now = serverNowAt(DateTime.now(), widget.clockOffset);
    if (mounted) setState(() => _remaining = _deadline.difference(now));
  }

  @override
  void dispose() {
    _ticker.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final expired = _remaining.isNegative || _remaining == Duration.zero;
    return Scaffold(
      appBar: AppBar(title: Text(widget.exam.title)),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Card(
              color: expired ? theme.colorScheme.errorContainer : null,
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  children: [
                    Text(
                      'Sisa waktu (jam server)',
                      style: theme.textTheme.bodySmall,
                    ),
                    const SizedBox(height: 4),
                    Text(
                      expired ? 'Waktu habis' : formatRemaining(_remaining),
                      style: theme.textTheme.displaySmall?.copyWith(
                        fontWeight: FontWeight.bold,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Batas: ${_localTime(_deadline.toLocal())}',
                      style: theme.textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 16),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Text(
                  expired
                      ? 'Waktu ujian berakhir. Jawaban yang sudah tersimpan akan dikirim (T5.6).'
                      : 'Sesi dimulai. Layar soal satu-per-satu, autosave, dan kirim jawaban akan '
                            'dibangun pada T5.4–T5.7.',
                  style: theme.textTheme.bodyMedium,
                ),
              ),
            ),
            const Spacer(),
            OutlinedButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Kembali ke daftar'),
            ),
          ],
        ),
      ),
    );
  }

  String _localTime(DateTime value) {
    String two(int number) => number.toString().padLeft(2, '0');
    return '${two(value.day)}/${two(value.month)}/${value.year} '
        '${two(value.hour)}:${two(value.minute)}';
  }
}

/// Utilitas kecil untuk membaca jumlah soal dari paket mentah yang tersimpan.
int questionCountFromRaw(String raw) {
  final data = jsonDecode(raw) as Map<String, dynamic>;
  final questions = data['questions'] as List<dynamic>? ?? const [];
  return questions.length;
}
