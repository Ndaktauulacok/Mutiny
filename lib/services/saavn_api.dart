import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models/models.dart';

/// JioSaavn through the community saavn.dev API (https://saavn.dev).
/// No key. 320 kbps AAC straight from the JioSaavn CDN.
class SaavnApi {
  static const _hosts = ['https://saavn.sumit.co', 'https://saavn.dev'];

  final http.Client _client;
  SaavnApi([http.Client? client]) : _client = client ?? http.Client();

  /// Accepts both "456323" and "saavn:456323".
  static String _bare(String id) => id.startsWith('saavn:') ? id.substring(6) : id;

  /// Some endpoints answer with a Map, /api/songs answers with a List.
  Future<dynamic> _raw(String path, [Map<String, String> query = const {}]) async {
    Object? last;
    for (final host in _hosts) {
      try {
        final uri = Uri.parse('$host$path').replace(queryParameters: query);
        final res = await _client.get(uri).timeout(const Duration(seconds: 15));
        if (res.statusCode != 200) {
          last = 'HTTP ${res.statusCode}';
          continue;
        }
        final body = jsonDecode(res.body);
        if (body is Map && body['success'] == true && body['data'] != null) {
          return body['data'];
        }
        last = 'bad payload';
      } catch (e) {
        last = e;
      }
    }
    throw SaavnException('Saavn unavailable ($last)');
  }

  Future<Map<String, dynamic>> _get(String path, [Map<String, String> query = const {}]) async {
    final data = await _raw(path, query);
    if (data is Map) return Map<String, dynamic>.from(data);
    throw SaavnException('Saavn unexpected payload');
  }

  Future<List<dynamic>> _results(String path, Map<String, String> query) async {
    final data = await _get(path, query);
    final results = data['results'];
    return results is List ? results : const [];
  }

  Future<List<Track>> searchTracks(String query) async =>
      (await _results('/api/search/songs', {'query': query, 'limit': '30'}))
          .whereType<Map>()
          .map((s) => parseTrack(Map<String, dynamic>.from(s)))
          .whereType<Track>()
          .toList();

  Future<List<Artist>> searchArtists(String query) async =>
      (await _results('/api/search/artists', {'query': query, 'limit': '15'}))
          .whereType<Map>()
          .map((a) => parseArtist(Map<String, dynamic>.from(a)))
          .toList();

  Future<List<Collection>> searchPlaylists(String query) async =>
      (await _results('/api/search/playlists', {'query': query, 'limit': '15'}))
          .whereType<Map>()
          .map((p) => parsePlaylist(Map<String, dynamic>.from(p)))
          .toList();

  Future<List<Track>> albumTracks(String albumId) async =>
      parseTracks((await _get('/api/albums', {'id': _bare(albumId)}))['songs']);

  Future<List<Track>> artistTracks(String artistId, {int limit = 50}) async =>
      parseTracks((await _get('/api/artists/${_bare(artistId)}/songs', {'limit': '$limit'}))['songs']);

  Future<List<Track>> playlistTracks(String playlistId) async =>
      parseTracks((await _get('/api/playlists', {'id': _bare(playlistId)}))['songs']);

  Future<Track?> trackById(String id) async {
    final data = await _raw('/api/songs/${_bare(id)}');
    final first = data is List ? (data.isEmpty ? null : data.first) : (data is Map ? data : null);
    if (first is! Map) return null;
    return parseTrack(Map<String, dynamic>.from(first));
  }

  static List<Track> parseTracks(dynamic songs) => songs is List
      ? songs
          .whereType<Map>()
          .map((s) => parseTrack(Map<String, dynamic>.from(s)))
          .whereType<Track>()
          .toList()
      : const [];

  /// Highest-bitrate CDN link, or null when the song is region-blocked.
  static String? _bestUrl(dynamic downloads) {
    if (downloads is! List) return null;
    String? best;
    var bestQ = -1;
    for (final d in downloads.whereType<Map>()) {
      final url = d['url'] as String?;
      if (url == null || url.isEmpty) continue;
      final q = int.tryParse('${d['quality']}'.replaceAll(RegExp(r'\D'), '')) ?? 0;
      if (q > bestQ) {
        bestQ = q;
        best = url;
      }
    }
    return best;
  }

  static String? _art(dynamic images, {int prefer = 500}) {
    if (images is! List) return null;
    final byQuality = {
      for (final i in images.whereType<Map>())
        if (i['url'] is String)
          (int.tryParse('${i['quality']}'.replaceAll(RegExp(r'\D'), '')) ?? 0): i['url'] as String,
    };
    if (byQuality.isEmpty) return null;
    final keys = byQuality.keys.toList()..sort();
    final pick = keys.lastWhere((k) => k <= prefer, orElse: () => keys.first);
    return byQuality[pick];
  }

  static Track? parseTrack(Map<String, dynamic> s) {
    final uri = _bestUrl(s['downloadUrl']);
    if (uri == null) return null;
    final primary = s['artists'] is Map ? (s['artists'] as Map)['primary'] : null;
    final primaryList = primary is List ? primary.whereType<Map>().toList() : const <Map>[];
    final names = primaryList.map((a) => a['name']).whereType<String>().toList();
    final primaryId = primaryList.isEmpty ? null : primaryList.first['id'] as String?;
    return Track(
      id: '${s['id']}',
      title: (s['name'] as String?)?.trim() ?? 'Untitled',
      artist: names.isEmpty ? 'Unknown artist' : names.join(', '),
      artistId: primaryId == null ? null : 'saavn:$primaryId',
      artworkUrl: _art(s['image'], prefer: 150),
      artworkLargeUrl: _art(s['image']),
      durationSec: (s['duration'] as num?)?.toInt(),
      genre: s['language'] is String ? (s['language'] as String).toUpperCase() : null,
      playCount: (s['playCount'] as num?)?.toInt(),
      source: TrackSource.saavn,
      uri: uri,
      permalink: s['url'] as String?,
    );
  }

  static Artist parseArtist(Map<String, dynamic> a) => Artist(
        id: 'saavn:${a['id']}',
        name: a['name'] as String? ?? 'Artist',
        avatarUrl: _art(a['image'], prefer: 500),
        followers: (a['followerCount'] as num?)?.toInt() ?? 0,
        trackCount: (a['songCount'] as num?)?.toInt() ?? 0,
      );

  static Collection parsePlaylist(Map<String, dynamic> p) => Collection(
        id: 'saavn:${p['id']}',
        title: p['name'] as String? ?? 'Playlist',
        subtitle: p['subtitle'] as String? ?? 'JioSaavn',
        artworkUrl: _art(p['image'], prefer: 500),
        trackCount: (p['songCount'] as num?)?.toInt(),
      );
}

class SaavnException implements Exception {
  final String message;
  SaavnException(this.message);
  @override
  String toString() => message;
}
