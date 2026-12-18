import 'dart:async';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../api/api_client.dart';
import '../api/participant_models.dart';
import '../exams/clock.dart';
import '../exams/package_model.dart';
import '../exams/shuffle.dart';
import '../storage/exam_store.dart';
import '../session/active_session.dart';
import '../session/session_store.dart';
import '../storage/local_db.dart';
import '../storage/media_cache.dart';
import '../exams/submission.dart';
import '../exams/uuid.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';

class ExamSessionScreen extends StatefulWidget {
  const ExamSessionScreen({
    super.key,
    required this.exam,
    required this.session,
    required this.clockOffset,
    required this.store,
    required this.mediaCache,
    required this.mediaBaseUrl,
    required this.api,
    required this.sessionStore,
  });

  final ParticipantExam exam;
  final SessionStart session;
  final Duration clockOffset;
  final ExamStore store;
  final MediaCache mediaCache;
  final String mediaBaseUrl;
  final ApiClient api;
  final SessionStore sessionStore;

  @override
  State<ExamSessionScreen> createState() => _ExamSessionScreenState();
}

class _ExamSessionScreenState extends State<ExamSessionScreen>
    with WidgetsBindingObserver {
  late final Timer _ticker;
  Timer? _syncTimer;
  bool _syncing = false;
  late final DateTime _deadline;
  Duration _remaining = Duration.zero;
  bool _submitting = false;
  bool _autoSubmitted = false;

  ExamPackage? _package;
  List<PackageQuestion> _questions = const [];
  Map<String, LocalAnswer> _local = const {};
  int _pending = 0;
  final Stopwatch _monotonic = Stopwatch();
  late DateTime _baselineServer;
  DateTime _lastTamperAt = DateTime.fromMillisecondsSinceEpoch(0);
  static const _integrityChannel = MethodChannel('simos/integrity');
  String? _error;
  int _index = 0;

  @override
  void initState() {
    super.initState();
    _deadline = DateTime.parse(widget.session.serverDeadlineAt);
    WidgetsBinding.instance.addObserver(this);
    _monotonic.start();
    _baselineServer = serverNowAt(DateTime.now(), widget.clockOffset);
    _tick();
    _ticker = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
    _syncTimer = Timer.periodic(
      const Duration(seconds: 10),
      (_) => unawaited(_flushAnswers()),
    );
    _loadPackage();
    _integrityChannel.setMethodCallHandler((call) async {
      if (call.method == 'screenshot') {
        await _queueEvent('screenshot_attempt');
      }
      return null;
    });
    unawaited(_flushEvents());
  }

  Future<void> _loadPackage() async {
    try {
      final raw = await widget.store.readRaw(widget.exam.examId);
      final package = ExamPackage.fromRaw(raw);
      final seed = widget.session.shuffleSeed ?? '';
      var questions = package.shuffleQuestions
          ? seededShuffle(package.questions, '$seed:questions')
          : package.questions;
      if (package.shuffleOptions) {
        questions = questions
            .map(
              (question) => PackageQuestion(
                id: question.id,
                stemText: question.stemText,
                direction: question.direction,
                stimulusText: question.stimulusText,
                stimulusDirection: question.stimulusDirection,
                stemMediaUrl: question.stemMediaUrl,
                options: seededShuffle(
                  question.options,
                  '$seed:${question.id}',
                ),
              ),
            )
            .toList(growable: false);
      }
      final local = await localDb.loadAnswers(widget.exam.examId);
      final pending = await localDb.pendingCount(widget.exam.examId);
      if (!mounted) return;
      setState(() {
        _package = package;
        _questions = questions;
        _local = local;
        _pending = pending;
        _error = null;
      });
    } on Object catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  void _tick() {
    final now = serverNowAt(DateTime.now(), widget.clockOffset);
    if (mounted) setState(() => _remaining = _deadline.difference(now));

    // Deteksi jam perangkat diubah: bandingkan dengan Stopwatch monoton.
    if (_remaining.isNegative && !_autoSubmitted && !_submitting) {
      _autoSubmitted = true;
      unawaited(_submit('timeout'));
    }

    final expected = _baselineServer.add(_monotonic.elapsed);
    final skew = now.difference(expected);
    if (skew.abs() > const Duration(seconds: 60) &&
        DateTime.now().difference(_lastTamperAt) > const Duration(minutes: 1)) {
      _lastTamperAt = DateTime.now();
      unawaited(_queueEvent('clock_tamper', {'skewSeconds': skew.inSeconds}));
      _baselineServer = now;
      _monotonic.reset();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused) {
      unawaited(_flushAnswers());
      unawaited(_queueEvent('app_background'));
    } else if (state == AppLifecycleState.resumed) {
      unawaited(_queueEvent('app_foreground'));
    }
  }

  Future<void> _submit(String reason) async {
    if (_submitting) return;
    if (reason == 'manual') {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Kirim jawaban?'),
          content: const Text(
            'Jawaban yang sudah dikirim tidak bisa diubah lagi. Pastikan semua soal sudah diperiksa.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(context).pop(false),
              child: const Text('Batal'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(context).pop(true),
              child: const Text('Kirim'),
            ),
          ],
        ),
      );
      if (confirmed != true) return;
    }
    if (!mounted) return;
    setState(() => _submitting = true);
    try {
      final result = await widget.api.submitExam(
        examId: widget.exam.examId,
        sessionToken: widget.session.sessionToken,
        answers: buildAnswersPayload(_local),
        reason: reason,
      );
      await widget.sessionStore.clearActiveSession();
      await localDb.clearExam(widget.exam.examId);
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (context) => AlertDialog(
          title: Text(
            result.alreadySubmitted ? 'Sudah dikirim' : 'Jawaban terkirim',
          ),
          content: Text(
            result.alreadySubmitted
                ? 'Ujian ini sudah pernah dikirim.'
                : 'Skor ${result.score.toStringAsFixed(2)} · '
                      '${result.correctCount}/${result.totalCount} benar'
                      '${result.late ? ' (terlambat)' : ''}',
          ),
          actions: [
            FilledButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Selesai'),
            ),
          ],
        ),
      );
      if (mounted) Navigator.of(context).pop();
    } on ApiException catch (error) {
      await widget.sessionStore.saveActiveSession(
        ActiveSession(
          examId: widget.exam.examId,
          title: widget.exam.title,
          savedAt: DateTime.now().toUtc().toIso8601String(),
          token: widget.session.sessionToken,
          pendingSubmit: true,
        ).encode(),
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Belum terkirim: ${error.message}. Coba lagi nanti.'),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  /// Kirim outbox jawaban tiap 10 detik agar monitor pengawas bergerak dan
  /// jawaban tidak hilang bila perangkat rusak. Offline: biarkan di antrean.
  Future<void> _flushAnswers() async {
    if (_syncing || _submitting || _expired) return;
    final pending = await localDb.pendingAnswers(widget.exam.examId);
    if (pending.isEmpty) return;
    _syncing = true;
    try {
      await widget.api.saveAnswers(
        examId: widget.exam.examId,
        sessionToken: widget.session.sessionToken,
        answers: pending
            .map(
              (row) => <String, dynamic>{
                'questionId': row.questionId,
                'selectedOptionId': row.payload['selectedOptionId'],
                'isFlagged': row.payload['isFlagged'] == true,
                'clientRevision': row.revision,
                if (row.payload['clientUpdatedAt'] != null)
                  'clientUpdatedAt': row.payload['clientUpdatedAt'],
              },
            )
            .toList(growable: false),
      );
      await localDb.markAnswersSent(pending.map((row) => row.id).toList());
      final count = await localDb.pendingCount(widget.exam.examId);
      if (mounted) setState(() => _pending = count);
    } on ApiException {
      // Offline atau sesi belum siap: outbox tetap, coba lagi pada timer berikut.
    } finally {
      _syncing = false;
    }
  }

  Future<void> _queueEvent(String type, [Map<String, dynamic>? meta]) async {
    final uuid = uuidV4();
    final occurredAt = DateTime.now().toUtc().toIso8601String();
    await localDb.queueEvent(
      examId: widget.exam.examId,
      eventUuid: uuid,
      type: type,
      occurredAt: occurredAt,
      meta: meta,
    );
    await _flushEvents();
  }

  Future<void> _flushEvents() async {
    try {
      final pending = await localDb.pendingEvents(widget.exam.examId);
      if (pending.isEmpty) return;
      final result = await widget.api.sendEvents(
        widget.exam.examId,
        pending.map((event) => event.toJson()).toList(growable: false),
      );
      if (result.accepted + result.duplicates > 0) {
        await localDb.markEventsSent(
          pending.map((event) => event.eventUuid).toList(),
        );
      }
    } on ApiException {
      // Offline: event tetap di outbox dan dikirim saat ada jaringan.
    }
  }

  bool get _expired => _remaining.isNegative || _remaining == Duration.zero;

  String? _optionOf(String questionId) => _local[questionId]?.optionId;
  bool _flaggedOf(String questionId) => _local[questionId]?.isFlagged ?? false;

  /// Autosave: simpan lokal dulu, lalu masukkan ke outbox sinkronisasi.
  Future<void> _save(
    String questionId,
    String? optionId,
    bool isFlagged,
  ) async {
    final answer = await localDb.saveAnswer(
      examId: widget.exam.examId,
      questionId: questionId,
      optionId: optionId,
      isFlagged: isFlagged,
    );
    final pending = await localDb.pendingCount(widget.exam.examId);
    if (!mounted) return;
    setState(() {
      _local = {
        ..._local,
        questionId: LocalAnswer(
          optionId: optionId,
          isFlagged: isFlagged,
          revision: answer,
          updatedAt: DateTime.now().toUtc().toIso8601String(),
        ),
      };
      _pending = pending;
    });
  }

  @override
  void dispose() {
    _ticker.cancel();
    _syncTimer?.cancel();
    _monotonic.stop();
    WidgetsBinding.instance.removeObserver(this);
    _integrityChannel.setMethodCallHandler(null);
    super.dispose();
  }

  void _openNavigator() {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (context) => Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Nomor soal', style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: List.generate(_questions.length, (position) {
                final question = _questions[position];
                final answered = _optionOf(question.id) != null;
                final flagged = _flaggedOf(question.id);
                final current = position == _index;
                return SizedBox(
                  width: 48,
                  height: 48,
                  child: OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      padding: EdgeInsets.zero,
                      backgroundColor: current
                          ? Theme.of(context).colorScheme.primary
                          : flagged
                          ? Theme.of(context).colorScheme.tertiaryContainer
                          : answered
                          ? Theme.of(context).colorScheme.primaryContainer
                          : null,
                      foregroundColor: current
                          ? Theme.of(context).colorScheme.onPrimary
                          : null,
                    ),
                    onPressed: () {
                      setState(() => _index = position);
                      Navigator.of(context).pop();
                    },
                    child: Text('${position + 1}'),
                  ),
                );
              }),
            ),
            const SizedBox(height: 8),
            Text(
              '${_local.values.where((answer) => answer.optionId != null).length} dari '
              '${_questions.length} soal terjawab · ${_local.values.where((answer) => answer.isFlagged).length} ragu',
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final p = AppPalette.of(context);
    final total = _questions.length;
    final progress = total == 0 ? 0.0 : (_index + 1) / total;
    final progressLabel = total == 0
        ? 'Menyiapkan soal…'
        : 'Soal ${_index + 1} dari $total';
    final timerLabel = _expired ? 'Habis' : formatRemaining(_remaining);
    return Scaffold(
      backgroundColor: p.canvas,
      body: Column(
        children: [
          AppMasthead(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AppTopBar(
                  title: widget.exam.title,
                  leadingBack: () {
                    Navigator.of(context).maybePop();
                  },
                  actions: [
                    AppMastheadIconButton(
                      iconWidget: _submitting
                          ? SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: p.heroFg,
                              ),
                            )
                          : const Icon(Icons.send_rounded, size: 22),
                      tooltip: 'Kirim jawaban',
                      onPressed: _submitting || _package == null
                          ? null
                          : () => _submit('manual'),
                    ),
                    const SizedBox(width: 4),
                    const AppLogo(size: 28),
                    const SizedBox(width: 4),
                  ],
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(18, 4, 18, 18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              progressLabel,
                              style: TextStyle(
                                fontFamily: AppTheme.fontFamily,
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                height: 1.4,
                                color: p.heroFg,
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Tooltip(
                            message: _expired
                                ? 'Waktu ujian habis'
                                : 'Sisa waktu ujian',
                            child: AppStatusBadge(
                              icon: Icons.timer_outlined,
                              label: timerLabel,
                              tone: _expired
                                  ? AppStatusTone.danger
                                  : AppStatusTone.hero,
                              labelStyle: const TextStyle(
                                fontSize: 17,
                                fontWeight: FontWeight.w700,
                                letterSpacing: 0.01,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      SizedBox(
                        height: 6,
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(999),
                          child: ColoredBox(
                            color: Colors.white.withValues(alpha: 0.16),
                            child: Align(
                              alignment: Alignment.centerLeft,
                              child: FractionallySizedBox(
                                widthFactor: progress,
                                heightFactor: 1,
                                child: ColoredBox(color: p.brandSun),
                              ),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: Align(
                              alignment: Alignment.centerLeft,
                              child: Tooltip(
                                message: _pending == 0
                                    ? 'Semua jawaban tersimpan'
                                    : '$_pending jawaban menunggu sinkronisasi',
                                child: AppStatusBadge(
                                  icon: _pending == 0
                                      ? Icons.save_outlined
                                      : Icons.cloud_upload_outlined,
                                  label: _pending == 0
                                      ? 'Tersimpan di perangkat'
                                      : 'Menunggu sinkronisasi',
                                  tone: _pending == 0
                                      ? AppStatusTone.hero
                                      : AppStatusTone.warning,
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Text(
                            '${widget.exam.durationMinutes} menit',
                            style: TextStyle(
                              fontFamily: AppTheme.fontFamily,
                              fontSize: 12,
                              height: 1.4,
                              color: p.heroMuted,
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          Expanded(child: _buildBody(theme)),
        ],
      ),
      bottomNavigationBar: _package == null || _questions.isEmpty
          ? null
          : DecoratedBox(
              decoration: BoxDecoration(
                color: p.surface,
                border: Border(top: BorderSide(color: p.border)),
              ),
              child: SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                  child: Row(
                    children: [
                      OutlinedButton.icon(
                        onPressed: _index == 0
                            ? null
                            : () => setState(() => _index -= 1),
                        icon: const Icon(Icons.chevron_left),
                        label: const Text('Sebelum'),
                      ),
                      const Spacer(),
                      TextButton(
                        onPressed: _openNavigator,
                        child: Text('${_index + 1} / ${_questions.length}'),
                      ),
                      const Spacer(),
                      FilledButton.icon(
                        onPressed: _index >= _questions.length - 1
                            ? null
                            : () => setState(() => _index += 1),
                        icon: const Icon(Icons.chevron_right),
                        label: const Text('Berikut'),
                      ),
                    ],
                  ),
                ),
              ),
            ),
    );
  }

  Widget _buildBody(ThemeData theme) {
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Text(
            _error!,
            style: TextStyle(color: theme.colorScheme.error),
          ),
        ),
      );
    }
    if (_package == null || _questions.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }

    final question = _questions[_index];
    final direction = question.direction == 'rtl'
        ? TextDirection.rtl
        : TextDirection.ltr;
    final stimulusRtl = question.stimulusDirection == 'rtl';
    final isRtl = direction == TextDirection.rtl;
    final stemStyle = isRtl
        ? theme.textTheme.titleMedium?.copyWith(
            fontFamily: AppTheme.arabicFontFamily,
            fontSize: 20,
            height: 1.7,
          )
        : theme.textTheme.titleMedium;
    final optionStyle = isRtl
        ? theme.textTheme.bodyMedium?.copyWith(
            fontFamily: AppTheme.arabicFontFamily,
            height: 1.7,
          )
        : theme.textTheme.bodyMedium;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (_expired)
          Card(
            color: theme.colorScheme.errorContainer,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Text(
                'Waktu ujian berakhir. Jawaban tidak bisa diubah.',
                style: theme.textTheme.bodyMedium,
              ),
            ),
          ),
        if (question.stimulusText != null) ...[
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Text(
                question.stimulusText!,
                textDirection: question.stimulusDirection == 'rtl'
                    ? TextDirection.rtl
                    : TextDirection.ltr,
                style: stimulusRtl
                    ? theme.textTheme.bodyMedium?.copyWith(
                        fontFamily: AppTheme.arabicFontFamily,
                        fontSize: 16,
                        height: 1.7,
                      )
                    : theme.textTheme.bodyMedium,
              ),
            ),
          ),
          const SizedBox(height: 12),
        ],
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Soal ${_index + 1} dari ${_questions.length}',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
                const SizedBox(height: 8),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(
                        question.stemText,
                        textDirection: direction,
                        style: stemStyle,
                      ),
                    ),
                    IconButton(
                      tooltip: 'Tandai ragu-ragu',
                      onPressed: _expired
                          ? null
                          : () => _save(
                              question.id,
                              _optionOf(question.id),
                              !_flaggedOf(question.id),
                            ),
                      icon: Icon(
                        _flaggedOf(question.id)
                            ? Icons.bookmark
                            : Icons.bookmark_border,
                        color: _flaggedOf(question.id)
                            ? theme.colorScheme.tertiary
                            : null,
                      ),
                    ),
                  ],
                ),
                if (question.stemMediaUrl != null) ...[
                  const SizedBox(height: 12),
                  _ZoomableImage(
                    url: question.stemMediaUrl!,
                    mediaBaseUrl: widget.mediaBaseUrl,
                    cache: widget.mediaCache,
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        ...question.options.map((option) {
          final selected = _optionOf(question.id) == option.id;
          return Card(
            margin: const EdgeInsets.only(bottom: 8),
            color: selected ? theme.colorScheme.primaryContainer : null,
            child: InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: _expired
                  ? null
                  : () =>
                        _save(question.id, option.id, _flaggedOf(question.id)),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    CircleAvatar(
                      radius: 14,
                      backgroundColor: selected
                          ? theme.colorScheme.primary
                          : theme.colorScheme.surfaceContainerHighest,
                      child: Text(
                        option.label,
                        style: TextStyle(
                          fontSize: 12,
                          color: selected ? theme.colorScheme.onPrimary : null,
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            option.text,
                            textDirection: direction,
                            style: optionStyle,
                          ),
                          if (option.mediaUrl != null) ...[
                            const SizedBox(height: 8),
                            _ZoomableImage(
                              url: option.mediaUrl!,
                              mediaBaseUrl: widget.mediaBaseUrl,
                              cache: widget.mediaCache,
                            ),
                          ],
                        ],
                      ),
                    ),
                    if (selected)
                      Icon(
                        Icons.check_circle,
                        color: theme.colorScheme.primary,
                      ),
                  ],
                ),
              ),
            ),
          );
        }),
      ],
    );
  }
}

