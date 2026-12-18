import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api/api_client.dart';
import '../api/participant_models.dart';
import '../exams/clock.dart';
import '../session/active_session.dart';
import '../session/session_store.dart';
import '../storage/exam_store.dart';
import '../storage/media_cache.dart';
import '../theme/app_theme.dart';
import '../widgets/app_toast.dart';
import '../widgets/app_ui.dart';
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
  Duration _clockOffset = Duration.zero;
  Timer? _startTimer;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _startTimer?.cancel();
    super.dispose();
  }

  DateTime _serverNow() => serverNowAt(DateTime.now(), _clockOffset);

  bool _notStarted(ParticipantExam exam) =>
      _serverNow().isBefore(DateTime.parse(exam.scheduledStartAt).toUtc());

  void _scheduleNextStart() {
    _startTimer?.cancel();
    final exams = _exams;
    if (exams == null) return;
    final now = _serverNow();
    DateTime? next;
    for (final exam in exams) {
      final start = DateTime.parse(exam.scheduledStartAt).toUtc();
      if (start.isAfter(now) && (next == null || start.isBefore(next))) {
        next = start;
      }
    }
    if (next == null) return;
    _startTimer = Timer(
      next.difference(now) + const Duration(milliseconds: 100),
      () {
        if (!mounted) return;
        setState(() {});
        _scheduleNextStart();
      },
    );
  }

  Future<void> _load() async {
    try {
      final page = await widget.api.participantExams();
      final exams = page.exams;
      final ready = <String>{};
      for (final exam in exams) {
        if (await widget.store.isReady(exam.examId)) ready.add(exam.examId);
      }
      if (!mounted) return;
      setState(() {
        _clockOffset = page.clockOffset;
        _exams = exams;
        _ready
          ..clear()
          ..addAll(ready);
        _error = null;
      });
      _scheduleNextStart();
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
      AppToast.show(
        context,
        failed == 0
            ? '${exam.title} siap offline (versi ${package.version})'
            : '${exam.title} tersimpan, tetapi $failed gambar gagal diunduh. '
                  'Buka lagi saat jaringan stabil.',
        tone: failed == 0 ? AppToastTone.success : AppToastTone.warning,
      );
    } on ApiException catch (error) {
      if (mounted) {
        AppToast.show(context, error.toString(), tone: AppToastTone.danger);
      }
    } on PackageIntegrityException catch (error) {
      if (mounted) {
        AppToast.show(context, error.toString(), tone: AppToastTone.danger);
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
        AppToast.show(context, error.toString(), tone: AppToastTone.danger);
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
    final p = AppPalette.of(context);
    return Scaffold(
      backgroundColor: p.canvas,
      body: Column(
        children: [
          AppMasthead(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AppTopBar(
                  title: 'Ujian saya',
                  leadingBack: () {
                    Navigator.of(context).maybePop();
                  },
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(18, 2, 18, 20),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Paket ujian',
                              style: TextStyle(
                                fontFamily: AppTheme.fontFamily,
                                fontSize: 12,
                                fontWeight: FontWeight.w500,
                                height: 1.3,
                                color: p.heroMuted,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              'Pastikan siap offline sebelum mulai.',
                              style: TextStyle(
                                fontFamily: AppTheme.fontFamily,
                                fontSize: 16,
                                fontWeight: FontWeight.w600,
                                letterSpacing: -0.16,
                                height: 1.35,
                                color: p.heroFg,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 12),
                      const AppLogo(size: 46, rotation: 0.052),
                    ],
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: _load,
              child: _buildBody(Theme.of(context), p),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildBody(ThemeData theme, AppPalette p) {
    if (_exams == null) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        children: [
          if (_error != null)
            AppErrorState(message: _error!, onRetry: _load)
          else
            const AppLoadingState(label: 'Memuat daftar ujian…'),
        ],
      );
    }
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(16),
      children: [
        if (_error != null) ...[
          AppAlert(
            tone: AppStatusTone.danger,
            icon: Icons.error_outline_rounded,
            message: _error!,
          ),
          const SizedBox(height: 12),
        ],
        if (_exams!.isEmpty)
          AppEmptyState(onRetry: _load)
        else
          for (var i = 0; i < _exams!.length; i++) ...[
            _buildExamCard(theme, p, _exams![i]),
            if (i != _exams!.length - 1) const SizedBox(height: 12),
          ],
      ],
    );
  }

  Widget _buildExamCard(ThemeData theme, AppPalette p, ParticipantExam exam) {
    final ready = _ready.contains(exam.examId);
    final downloading = _downloading.contains(exam.examId);
    final starting = _starting.contains(exam.examId);
    final notStarted = _notStarted(exam);
    final canDownload = exam.canDownload && !downloading;

    Widget metaRow(IconData icon, String label) {
      return Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Icon(icon, size: 14, color: p.muted),
          ),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              label,
              style: theme.textTheme.bodySmall?.copyWith(
                fontSize: 12,
                height: 1.5,
                color: p.textSecondary,
              ),
            ),
          ),
        ],
      );
    }

    final startButton = FilledButton.icon(
      onPressed: ready && !starting && !notStarted ? () => _start(exam) : null,
      icon: Icon(
        notStarted ? Icons.schedule_rounded : Icons.play_arrow_rounded,
        size: 18,
      ),
      label: Text(
        notStarted
            ? 'Belum dimulai'
            : starting
            ? 'Memulai…'
            : 'Mulai',
      ),
    );
    final downloadButton = FilledButton.icon(
      onPressed: canDownload ? () => _download(exam) : null,
      icon: Icon(
        downloading ? Icons.downloading_rounded : Icons.download_rounded,
        size: 18,
      ),
      label: Text(downloading ? 'Mengunduh…' : 'Unduh paket'),
    );
    final redownloadButton = OutlinedButton.icon(
      onPressed: canDownload ? () => _download(exam) : null,
      icon: Icon(
        downloading ? Icons.downloading_rounded : Icons.download_rounded,
        size: 18,
      ),
      label: Text(downloading ? 'Mengunduh…' : 'Unduh ulang'),
    );
    final disabledStartButton = OutlinedButton.icon(
      onPressed: null,
      icon: Icon(
        notStarted ? Icons.schedule_rounded : Icons.play_arrow_rounded,
        size: 18,
      ),
      label: Text(notStarted ? 'Belum dimulai' : 'Mulai'),
    );

    return AppSectionCard(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Text(
                  exam.title,
                  style: theme.textTheme.titleMedium?.copyWith(fontSize: 16),
                ),
              ),
              const SizedBox(width: 8),
              AppStatusBadge(
                icon: ready
                    ? Icons.cloud_done_outlined
                    : Icons.cloud_download_outlined,
                label: ready ? 'Siap offline' : 'Belum diunduh',
                tone: ready ? AppStatusTone.success : AppStatusTone.neutral,
              ),
            ],
          ),
          const SizedBox(height: 10),
          metaRow(
            Icons.assignment_outlined,
            '${exam.subjectName} · ${exam.durationMinutes} menit',
          ),
          const SizedBox(height: 4),
          metaRow(
            Icons.calendar_today_outlined,
            _schedule(exam.scheduledStartAt),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(child: ready ? startButton : downloadButton),
              const SizedBox(width: 8),
              Expanded(child: ready ? redownloadButton : disabledStartButton),
            ],
          ),
        ],
      ),
    );
  }
}
