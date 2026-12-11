import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:simos_mobile/storage/media_cache.dart';

void main() {
  late Directory dir;

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('simos-media-test');
  });

  tearDown(() async {
    await dir.delete(recursive: true);
  });

  test('mengambil URL gambar stem dan opsi dari paket', () {
    final raw = '''
      {"questions":[
        {"stemMediaUrl":"/media/a.png","options":[
          {"contentMediaUrl":"/media/b.png"},
          {"contentMediaUrl":null}
        ]},
        {"stemMediaUrl":null,"options":[]}
      ]}
    ''';
    expect(MediaCache.urlsFromRaw(raw), ['/media/a.png', '/media/b.png']);
  });

  test('mengunduh sekali lalu memakai berkas lokal', () async {
    var calls = 0;
    final cache = MediaCache(
      client: MockClient((request) async {
        calls++;
        return http.Response.bytes([1, 2, 3], 200);
      }),
      baseDir: () async => dir,
    );

    expect(await cache.prefetch(['/media/a.png'], 'https://contoh'), 0);
    expect(calls, 1);
    final file = await cache.cached('/media/a.png');
    expect(file, isNotNull);
    expect(await file!.readAsBytes(), [1, 2, 3]);

    await cache.resolve('/media/a.png', 'https://contoh');
    expect(calls, 1);
  });

  test('menghitung gambar yang gagal diunduh', () async {
    final cache = MediaCache(
      client: MockClient((request) async => http.Response('', 404)),
      baseDir: () async => dir,
    );

    expect(
      await cache.prefetch(['/media/a.png', '/media/b.png'], 'https://contoh'),
      2,
    );
    expect(await cache.cached('/media/a.png'), isNull);
  });
}
