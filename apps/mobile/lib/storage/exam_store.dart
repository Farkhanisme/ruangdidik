import 'dart:io';

import 'package:path_provider/path_provider.dart';

import '../exams/verify.dart';

class PackageIntegrityException implements Exception {
  @override
  String toString() => 'Checksum paket tidak cocok; unduh ulang.';
}

/// Menyimpan paket ujian mentah + checksum di direktori aplikasi.
class ExamStore {
  Future<Directory> _dir() async {
    final base = await getApplicationSupportDirectory();
    final dir = Directory('${base.path}/exams');
    await dir.create(recursive: true);
    return dir;
  }

  Future<File> _packageFile(String examId) async =>
      File('${(await _dir()).path}/$examId.json');

  Future<File> _checksumFile(String examId) async =>
      File('${(await _dir()).path}/$examId.sha256');

  Future<bool> isReady(String examId) async {
    final package = await _packageFile(examId);
    final checksum = await _checksumFile(examId);
    if (!await package.exists() || !await checksum.exists()) return false;
    final expected = (await checksum.readAsString()).trim();
    return verifyPackageChecksum(await package.readAsString(), expected);
  }

  Future<String> readRaw(String examId) async {
    final package = await _packageFile(examId);
    final checksum = await _checksumFile(examId);
    final raw = await package.readAsString();
    final expected = (await checksum.readAsString()).trim();
    if (!verifyPackageChecksum(raw, expected)) {
      throw PackageIntegrityException();
    }
    return raw;
  }

  Future<void> save(String examId, String raw, String expectedChecksum) async {
    if (!verifyPackageChecksum(raw, expectedChecksum)) {
      throw PackageIntegrityException();
    }
    await (await _packageFile(examId)).writeAsString(raw, flush: true);
    await (await _checksumFile(examId))
        .writeAsString(expectedChecksum, flush: true);
  }
}
