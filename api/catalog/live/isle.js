export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  try {
    const releasesResponse = await fetch(
      'https://api.github.com/repos/delight0517/isle/releases?per_page=100',
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'focusgate-detox-release-catalog',
        },
        signal: AbortSignal.timeout(7000),
      },
    );
    if (!releasesResponse.ok) {
      throw new Error(`GitHub releases HTTP ${releasesResponse.status}`);
    }

    const releases = await releasesResponse.json();
    const candidates = [];
    for (const release of releases) {
      if (release.draft || release.prerelease || release.author?.login !== 'delight0517') continue;
      const tagMatch = /^v(\d+\.\d+\.\d+)$/.exec(release.tag_name || '');
      if (!tagMatch || !release.published_at) continue;
      for (const asset of release.assets || []) {
        const assetMatch = /^isle_v(\d+\.\d+\.\d+)\+(\d+)_android\.apk$/.exec(asset.name || '');
        if (!assetMatch || assetMatch[1] !== tagMatch[1]) continue;
        if (!/^sha256:[0-9a-f]{64}$/.test(asset.digest || '')) continue;
        let download;
        try {
          download = new URL(asset.browser_download_url);
        } catch {
          continue;
        }
        if (download.protocol !== 'https:' || download.hostname !== 'github.com' ||
            download.pathname.split('/').slice(1, 3).join('/') !== 'delight0517/isle' ||
            !download.pathname.includes('/releases/download/')) continue;
        candidates.push({
          version: assetMatch[1],
          build: Number(assetMatch[2]),
          versionParts: assetMatch[1].split('.').map(Number),
          release,
          asset,
        });
      }
    }

    candidates.sort((a, b) => a.build - b.build ||
      a.versionParts[0] - b.versionParts[0] ||
      a.versionParts[1] - b.versionParts[1] ||
      a.versionParts[2] - b.versionParts[2]);
    const latest = candidates.at(-1);
    if (!latest) throw new Error('No eligible published Detox APK with a SHA-256 digest');

    const manifest = {
      schema: 'web-deploy-manager/live/v1',
      id: 'isle',
      name: 'Isle',
      version: latest.version,
      build: latest.build,
      versionLabel: `${latest.version}+${latest.build}`,
      updatedAt: latest.release.published_at,
      downloads: { android: latest.asset.browser_download_url },
      sha256: { android: latest.asset.digest.slice('sha256:'.length) },
      releaseTag: latest.release.tag_name,
    };
    const etag = `"${latest.asset.digest.slice('sha256:'.length)}"`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=900, stale-while-revalidate=3600, stale-if-error=86400');
    res.setHeader('ETag', etag);
    res.setHeader('Vercel-Cache-Tag', 'detox-live-release');
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    return res.status(200).json(manifest);
  } catch (error) {
    console.error('Detox release catalog unavailable:', error?.message || error);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'release_catalog_unavailable' });
  }
}
