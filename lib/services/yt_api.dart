import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models/models.dart';

class YtApi {
  static const baseUrl = String.fromEnvironment(
    'YT_BASE',
    defaultValue: 'https://mutiny-sbzj.onrender.com',
  );

  static const key = String.fromEnvironment(
    'MUTINY_KEY',
    defaultValue: 'd0c2d858852889bfe03333a2988e54e9',
  );

  static Map<String, String> get headers =>
      key.isEmpty ? const {} : {'x-mutiny-key': key};

  static String streamUrl(String id) =>
      key.isEmpty ? '$baseUrl/stream/$id' : '$baseUrl/stream/$id?key=$key';

  Future<List<Track>> search(String query) async {
    final uri = Uri.parse('$baseUrl/search').replace(queryParameters: {'q': query});
    final res = await http
        .get(uri, headers: headers)
        .timeout(const Duration(seconds: 15));
    if (res.statusCode != 200) return const [];
    final body = jsonDecode(res.body);
    final list = body is Map ? body['results'] : null;
    if (list is! List) return const [];
    return [
      for (final r in list.whereType<Map>())
        if (_parse(Map<String, dynamic>.from(r)) case final t?) t,
    ];
  }

  static Track? _parse(Map<String, dynamic> j) {
    final id = j['id'] as String?;
    if (id == null || id.isEmpty) return null;
    final artist = (j['artist'] as String?)?.trim();
    return Track(
      id: id,
      title: cleanTitle('${j['title'] ?? ''}'),
      artist: (artist == null || artist.isEmpty) ? 'Unknown artist' : artist,
      artworkUrl: j['artwork'] as String?,
      artworkLargeUrl: j['artworkLarge'] as String?,
      durationSec: (j['durationSec'] as num?)?.toInt(),
      source: TrackSource.youtube,
      uri: streamUrl(id),
    );
  }

  static final _noise = RegExp(
    r'\s*[\(\[](official|lyric|audio|video|mv|m/v|hd|4k|visuali[sz]er|remaster(ed)?)[^\)\]]*[\)\]]',
    caseSensitive: false,
  );

  static String cleanTitle(String s) =>
      s.replaceAll(_noise, '').replaceAll(RegExp(r'\s+'), ' ').trim();
}
