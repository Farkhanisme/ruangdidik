import 'dart:convert';

import 'package:http/http.dart' as http;

import '../exams/clock.dart';
import 'models.dart';
import 'participant_models.dart';

class ApiException implements Exception {
  ApiException(this.code, this.message, this.status);

  final String code;
  final String message;
  final int status;

  @override
  String toString() => '$message ($code)';
}

/// Klien API SIMOS. Access token hanya di memori; refresh token disimpan
/// oleh pemanggil melalui Secure Storage (lihat SessionStore).
class ApiClient {
  ApiClient({http.Client? client, String? baseUrl, this.onRefreshToken})
    : _client = client ?? http.Client(),
      baseUrl = baseUrl ?? defaultBaseUrl;

  /// Dipanggil setiap refresh token berubah agar pemanggil bisa menyimpannya.
  final void Function(String? token)? onRefreshToken;

  /// Bisa dioverride saat build: `--dart-define=API_BASE_URL=...`.
  static const String defaultBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://ruangdidik.mtsmaariftieng.sch.id',
  );

  final http.Client _client;
  final String baseUrl;

  String? _accessToken;
  String? _refreshToken;

  void adoptTokens({String? accessToken, String? refreshToken}) {
    if (accessToken != null) _accessToken = accessToken;
    if (refreshToken != null) _refreshToken = refreshToken;
  }

  void forgetTokens() {
    _accessToken = null;
    _refreshToken = null;
    onRefreshToken?.call(null);
  }

  Future<SessionUser> login({
    required String school,
    required String username,
    required String password,
  }) async {
    final res = await _client.post(
      _uri('/api/v1/auth/login'),
      headers: {'content-type': 'application/json'},
      body: jsonEncode({
        'school': school,
        'username': username,
        'password': password,
      }),
    );
    final data = _decode(res);
    _accessToken = data['accessToken'] as String?;
    _refreshToken = data['refreshToken'] as String?;
    onRefreshToken?.call(_refreshToken);
    return me();
  }

  /// Dipakai saat aplikasi dibuka kembali dengan refresh token tersimpan.
  Future<SessionUser?> restore(String refreshToken) async {
    _refreshToken = refreshToken;
    try {
      return await me();
    } on ApiException {
      forgetTokens();
      return null;
    }
  }

  Future<SessionUser> me() async {
    final data = await _request('GET', '/api/v1/me');
    return SessionUser.fromJson(data);
  }

  Future<void> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    await _request(
      'POST',
      '/api/v1/auth/change-password',
      body: {'currentPassword': currentPassword, 'newPassword': newPassword},
    );
  }

  Future<void> logout() async {
    try {
      await _request('POST', '/api/v1/auth/logout');
    } on ApiException {
      // Sesi mungkin sudah berakhir; token lokal tetap dibersihkan.
    } finally {
      forgetTokens();
    }
  }

  Future<http.Response> _authorized(
    String method,
    String path,
    Map<String, dynamic>? body,
  ) async {
    var res = await _send(method, path, body);
    if (res.statusCode == 401 && _refreshToken != null) {
      final refreshed = await _refresh();
      if (refreshed) res = await _send(method, path, body);
    }
    return res;
  }

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
  }) async {
    return _decode(await _authorized(method, path, body));
  }

  Future<({List<dynamic> rows, Map<String, dynamic> meta})> _requestList(
    String path,
  ) async {
    final res = await _authorized('GET', path, null);
    final body = res.body.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode >= 400) {
      final error = body['error'] as Map<String, dynamic>? ?? const {};
      throw ApiException(
        error['code'] as String? ?? 'ERROR',
        error['message'] as String? ?? 'Permintaan gagal',
        res.statusCode,
      );
    }
    return (
      rows: body['data'] as List<dynamic>? ?? const [],
      meta: body['meta'] as Map<String, dynamic>? ?? const {},
    );
  }

  Future<({List<ParticipantExam> exams, Duration clockOffset})>
  participantExams() async {
    final sentAt = DateTime.now().toUtc();
    final page = await _requestList('/api/v1/participant/exams');
    final receivedAt = DateTime.now().toUtc();
    final serverNow = DateTime.parse(page.meta['serverNow'] as String).toUtc();
    return (
      exams: page.rows
          .cast<Map<String, dynamic>>()
          .map(ParticipantExam.fromJson)
          .toList(growable: false),
      clockOffset: serverClockOffset(
        serverNow: serverNow,
        sentAt: sentAt,
        receivedAt: receivedAt,
      ),
    );
  }

  Future<DownloadedPackage> downloadPackage(String examId) async {
    final data = await _request(
      'GET',
      '/api/v1/participant/exams/$examId/package',
    );
    final package = data['package'] as Map<String, dynamic>;
    return DownloadedPackage(
      raw: data['raw'] as String,
      contentChecksum: data['contentChecksum'] as String,
      packageChecksum: package['checksum'] as String,
      signature: package['signature'] as String?,
      version: package['version'] as int,
    );
  }

  Future<({int accepted, int duplicates})> sendEvents(
    String examId,
    List<Map<String, dynamic>> events,
  ) async {
    final data = await _request(
      'POST',
      '/api/v1/participant/exams/$examId/events',
      body: {'events': events},
    );
    return (
      accepted: data['accepted'] as int? ?? 0,
      duplicates: data['duplicates'] as int? ?? 0,
    );
  }

  /// Autosave sebagian jawaban tanpa mengumpulkan ujian.
  Future<int> saveAnswers({
    required String examId,
    required String sessionToken,
    required List<Map<String, dynamic>> answers,
  }) async {
    final data = await _request(
      'POST',
      '/api/v1/participant/exams/$examId/answers',
      body: {'sessionToken': sessionToken, 'answers': answers},
    );
    return (data['accepted'] as num?)?.toInt() ?? 0;
  }

  Future<SubmitResult> submitExam({
    required String examId,
    required String sessionToken,
    required List<Map<String, dynamic>> answers,
    String reason = 'manual',
  }) async {
    final data = await _request(
      'POST',
      '/api/v1/participant/exams/$examId/submit',
      body: {
        'sessionToken': sessionToken,
        'reason': reason,
        'answers': answers,
      },
    );
    return SubmitResult(
      score: (data['score'] as num?)?.toDouble() ?? 0,
      correctCount: data['correctCount'] as int? ?? 0,
      totalCount: data['totalCount'] as int? ?? 0,
      late: data['late'] as bool? ?? false,
      alreadySubmitted: data['alreadySubmitted'] as bool? ?? false,
      released: data['released'] as bool? ?? true,
    );
  }

  Future<SessionStart> startSession(String examId) async {
    final data = await _request(
      'POST',
      '/api/v1/participant/exams/$examId/session',
    );
    return SessionStart(
      sessionToken: data['sessionToken'] as String,
      serverNow: data['serverNow'] as String,
      serverDeadlineAt: data['serverDeadlineAt'] as String,
      scheduledEndAt: data['scheduledEndAt'] as String,
      shuffleSeed: data['shuffleSeed'] as String?,
    );
  }

  Future<bool> _refresh() async {
    final res = await _client.post(
      _uri('/api/v1/auth/refresh'),
      headers: {'content-type': 'application/json'},
      body: jsonEncode({'refreshToken': _refreshToken}),
    );
    if (res.statusCode != 200) {
      forgetTokens();
      return false;
    }
    final data = _decode(res);
    _accessToken = data['accessToken'] as String?;
    _refreshToken = data['refreshToken'] as String? ?? _refreshToken;
    onRefreshToken?.call(_refreshToken);
    return true;
  }

  Future<http.Response> _send(
    String method,
    String path,
    Map<String, dynamic>? body,
  ) {
    final headers = {
      if (body != null) 'content-type': 'application/json',
      if (_accessToken != null) 'authorization': 'Bearer $_accessToken',
    };
    final encoded = body == null ? null : jsonEncode(body);
    return switch (method) {
      'POST' => _client.post(_uri(path), headers: headers, body: encoded),
      'PATCH' => _client.patch(_uri(path), headers: headers, body: encoded),
      _ => _client.get(_uri(path), headers: headers),
    };
  }

  Uri _uri(String path) => Uri.parse('$baseUrl$path');

  Map<String, dynamic> _decode(http.Response res) {
    final body = res.body.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode >= 400) {
      final error = body['error'] as Map<String, dynamic>? ?? const {};
      throw ApiException(
        error['code'] as String? ?? 'ERROR',
        error['message'] as String? ?? 'Permintaan gagal',
        res.statusCode,
      );
    }
    return body['data'] as Map<String, dynamic>? ?? const {};
  }
}
