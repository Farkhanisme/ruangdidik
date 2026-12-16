import 'package:material_ui/material_ui.dart';

import '../api/api_client.dart';
import '../api/participant_models.dart';
import '../exams/clock.dart';
import '../session/active_session.dart';
import '../session/session_store.dart';
import '../storage/exam_store.dart';
import '../storage/media_cache.dart';
import 'exam_session_screen.dart';

class ExamListScreen extends StatefulWidget {
  const ExamListScreen({
    super.key,
    required this.api,
    required this.store,
    required this.mediaCache,
    required this.sessionStore,
  });

  final ApiClient api;
  final ExamStore store;
  final MediaCache mediaCache;
  final SessionStore sessionStore;

  @override
  State<ExamListScreen> createState() => _ExamListScreenState();
}

class _ExamListScreenState extends State<ExamListScreen> {
  List<ParticipantExam>? _exams;
  final Set<String> _downloading = {};
  final Set<String> _starting = {};
  final Set<String> _ready = {};
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final exams = await widget.api.participantExams();
      final ready = <String>{};
      for (final exam in exams) {
        if (await widget.store.isReady(exam.examId)) ready.add(exam.examId);
      }
      if (!mounted) return;
      setState(() {
        _exams = exams;
        _ready
          ..clear()
          ..addAll(ready);
        _error = null;
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'Gagal memuat daftar ujian. Coba lagi.');
      }
    }
  }

  Future<void> _download(ParticipantExam exam) async {
    setState(() => _downloading.add(exam.examId));
    try {
      final package = await widget.api.downloadPackage(exam.examId);
      await widget.store.save(
        exam.examId,
        package.raw,
        package.contentChecksum,
      );
      final failed = await widget.mediaCache.prefetch(
        MediaCache.urlsFromRaw(package.raw),
        widget.api.baseUrl,
      );
      if (!mounted) return;
      setState(() => _ready.add(exam.examId));
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            failed == 0
                ? '${exam.title} siap offline (versi ${package.version})'
                : '${exam.title} tersimpan, tetapi $failed gambar gagal diunduh. '
                      'Buka lagi saat jaringan stabil.',
          ),
        ),
      );
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } on PackageIntegrityException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _downloading.remove(exam.examId));
    }
  }

  Future<void> _start(ParticipantExam exam) async {
    setState(() => _starting.add(exam.examId));
    try {
      final sentAt = DateTime.now().toUtc();
      final session = await widget.api.startSession(exam.examId);
      final receivedAt = DateTime.now().toUtc();
      await widget.sessionStore.saveActiveSession(
        ActiveSession(
          examId: exam.examId,
          title: exam.title,
          savedAt: receivedAt.toIso8601String(),
          token: session.sessionToken,
        ).encode(),
      );
      final offset = serverClockOffset(
        serverNow: DateTime.parse(session.serverNow),
        sentAt: sentAt,
        receivedAt: receivedAt,
      );
      if (!mounted) return;
      await Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => ExamSessionScreen(
            exam: exam,
            session: session,
            clockOffset: offset,
            store: widget.store,
            mediaCache: widget.mediaCache,
            mediaBaseUrl: widget.api.baseUrl,
            api: widget.api,
            sessionStore: widget.sessionStore,
          ),
        ),
      );
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _starting.remove(exam.examId));
    }
  }

  String _schedule(String iso) {
    final date = DateTime.parse(iso).toLocal();
    String two(int value) => value.toString().padLeft(2, '0');
    return '${two(date.day)}/${two(date.month)}/${date.year} ${two(date.hour)}:${two(date.minute)}';
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Ujian saya')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _exams == null
            ? ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  if (_error != null)
                    Text(
                      _error!,
                      style: TextStyle(color: theme.colorScheme.error),
                    )
                  else
                    const Center(child: CircularProgressIndicator()),
                ],
              )
            : ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  if (_error != null)
                    Text(
                      _error!,
                      style: TextStyle(color: theme.colorScheme.error),
                    ),
                  if (_exams!.isEmpty)
                    const Padding(
                      padding: EdgeInsets.only(top: 48),
                      child: Center(
                        child: Text('Belum ada ujian untuk akun ini.'),
                      ),
                    ),
                  ..._exams!.map((exam) {
                    final ready = _ready.contains(exam.examId);
                    final downloading = _downloading.contains(exam.examId);
                    return Card(
                      margin: const EdgeInsets.only(bottom: 12),
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    exam.title,
                                    style: theme.textTheme.titleMedium,
                                  ),
                                ),
                                Chip(
                                  label: Text(
                                    ready
                                        ? 'Siap offline'
                                        : exam.participantStatus,
                                  ),
                                  visualDensity: VisualDensity.compact,
                                  backgroundColor: ready
                                      ? theme.colorScheme.primaryContainer
                                      : null,
                                ),
                              ],
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '${exam.subjectCode} · ${exam.durationMinutes} menit',
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: theme.colorScheme.onSurfaceVariant,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              _schedule(exam.scheduledStartAt),
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: theme.colorScheme.onSurfaceVariant,
                              ),
                            ),
                            const SizedBox(height: 12),
                            Row(
                              children: [
                                FilledButton.tonalIcon(
                                  onPressed: downloading || !exam.canDownload
                                      ? null
                                      : () => _download(exam),
                                  icon: Icon(
                                    downloading
                                        ? Icons.downloading
                                        : ready
                                        ? Icons.check_circle_outline
                                        : Icons.download,
                                  ),
                                  label: Text(
                                    downloading
                                        ? 'Mengunduh…'
                                        : ready
                                        ? 'Unduh ulang'
                                        : 'Unduh paket',
                                  ),
                                ),
                                const SizedBox(width: 8),
                                FilledButton.icon(
                                  onPressed:
                                      !ready || _starting.contains(exam.examId)
                                      ? null
                                      : () => _start(exam),
                                  icon: const Icon(Icons.play_arrow),
                                  label: Text(
                                    _starting.contains(exam.examId)
                                        ? 'Memulai…'
                                        : 'Mulai',
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    );
                  }),
                ],
              ),
      ),
    );
  }
}