class _ZoomableImage extends StatefulWidget {
  const _ZoomableImage({
    required this.url,
    required this.mediaBaseUrl,
    required this.cache,
  });

  final String url;
  final String mediaBaseUrl;
  final MediaCache cache;

  @override
  State<_ZoomableImage> createState() => _ZoomableImageState();
}

class _ZoomableImageState extends State<_ZoomableImage> {
  late Future<File?> _file;

  @override
  void initState() {
    super.initState();
    _file = widget.cache.resolve(widget.url, widget.mediaBaseUrl);
  }

  @override
  void didUpdateWidget(covariant _ZoomableImage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.url != widget.url) {
      _file = widget.cache.resolve(widget.url, widget.mediaBaseUrl);
    }
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<File?>(
      future: _file,
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const SizedBox(
            height: 120,
            child: Center(child: CircularProgressIndicator(strokeWidth: 2)),
          );
        }
        final file = snapshot.data;
        if (file == null) {
          return const Text('Gambar belum tersedia offline');
        }
        return ClipRRect(
          borderRadius: BorderRadius.circular(8),
          child: InteractiveViewer(
            minScale: 1,
            maxScale: 4,
            child: Image.file(file, height: 180, fit: BoxFit.contain),
          ),
        );
      },
    );
  }
}
