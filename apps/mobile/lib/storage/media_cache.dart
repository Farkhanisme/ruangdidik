import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';

/// Cache gambar soal di direktori aplikasi supaya ujian tetap bergambar saat
/// offline. Kunci cache memakai URL relatif dari paket (`/media/...`).
class MediaCache {
  MediaCache({this.client, this.baseDir});

  final http.Client? client;
  final Future<Directory> Function()? baseDir;

  Future<Directory> _dir() async {
    if (baseDir != null) {
      final dir = await baseDir!();
      await dir.create(recursive: true);
      return dir;
    }
    final base = await getApplicationSupportDirectory();
    final dir = Directory('${base.path}/media');
    await dir.create(recursive: true);
    return dir;
  }

  Future<File> _file(String url) async =>
      File('${(await _dir()).path}/${sha256.convert(utf8.encode(url))}');

  Future<File?> cached(String url) async {
    final file = await _file(url);
    return await file.exists() ? file : null;
  }

  /// Kembalikan berkas lokal; unduh sekali bila belum ada. Null = gagal.
  Future<File?> resolve(String url, String baseUrl) async {
    final existing = await cached(url);
    if (existing != null) return existing;
    if (!await _download(url, baseUrl, timeout: const Duration(seconds: 5))) {
      return null;
    }
    return cached(url);
  }

  Future<bool> _download(
    String url,
    String baseUrl, {
    Duration timeout = const Duration(seconds: 30),
  }) async {
    final source = url.startsWith('http') ? url : '$baseUrl$url';
    final httpClient = client ?? http.Client();
    try {
      final response = await httpClient.get(Uri.parse(source)).timeout(timeout);
      if (response.statusCode != 200 || response.bodyBytes.isEmpty) {
        return false;
      }
      await (await _file(url)).writeAsBytes(response.bodyBytes, flush: true);
      return true;
    } on Object {
      return false;
    } finally {
      if (client == null) httpClient.close();
    }
  }

  /// Unduh semua gambar paket dengan konkurensi kecil; balikan jumlah gagal.
  Future<int> prefetch(
    Iterable<String> urls,
    String baseUrl, {
    int concurrency = 4,
  }) async {
    final unique = urls.toSet().toList(growable: false);
    var failed = 0;
    for (var index = 0; index < unique.length; index += concurrency) {
      final chunk = unique.skip(index).take(concurrency);
      final results = await Future.wait(
        chunk.map((url) => _download(url, baseUrl)),
      );
      failed += results.where((ok) => !ok).length;
    }
    return failed;
  }

  /// URL gambar dari paket mentah (stem + opsi).
  static List<String> urlsFromRaw(String raw) {
    final data = jsonDecode(raw) as Map<String, dynamic>;
    final urls = <String>{};
    for (final question
        in (data['questions'] as List<dynamic>? ?? const [])
            .cast<Map<String, dynamic>>()) {
      final stem = question['stemMediaUrl'] as String?;
      if (stem != null) urls.add(stem);
      for (final option
          in (question['options'] as List<dynamic>? ?? const [])
              .cast<Map<String, dynamic>>()) {
        final media = option['contentMediaUrl'] as String?;
        if (media != null) urls.add(media);
      }
    }
    return urls.toList(growable: false);
  }
}
