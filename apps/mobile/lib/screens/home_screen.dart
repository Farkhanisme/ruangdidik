import 'package:material_ui/material_ui.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../session/active_session.dart';
import '../session/session_store.dart';
import '../storage/exam_store.dart';
import '../storage/local_db.dart';
import 'exam_list_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({
    super.key,
    required this.user,
    required this.api,
    required this.store,
    required this.sessionStore,
    required this.onLogout,
  });

  final SessionUser user;
  final ApiClient api;
  final ExamStore store;
  final SessionStore sessionStore;
  final VoidCallback onLogout;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  ActiveSession? _active;
  bool _submittingPending = false;

  @override
  void initState() {
    super.initState();
    _loadActive();
  }

  Future<void> _loadActive() async {
    final raw = await widget.sessionStore.readActiveSession();
    if (mounted) setState(() => _active = ActiveSession.decode(raw));
  }

  Future<void> _submitPending() async {
    final active = _active;
    if (active == null || _submittingPending) return;
    final token = active.token;
    if (token == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Buka ujian untuk melanjutkan sebelum mengirim.'),
        ),
      );
      return;
    }

    setState(() => _submittingPending = true);
    try {
      final answers = await localDb.loadAnswers(active.examId);
      final result = await widget.api.submitExam(
        examId: active.examId,
        sessionToken: token,
        answers: answers.entries
            .map(
              (entry) => {
                'questionId': entry.key,
                'selectedOptionId': entry.value.optionId,
                'isFlagged': entry.value.isFlagged,
                'clientRevision': entry.value.revision,
                'clientUpdatedAt': entry.value.updatedAt,
              },
            )
            .toList(growable: false),
      );
      await widget.sessionStore.clearActiveSession();
      await localDb.clearExam(active.examId);
      if (!mounted) return;
      setState(() => _active = null);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Jawaban terkirim. Skor ${result.score.toStringAsFixed(2)} '
            '(${result.correctCount}/${result.totalCount})',
          ),
        ),
      );
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _submittingPending = false);
    }
  }

  Future<void> _openExams() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ExamListScreen(
          api: widget.api,
          store: widget.store,
          sessionStore: widget.sessionStore,
        ),
      ),
    );
    await _loadActive();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final user = widget.user;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Ruang Didik'),
        actions: [
          IconButton(
            onPressed: widget.onLogout,
            icon: const Icon(Icons.logout),
            tooltip: 'Keluar',
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(user.fullName, style: theme.textTheme.titleLarge),
                  const SizedBox(height: 2),
                  Text(
                    user.username,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: user.roles
                        .map(
                          (role) => Chip(
                            label: Text(role),
                            visualDensity: VisualDensity.compact,
                          ),
                        )
                        .toList(),
                  ),
                ],
              ),
            ),
          ),
          if (_active != null) ...[
            const SizedBox(height: 12),
            Card(
              color: theme.colorScheme.tertiaryContainer,
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      _active!.pendingSubmit
                          ? 'Jawaban belum terkirim'
                          : 'Ujian belum selesai',
                      style: theme.textTheme.titleSmall,
                    ),
                    const SizedBox(height: 4),
                    Text(_active!.title, style: theme.textTheme.bodyMedium),
                    const SizedBox(height: 8),
                    if (_active!.pendingSubmit)
                      FilledButton.icon(
                        onPressed: _submittingPending ? null : _submitPending,
                        icon: _submittingPending
                            ? const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : const Icon(Icons.cloud_upload),
                        label: Text(
                          _submittingPending ? 'Mengirim…' : 'Kirim jawaban',
                        ),
                      )
                    else
                      FilledButton.tonalIcon(
                        onPressed: _openExams,
                        icon: const Icon(Icons.play_arrow),
                        label: const Text('Lanjutkan'),
                      ),
                  ],
                ),
              ),
            ),
          ],
          const SizedBox(height: 16),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(
                        Icons.assignment_outlined,
                        color: theme.colorScheme.primary,
                      ),
                      const SizedBox(width: 8),
                      Text('Ujian', style: theme.textTheme.titleMedium),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Lihat daftar ujian yang diikuti, unduh paketnya, dan pastikan siap offline.',
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                  const SizedBox(height: 12),
                  FilledButton.tonalIcon(
                    onPressed: _openExams,
                    icon: const Icon(Icons.list_alt),
                    label: const Text('Lihat ujian'),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
